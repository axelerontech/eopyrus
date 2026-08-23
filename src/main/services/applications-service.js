"use strict";

const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isPearLink, parsePearLink } = require("../pear/link");
const {
  normalizeChangelog,
  normalizeCores,
  normalizeDumpList,
  normalizeInfo,
} = require("../pear/normalizers");
const { buildToolArgv } = require("../../shared/tool-manifests");

const CONTENT_CACHE_TTL_MS = 60_000;

function appIdFor(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 32);
}

function hostTargetTuple(platform = process.platform, arch = process.arch) {
  return `${platform}-${arch}`;
}

async function pathExists(target) {
  if (!target || typeof target !== "string") return false;
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

const PEAR_APP_DEPS = new Set([
  "pear-electron",
  "pear-bare",
  "pear-runtime",
  "pear-runtime-updater",
  "pear-runtime-legacy-storage",
  "pear-ipc",
  "pear-bridge",
  "pear-appling",
  "pear-make",
  "bare-kit",
  "bare-tui",
  "bare-tui-updater",
  "bare-build",
  "bare-pack",
  "react-native-bare-kit",
]);

function detectRuntimeKind(pkg, pearJson) {
  const pearType =
    (pearJson && typeof pearJson.type === "string" && pearJson.type)
    || (pkg && pkg.pear && typeof pkg.pear.type === "string" && pkg.pear.type)
    || null;
  if (pearType) return pearType;
  const deps = {
    ...((pkg && pkg.dependencies) || {}),
    ...((pkg && pkg.devDependencies) || {}),
  };
  if (deps["bare-tui"] || deps["bare-tui-updater"] || deps["bare-tui-paparam"]) return "terminal";
  if (deps["pear-electron"] || deps.electron) return "electron";
  if (deps["react-native"] || deps["react-native-bare-kit"]) return "mobile";
  if (pkg && pkg.bin) return "cli";
  if (deps["pear-bare"] || deps["bare-build"] || deps["bare-kit"]) return "bare";
  return "pear";
}

async function readJsonSafe(filePath, maxBytes = 512 * 1024) {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const raw = await fsp.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractPearUpgrade(rawUpgrade, channelHint = null) {
  if (typeof rawUpgrade === "string" && isPearLink(rawUpgrade.trim())) {
    return { link: rawUpgrade.trim(), channels: null };
  }
  if (rawUpgrade && typeof rawUpgrade === "object" && !Array.isArray(rawUpgrade)) {
    const channels = {};
    for (const [k, v] of Object.entries(rawUpgrade)) {
      if (typeof v === "string" && isPearLink(v.trim())) {
        channels[k] = v.trim();
      }
    }
    const keys = Object.keys(channels);
    if (keys.length === 0) return { link: null, channels: null };
    const preferred =
      (channelHint && channels[channelHint])
      || channels.production
      || channels.default
      || channels[keys[0]];
    return { link: preferred, channels };
  }
  return { link: null, channels: null };
}

function hasPearDependencies(pkg) {
  if (!pkg || typeof pkg !== "object") return false;
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const deps = pkg[field];
    if (!deps || typeof deps !== "object") continue;
    for (const name of Object.keys(deps)) {
      if (PEAR_APP_DEPS.has(name)) return true;
    }
  }
  return false;
}

async function inspectAppResources(resourcesDir) {
  const appDir = path.join(resourcesDir, "app");
  const asarDir = path.join(resourcesDir, "app.asar");

  const [pkgUnpacked, pkgAtRoot, pearInApp, pearAtRoot, buildJson] = await Promise.all([
    readJsonSafe(path.join(appDir, "package.json")),
    readJsonSafe(path.join(resourcesDir, "package.json")),
    readJsonSafe(path.join(appDir, "pear.json")),
    readJsonSafe(path.join(resourcesDir, "pear.json")),
    readJsonSafe(path.join(appDir, "build.json"), 64 * 1024),
  ]);

  // Support unpacked Electron apps, Bare/native desktop bundles, and Electron ASAR archives.
  const pkg = pkgUnpacked || pkgAtRoot || (await readJsonSafe(path.join(asarDir, "package.json")));
  const pearJson = pearInApp || pearAtRoot || (await readJsonSafe(path.join(asarDir, "pear.json")));
  const channel =
    (buildJson && typeof buildJson.channel === "string" && buildJson.channel.trim())
    || (pearJson && typeof pearJson.channel === "string" && pearJson.channel.trim())
    || null;

  const upgradeCandidates = [
    pearJson && pearJson.upgrade,
    pkg && pkg.pear && pkg.pear.upgrade,
    pkg && pkg.upgrade,
  ];
  let upgradeLink = null;
  let upgradeChannels = null;
  for (const candidate of upgradeCandidates) {
    const extracted = extractPearUpgrade(candidate, channel);
    if (extracted.link) {
      upgradeLink = extracted.link;
      upgradeChannels = extracted.channels;
      break;
    }
  }

  const hasPearBlock = Boolean(
    pearJson
      || (pkg && pkg.pear && typeof pkg.pear === "object" && !Array.isArray(pkg.pear))
      || upgradeLink
      || hasPearDependencies(pkg),
  );

  if (!hasPearBlock) return null;

  return {
    isPear: true,
    runtimeKind: detectRuntimeKind(pkg, pearJson),
    name:
      (pearJson && typeof pearJson.productName === "string" && pearJson.productName)
      || (pkg && typeof pkg.productName === "string" && pkg.productName)
      || (pearJson && typeof pearJson.name === "string" && pearJson.name)
      || (pkg && typeof pkg.name === "string" && pkg.name)
      || null,
    packageName: (pkg && typeof pkg.name === "string" && pkg.name) || null,
    version:
      (pearJson && typeof pearJson.version === "string" && pearJson.version)
      || (pkg && typeof pkg.version === "string" && pkg.version)
      || null,
    channel,
    link: upgradeLink,
    upgradeChannels,
  };
}

function parseXmlPlistMetadata(plistText) {
  if (typeof plistText !== "string" || !plistText.includes("<plist")) {
    return { displayName: null, version: null, bundleId: null, hasPearScheme: false };
  }
  const readKey = (key) => {
    const pattern = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`, "u");
    const match = plistText.match(pattern);
    return match ? match[1].trim() : null;
  };
  const hasPearScheme =
    /<key>CFBundleURLSchemes<\/key>\s*<array>(?:(?!<\/array>)[\s\S])*?<string>pear<\/string>/u.test(plistText)
    || /pear:\/\/|pear-runtime|holepunch/iu.test(plistText);
  return {
    displayName: readKey("CFBundleDisplayName") || readKey("CFBundleName"),
    version: readKey("CFBundleShortVersionString") || readKey("CFBundleVersion"),
    bundleId: readKey("CFBundleIdentifier"),
    hasPearScheme,
  };
}

async function discoverOsApplications(
  platform = process.platform,
  homeDir = os.homedir(),
  env = process.env,
  customRoots = null,
) {
  const discovered = [];
  if (platform === "darwin") {
    const appDirs = Array.isArray(customRoots)
      ? customRoots
      : [path.join(homeDir, "Applications"), "/Applications"];

    const bundlePaths = [];
    for (const dir of appDirs) {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.name.endsWith(".app")) {
          bundlePaths.push(full);
        } else if (entry.isDirectory() && !entry.name.startsWith(".") && /^(?:pear|holepunch)$/iu.test(entry.name)) {
          try {
            const nested = await fsp.readdir(full, { withFileTypes: true });
            for (const sub of nested) {
              if (sub.name.endsWith(".app")) bundlePaths.push(path.join(full, sub.name));
            }
          } catch {
            // Ignore unreadable nested directory.
          }
        }
      }
    }

    for (const appPath of bundlePaths) {
      const bundleName = path.basename(appPath).replace(/\.app$/u, "");
      const meta = await inspectAppResources(path.join(appPath, "Contents", "Resources"));
      let plistMeta = { displayName: null, version: null, bundleId: null, hasPearScheme: false };
      try {
        const plistText = await fsp.readFile(path.join(appPath, "Contents", "Info.plist"), "utf8");
        plistMeta = parseXmlPlistMetadata(plistText);
      } catch {
        // Missing or unreadable Info.plist.
      }

      if (!meta && !plistMeta.hasPearScheme) continue;

      discovered.push({
        id: appIdFor(appPath),
        name: (meta && meta.name) || plistMeta.displayName || bundleName,
        packageName: (meta && meta.packageName) || null,
        version: (meta && meta.version) || plistMeta.version || null,
        channel: (meta && meta.channel) || null,
        runtimeKind: (meta && meta.runtimeKind) || "native",
        bundleId: plistMeta.bundleId || null,
        link: (meta && meta.link) || null,
        upgradeChannels: (meta && meta.upgradeChannels) || null,
        installPath: appPath,
        platform: "darwin",
        architecture: process.arch,
        source: "discovered",
        installedAt: null,
        exists: true,
      });
    }
  } else if (platform === "linux") {
    const desktopDirs = Array.isArray(customRoots)
      ? customRoots
      : [path.join(homeDir, ".local", "share", "applications"), "/usr/share/applications"];
    for (const desktopDir of desktopDirs) {
      let entries;
      try {
        entries = await fsp.readdir(desktopDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".desktop")) continue;
        const filePath = path.join(desktopDir, entry.name);
        try {
          const text = await fsp.readFile(filePath, "utf8");
          if (!/pear:\/\/|pear-runtime|holepunch|keet/iu.test(text)) continue;
          const nameMatch = text.match(/^Name=(.+)$/mu);
          const execMatch = text.match(/^Exec=(.+)$/mu);
          const linkMatch = text.match(/(pear:\/\/[^\s"']+)/u);
          const targetPath = execMatch ? execMatch[1].trim().split(/\s+/u)[0] : filePath;
          discovered.push({
            id: appIdFor(filePath),
            name: nameMatch ? nameMatch[1].trim() : entry.name.replace(/\.desktop$/u, ""),
            version: null,
            channel: null,
            link: linkMatch ? linkMatch[1] : null,
            installPath: targetPath,
            platform: "linux",
            architecture: process.arch,
            source: "discovered",
            installedAt: null,
            exists: await pathExists(targetPath),
          });
        } catch {
          // Ignore unreadable desktop file.
        }
      }
    }

    const optDirs = [path.join(homeDir, "Applications"), path.join(homeDir, ".local", "opt"), "/opt"];
    for (const parent of optDirs) {
      let entries;
      try {
        entries = await fsp.readdir(parent, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const appDir = path.join(parent, entry.name);
        const meta = await inspectAppResources(path.join(appDir, "resources"));
        if (!meta) continue;
        discovered.push({
          id: appIdFor(appDir),
          name: meta.name || entry.name,
          packageName: meta.packageName,
          version: meta.version,
          channel: meta.channel,
          link: meta.link,
          installPath: appDir,
          platform: "linux",
          architecture: process.arch,
          source: "discovered",
          installedAt: null,
          exists: true,
        });
      }
    }
  } else if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    const winRoots = Array.isArray(customRoots)
      ? customRoots
      : [
          path.join(localAppData, "pear", "apps"),
          path.join(localAppData, "Programs"),
          localAppData,
        ];
    for (const root of winRoots) {
      let entries;
      try {
        entries = await fsp.readdir(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const appDir = path.join(root, entry.name);
        const meta = await inspectAppResources(path.join(appDir, "resources"));
        if (!meta) continue;
        discovered.push({
          id: appIdFor(appDir),
          name: meta.name || entry.name,
          packageName: meta.packageName,
          version: meta.version,
          channel: meta.channel,
          link: meta.link,
          installPath: appDir,
          platform: "win32",
          architecture: process.arch,
          source: "discovered",
          installedAt: null,
          exists: true,
        });
      }
    }
  }
  return discovered;
}

function createApplicationsDomainService({
  store,
  proposals,
  dialog,
  electronShell,
  getParentWindow,
  secureConfirm,
  operationsLog,
  runPear,
  emitEvent = () => {},
  now = Date.now,
}) {
  const contentCache = new Map();

  async function inspectLink({
    link,
    includeManifest = false,
    includeChangelog = false,
    onlyManifest = false,
    onlyChangelog = false,
  }) {
    if (!isPearLink(link)) throw new TypeError("A valid pear:// link is required");
    const parsedLink = parsePearLink(link);

    if (onlyManifest) {
      return operationsLog.run(
        {
          kind: "links:manifest",
          label: `Fetch manifest for ${link.slice(0, 22)}…`,
          operationClass: "query",
          target: link,
        },
        async ({ signal }) => {
          const manifestArgv = buildToolArgv("pear", "info", {
            positionals: { link },
            options: { manifest: true, json: true },
          });
          const res = await runPear({ argv: manifestArgv, signal, timeoutMs: 20_000 }).catch(() => ({ events: [] }));
          const normalized = normalizeInfo([], res.events);
          return { link, manifest: normalized.manifest, appType: normalized.appType };
        },
      );
    }

    if (onlyChangelog) {
      return operationsLog.run(
        {
          kind: "links:changelog",
          label: `Fetch changelog for ${link.slice(0, 22)}…`,
          operationClass: "query",
          target: link,
        },
        async ({ signal }) => {
          const changelogArgv = buildToolArgv("pear", "changelog", {
            positionals: { link },
            options: { max: 20, json: true },
          });
          const res = await runPear({ argv: changelogArgv, signal, timeoutMs: 20_000 }).catch(() => ({ events: [] }));
          return { link, changelog: normalizeChangelog(res.events) };
        },
      );
    }

    return operationsLog.run(
      {
        kind: "links:inspect",
        label: `Inspect ${link.slice(0, 26)}…`,
        operationClass: "query",
        target: link,
      },
      async ({ signal }) => {
        const infoArgv = buildToolArgv("pear", "info", {
          positionals: { link },
          options: { json: true },
        });
        const manifestArgv = buildToolArgv("pear", "info", {
          positionals: { link },
          options: { manifest: true, json: true },
        });
        const changelogArgv = buildToolArgv("pear", "changelog", {
          positionals: { link },
          options: { max: 20, json: true },
        });

        const [infoRes, manifestRes, changelogRes] = await Promise.all([
          runPear({ argv: infoArgv, signal, timeoutMs: 45_000 }),
          includeManifest
            ? runPear({ argv: manifestArgv, signal, timeoutMs: 20_000 }).catch(() => ({ events: [] }))
            : Promise.resolve({ events: [] }),
          includeChangelog
            ? runPear({ argv: changelogArgv, signal, timeoutMs: 20_000 }).catch(() => ({ events: [] }))
            : Promise.resolve({ events: [] }),
        ]);

        const info = normalizeInfo(infoRes.events, manifestRes.events);
        const changelog = includeChangelog ? normalizeChangelog(changelogRes.events) : null;
        const hostTarget = hostTargetTuple();
        const hostSupported =
          info.targets.length === 0
            ? null
            : info.targets.some((t) => t.platform === hostTarget);

        return {
          link,
          parsedLink,
          info,
          changelog,
          hostTarget,
          hostSupported,
        };
      },
    );
  }

  async function listContent({ link, checkout = null, only = null, search = "", offset = 0, limit = 200 }) {
    if (!isPearLink(link)) throw new TypeError("A valid pear:// link is required");
    const cacheKey = `${link}|${checkout ?? ""}|${only ?? ""}`;
    let cached = contentCache.get(cacheKey);
    if (!cached || now() - cached.fetchedAt > CONTENT_CACHE_TTL_MS) {
      const options = { list: true, json: true };
      if (Number.isSafeInteger(checkout) && checkout >= 0) options.checkout = checkout;
      if (only) options.only = only;
      const argv = buildToolArgv("pear", "dump", {
        positionals: { link },
        options,
      });

      const raw = await operationsLog.run(
        {
          kind: "links:content",
          label: `List drive contents`,
          operationClass: "query",
          target: link,
        },
        ({ signal }) => runPear({ argv, signal, timeoutMs: 60_000 }),
      );

      cached = {
        fetchedAt: now(),
        data: normalizeDumpList(raw.events),
      };
      contentCache.set(cacheKey, cached);
      if (contentCache.size > 16) {
        const oldestKey = contentCache.keys().next().value;
        contentCache.delete(oldestKey);
      }
    }

    const filterText = typeof search === "string" ? search.trim().toLowerCase() : "";
    const filtered = filterText
      ? cached.data.entries.filter((entry) => entry.path.toLowerCase().includes(filterText))
      : cached.data.entries;

    const safeOffset = Math.max(0, Number.isSafeInteger(offset) ? offset : 0);
    const safeLimit = Math.min(500, Math.max(1, Number.isSafeInteger(limit) ? limit : 200));

    return {
      link,
      entries: filtered.slice(safeOffset, safeOffset + safeLimit),
      totalEntries: filtered.length,
      unfilteredTotal: cached.data.totalEntries,
      truncated: cached.data.truncated,
      offset: safeOffset,
      limit: safeLimit,
    };
  }

  async function exportContent({ link, checkout = null, only = null, destination = null }) {
    if (!isPearLink(link)) throw new TypeError("A valid pear:// link is required");
    let targetDir = null;
    if (dialog) {
      // In Electron, always choose export destinations through the native save/folder picker.
      const picked = await dialog.showOpenDialog(getParentWindow ? getParentWindow() : undefined, {
        title: "Choose Export Destination Folder",
        buttonLabel: "Export Here",
        properties: ["openDirectory", "createDirectory", "dontAddToRecent"],
      });
      if (picked.canceled || !picked.filePaths || picked.filePaths.length !== 1) {
        return { canceled: true };
      }
      targetDir = picked.filePaths[0];
    } else {
      targetDir = destination;
    }
    if (!targetDir || !path.isAbsolute(targetDir)) {
      throw new TypeError("An absolute destination directory is required");
    }

    const options = { json: true };
    if (Number.isSafeInteger(checkout) && checkout >= 0) options.checkout = checkout;
    if (only) options.only = only;
    const argv = buildToolArgv("pear", "dump", {
      positionals: { link, dir: targetDir },
      options,
    });

    await operationsLog.run(
      {
        kind: "links:export",
        label: `Export files from ${link.slice(0, 22)}…`,
        operationClass: "mutation",
        target: link,
      },
      ({ signal }) => runPear({ argv, signal, timeoutMs: 5 * 60 * 1000 }),
    );

    return { canceled: false, link, destination: targetDir };
  }

  async function prepareInstall({ link, arch = null, timeout = null, only = null }) {
    if (!isPearLink(link)) throw new TypeError("A valid pear:// link is required");
    const inspected = await inspectLink({ link, includeManifest: false, includeChangelog: false });
    const hostTarget = arch || hostTargetTuple();
    const matchedTarget = inspected.info.targets.find((t) => t.platform === hostTarget) || null;
    const warnings = [
      {
        severity: "high",
        code: "native-code-execution",
        message: "Installing a Pear application downloads and registers native code on this device. Only install links from trusted publishers.",
      },
    ];
    if (inspected.info.targets.length > 0 && !matchedTarget) {
      warnings.push({
        severity: "high",
        code: "target-mismatch",
        message: `Target "${hostTarget}" was not listed among available targets (${inspected.info.targets.map((t) => t.platform).join(", ")}).`,
      });
    }

    const token = proposals.issue(
      {
        type: "install",
        link,
        name: inspected.info.productName || inspected.info.name || link.slice(0, 24),
        version: inspected.info.version,
        arch: arch || null,
        timeout: Number.isSafeInteger(timeout) ? timeout : null,
        only: only || null,
        hostTarget,
      },
      { kind: "install" },
    );

    return {
      token,
      kind: "install",
      link,
      info: inspected.info,
      hostTarget,
      matchedTarget,
      warnings,
    };
  }

  async function confirmInstall(binding) {
    const options = { json: true };
    if (binding.arch) options.arch = binding.arch;
    if (binding.timeout !== null) options.timeout = binding.timeout;
    if (binding.only) options.only = binding.only;

    const argv = buildToolArgv("pear", "install", {
      positionals: { link: binding.link },
      options,
    });

    const result = await operationsLog.run(
      {
        kind: "applications:install",
        label: `Install ${binding.name}`,
        operationClass: "mutation",
        target: binding.link,
      },
      ({ signal }) => runPear({ argv, signal, timeoutMs: 10 * 60 * 1000 }),
    );

    // Extract installed path from NDJSON events if Pear emitted one.
    let installPath = null;
    for (const event of result.events) {
      if (event && event.data && typeof event.data === "object") {
        const candidate = event.data.path || event.data.app || event.data.location || event.data.target;
        if (typeof candidate === "string" && path.isAbsolute(candidate)) {
          installPath = candidate;
        }
      }
    }

    const id = appIdFor(binding.link);
    const record = {
      id,
      name: binding.name,
      version: binding.version || null,
      link: binding.link,
      installPath,
      platform: process.platform,
      architecture: process.arch,
      source: "installed",
      installedAt: now(),
    };
    if (store) await store.put(`app:${id}`, record);
    emitEvent({ type: "applications-changed", appId: id });
    return { kind: "install", application: record, events: result.events };
  }

  function canonicalDriveKey(link) {
    if (!link || typeof link !== "string") return null;
    try {
      return parsePearLink(link).stableLink;
    } catch {
      return link.startsWith("pear://") ? link : `pear://${link}`;
    }
  }

  async function listApplications() {
    const [stored, discovered, coreSummary] = await Promise.all([
      store ? store.list("app:") : Promise.resolve([]),
      discoverOsApplications(),
      runPear({
        argv: buildToolArgv("pear", "cores", { options: { json: true } }),
        timeoutMs: 12_000,
      })
        .then((res) => normalizeCores(res.events))
        .catch(() => ({ groups: [], cores: [] })),
    ]);

    const coreGroupByLink = new Map();
    for (const group of coreSummary.groups || []) {
      const key = canonicalDriveKey(group.driveLink);
      if (key) coreGroupByLink.set(key, group);
    }

    const byKey = new Map();
    const claimedDriveLinks = new Set();

    const attachCoreStats = (app) => {
      const driveKey = canonicalDriveKey(app.link);
      const group = driveKey ? coreGroupByLink.get(driveKey) : null;
      if (driveKey && group) claimedDriveLinks.add(driveKey);
      return {
        ...app,
        runtimeKind: app.runtimeKind || "pear",
        coreBytes: group ? group.totalBytes : null,
        coreLength: group && group.dbCore ? group.dbCore.length : null,
        writable: group ? Boolean(group.writable) : null,
      };
    };

    for (const item of discovered) {
      byKey.set(item.installPath || item.id, attachCoreStats(item));
    }
    for (const item of stored) {
      if (!item || !item.id) continue;
      const exists = item.installPath ? await pathExists(item.installPath) : true;
      byKey.set(item.installPath || item.id, attachCoreStats({ ...item, exists }));
    }

    // Surface all remaining local pear:// apps & drives in Corestore (CLI, Bare, TUI, mobile, headless)
    for (const group of coreSummary.groups || []) {
      const driveKey = canonicalDriveKey(group.driveLink);
      if (!driveKey || claimedDriveLinks.has(driveKey)) continue;
      // Skip the Pear runtime platform core itself from the applications list (it lives in Diagnostics).
      if (group.name === "pear") continue;
      byKey.set(`core:${driveKey}`, {
        id: appIdFor(`core:${driveKey}`),
        name: group.name || `pear://${driveKey.slice(7, 19)}…`,
        packageName: group.name || null,
        version: null,
        channel: null,
        runtimeKind: "pear",
        bundleId: null,
        link: driveKey,
        installPath: null,
        platform: process.platform,
        architecture: process.arch,
        source: "corestore",
        coreBytes: group.totalBytes,
        coreLength: group.dbCore ? group.dbCore.length : null,
        writable: Boolean(group.writable),
        installedAt: null,
        exists: false,
      });
    }

    return [...byKey.values()].sort((a, b) => {
      const aInstalled = a.source !== "corestore" ? 0 : 1;
      const bInstalled = b.source !== "corestore" ? 0 : 1;
      if (aInstalled !== bInstalled) return aInstalled - bInstalled;
      return String(a.name || "").localeCompare(String(b.name || ""), "en");
    });
  }

  async function resolveKnownApp(id) {
    const apps = await listApplications();
    const app = apps.find((item) => item.id === id);
    if (!app) throw new Error("Application not found");
    if (!app.installPath || !path.isAbsolute(app.installPath)) {
      throw new Error("Application installation path is unknown");
    }
    if (!(await pathExists(app.installPath))) {
      throw new Error("Application path no longer exists on disk");
    }
    return app;
  }

  async function revealApplication({ id }) {
    const app = await resolveKnownApp(id);
    if (!electronShell || typeof electronShell.showItemInFolder !== "function") {
      throw new Error("Desktop file manager integration is unavailable");
    }
    electronShell.showItemInFolder(app.installPath);
    return { revealed: true, path: app.installPath };
  }

  async function openApplication({ id }) {
    const app = await resolveKnownApp(id);
    if (!electronShell || typeof electronShell.openPath !== "function") {
      throw new Error("Desktop application launcher is unavailable");
    }
    const err = await electronShell.openPath(app.installPath);
    if (err) throw new Error(err);
    return { opened: true, path: app.installPath };
  }

  async function prepareApplicationReset({ id = null, link = null, name = null, force = false }) {
    let target = link || name || null;
    let appLabel = name || link || "application";

    if (id) {
      const apps = await listApplications();
      const found = apps.find((a) => a.id === id);
      if (found) {
        target = found.link || found.name;
        appLabel = found.name || target;
      }
    }
    if (!target || typeof target !== "string") {
      throw new TypeError("A Pear link or application name is required to clear local cores");
    }

    const coreList = await runPear({
      argv: buildToolArgv("pear", "cores", { options: { json: true } }),
      timeoutMs: 30_000,
    })
      .then((res) => normalizeCores(res.events))
      .catch(() => ({ cores: [], groups: [], count: 0, byteLength: 0 }));

    let resolvedKeys = [];
    if (isPearLink(target)) {
      const infoRaw = await runPear({
        argv: buildToolArgv("pear", "info", { positionals: { link: target }, options: { json: true } }),
        timeoutMs: 30_000,
      }).catch(() => ({ events: [] }));
      const info = normalizeInfo(infoRaw.events);
      const addKeyVariants = (value) => {
        if (!value || typeof value !== "string") return;
        resolvedKeys.push(value);
        if (!value.startsWith("pear://")) resolvedKeys.push(`pear://${value}`);
      };
      addKeyVariants(info.link);
      addKeyVariants(info.keys.project);
      addKeyVariants(info.keys.content);
      if (info.blobs && info.blobs.key) addKeyVariants(info.blobs.key);
      if (info.name) appLabel = info.productName || info.name;
    }

    const targetLower = target.toLowerCase();
    const matchedCores = coreList.cores.filter((core) => {
      if (resolvedKeys.some((k) => k && (core.link === k || core.drive === k))) return true;
      if (core.drive && core.drive.toLowerCase() === targetLower) return true;
      if (core.link && core.link.toLowerCase() === targetLower) return true;
      if (core.name && core.name.toLowerCase() === targetLower) return true;
      return false;
    });

    const totalBytes = matchedCores.reduce((sum, c) => sum + (c.byteLength || 0), 0);
    const hasWritable = matchedCores.some((c) => c.writable);

    const token = proposals.issue(
      {
        type: "application-reset",
        target,
        appLabel,
        force: Boolean(force || hasWritable),
        hasWritable,
        matchedCores,
        totalBytes,
      },
      { kind: "application-reset" },
    );

    return {
      token,
      kind: "application-reset",
      target,
      appLabel,
      hasWritable,
      force: Boolean(force || hasWritable),
      matchedCores,
      totalBytes,
    };
  }

  async function confirmApplicationReset({ token }) {
    const binding = proposals.consume(token, "application-reset");
    const phrase = "RESET LOCAL DATA";
    const scopeLines = [
      `Target: ${binding.appLabel} (${binding.target})`,
      `Matched local cores: ${binding.matchedCores.length} (${binding.totalBytes} bytes)`,
      binding.hasWritable
        ? "WARNING: Includes WRITABLE local cores! Clearing writable cores can permanently remove unpublished local drive data."
        : "Read-only cached cores will be removed from your local Corestore.",
    ];

    if (typeof secureConfirm === "function") {
      const approved = await secureConfirm({
        title: `Clear local Pear cores for ${binding.appLabel}`,
        scope: scopeLines.join("\n"),
        phrase,
      });
      if (!approved) {
        return { reset: false, cancelled: true, target: binding.target };
      }
    }

    const options = { json: true };
    if (binding.force) options.force = true;
    const argv = buildToolArgv("pear", "gc", {
      positionals: { command: "cores", target: binding.target },
      options,
    });

    const result = await operationsLog.run(
      {
        kind: "applications:reset",
        label: `Clear local cores for ${binding.appLabel}`,
        operationClass: "mutation",
        target: binding.target,
      },
      ({ signal }) => runPear({ argv, signal, timeoutMs: 60_000 }),
    );

    emitEvent({ type: "applications-changed" });
    return {
      reset: true,
      cancelled: false,
      target: binding.target,
      events: result.events,
    };
  }

  return {
    inspectLink,
    listContent,
    exportContent,
    prepareInstall,
    confirmInstall,
    listApplications,
    revealApplication,
    openApplication,
    prepareApplicationReset,
    confirmApplicationReset,
  };
}

module.exports = {
  createApplicationsDomainService,
  discoverOsApplications,
  inspectAppResources,
};

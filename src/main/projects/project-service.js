"use strict";

const fsDefault = require("node:fs/promises");
const { constants: fsConstants } = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { parseChangelog } = require("../releases/changelog");

const DISCOVERY_LIMITS = Object.freeze({
  MAX_JSON_BYTES: 1024 * 1024,
  MAX_CHANGELOG_BYTES: 2 * 1024 * 1024,
  MAX_SNAPSHOT_BYTES: 512 * 1024,
  MAX_SCAN_DEPTH: 16,
  MAX_SCAN_ENTRIES: 25_000,
  MAX_HASH_FILE_BYTES: 64 * 1024 * 1024,
  MAX_HASH_TOTAL_BYTES: 512 * 1024 * 1024,
});

const IGNORED_SCAN_DIRS = /^(?:node_modules|\.git|\.hg|\.svn|\.next|\.cache|coverage|\.pi-worktrees|\.pear-deployment)$/u;
const ECOSYSTEM_PACKAGES = Object.freeze([
  "pear-electron",
  "pear-bare",
  "pear-runtime",
  "pear-runtime-updater",
  "pear-mobile",
  "pear-build",
  "pear-make",
  "pear-ci",
  "bare-build",
  "bare-pack",
  "bare-runtime",
  "bare-tui",
  "hello-pear-worker",
  "hyperschema",
  "hyperdb",
  "hyperdrive",
  "corestore",
  "hyperswarm",
  "blind-peering",
  "blind-peer",
  "blind-relay",
]);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function plainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value;
}

async function readBoundedBuffer(fs, filename, maximum, optional = true) {
  let handle;
  try {
    const before = await fs.lstat(filename);
    if (!before.isFile() || before.isSymbolicLink()) {
      throw new Error(`${path.basename(filename)} must be a regular file`);
    }
    if (before.size > maximum) {
      throw new Error(`${path.basename(filename)} exceeds the size limit`);
    }
    handle = await fs.open(filename, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
    const buffer = Buffer.alloc(before.size + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maximum) {
      throw new Error(`${path.basename(filename)} exceeds the size limit`);
    }
    const after = await handle.stat();
    if (
      before.dev !== after.dev
      || before.ino !== after.ino
      || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs
    ) {
      throw new Error(`${path.basename(filename)} changed while being read`);
    }
    return buffer.subarray(0, bytesRead);
  } catch (error) {
    if (optional && error && error.code === "ENOENT") return null;
    throw error;
  } finally {
    if (handle) await handle.close();
  }
}

async function readBoundedFile(fs, filename, maximum, optional = true) {
  const value = await readBoundedBuffer(fs, filename, maximum, optional);
  return value === null ? null : value.toString("utf8");
}

function parseJson(text, label) {
  if (text === null) return null;
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${label} contains invalid JSON`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must contain a JSON object`);
  }
  return value;
}

function stringsOnly(value, label) {
  if (value == null) return [];
  const values = Array.isArray(value) ? value : [value];
  if (
    values.length > 256
    || values.some((item) => typeof item !== "string" || item.length > 4096 || item.includes("\0"))
  ) {
    throw new Error(`${label} must contain bounded strings`);
  }
  return values.slice();
}

function optionalMetadataString(value, maximum = 4096) {
  return typeof value === "string" && value.length > 0 && value.length <= maximum && !value.includes("\0")
    ? value
    : null;
}

function normalizeUpgradeConfig(value) {
  if (typeof value === "string") {
    return { link: optionalMetadataString(value), channels: null };
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const channels = {};
    for (const [k, v] of Object.entries(value)) {
      const cleanKey = optionalMetadataString(k, 64);
      const cleanVal = optionalMetadataString(v, 4096);
      if (cleanKey && cleanVal) channels[cleanKey] = cleanVal;
    }
    const entries = Object.keys(channels);
    if (entries.length === 0) return { link: null, channels: null };
    return {
      link: channels.production || channels.default || channels[entries[0]],
      channels: Object.freeze(channels),
    };
  }
  return { link: null, channels: null };
}

function publicMultisig(value) {
  const source = plainObject(value);
  const publicKeys = stringsOnly(source.publicKeys || source.keys, "multisig public keys");
  const quorum = Number.isSafeInteger(source.quorum) && source.quorum > 0 ? source.quorum : null;
  const namespace = optionalMetadataString(source.namespace);
  return publicKeys.length || quorum || namespace ? { publicKeys, quorum, namespace } : null;
}

function publicCiSnapshot(value) {
  if (!value) return null;
  const source = plainObject(value);
  const summary = {};
  for (const key of ["link", "stableLink", "versionedLink", "version", "commit", "updatedAt"]) {
    const item = optionalMetadataString(source[key]);
    if (item !== null) summary[key] = item;
  }
  return Object.freeze(summary);
}

function releaseConfiguration(packageJson, pearJson) {
  const packagePear = plainObject(packageJson.pear);
  const pear = Object.keys(plainObject(pearJson)).length ? plainObject(pearJson) : packagePear;
  const stage = plainObject(pear.stage);

  let rawUpgrade = undefined;
  let upgradeLocation = null;
  if (pearJson && pearJson.upgrade !== undefined) {
    rawUpgrade = pearJson.upgrade;
    upgradeLocation = "pear-json";
  } else if (packageJson.upgrade !== undefined) {
    rawUpgrade = packageJson.upgrade;
    upgradeLocation = "package-root";
  } else if (packagePear.upgrade !== undefined) {
    rawUpgrade = packagePear.upgrade;
    upgradeLocation = "package-pear";
  }

  const primaryUpgrade = normalizeUpgradeConfig(rawUpgrade);
  const upgradePlaceholder =
    typeof primaryUpgrade.link === "string" && /YOUR_KEY_HERE|<[^>]+>/u.test(primaryUpgrade.link);

  return {
    upgradeLink: primaryUpgrade.link,
    upgradeChannels: primaryUpgrade.channels,
    upgradeLocation,
    upgradePlaceholder,
    stageFilters: {
      ignore: stringsOnly(stage.ignore, "pear.stage.ignore"),
      only: stringsOnly(stage.only, "pear.stage.only"),
      purge: stringsOnly(stage.purge, "pear.stage.purge"),
    },
    architectureTargets: stringsOnly(
      pear.arch || pear.architectures || plainObject(packageJson.build).targets,
      "architecture targets",
    ),
    multisig: publicMultisig(pear.multisig || packagePear.multisig),
  };
}

function parseTargetTuple(name) {
  const match = String(name || "").match(/^(darwin|linux|win32|android|ios)-(arm64|x64|arm|ia32|universal)(?:-.+)?$/iu);
  if (!match) return { platform: "unknown", architecture: "unknown" };
  return { platform: match[1].toLowerCase(), architecture: match[2].toLowerCase() };
}

function isWithinRoot(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function measureDirectoryBytes(fs, directory, maxEntries = 2000) {
  let bytes = 0;
  let seen = 0;
  const stack = [directory];
  while (stack.length && seen < maxEntries) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      seen += 1;
      if (seen > maxEntries) break;
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          bytes += (await fs.lstat(full)).size;
        } catch {
          // Ignore transient unreadable file.
        }
      }
    }
  }
  return bytes;
}

async function scanShapes(fs, root, limits) {
  const outputs = new Set();
  const outputTargets = new Set();
  const archArtifacts = [];
  const fingerprintEntries = [];
  const queue = [{ directory: root, relative: "", depth: 0 }];
  let count = 0;
  let hashedBytes = 0;
  let scanTruncated = false;

  while (queue.length) {
    const current = queue.shift();
    const expectedDirectory = path.join(root, ...current.relative.split("/").filter(Boolean));
    const realCurrent = await fs.realpath(current.directory);
    if (realCurrent !== expectedDirectory) {
      throw new Error("project tree contains a replaced directory symlink");
    }

    let entries;
    try {
      entries = await fs.readdir(current.directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "EACCES" || error.code === "EPERM") {
        scanTruncated = true;
        continue;
      }
      throw error;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
    for (const entry of entries) {
      count += 1;
      if (count > limits.MAX_SCAN_ENTRIES) {
        return {
          outputs: [...outputs].sort(),
          outputTargets: [...outputTargets].sort(),
          archArtifacts,
          fingerprintEntries,
          scanTruncated: true,
        };
      }

      const relative = current.relative ? `${current.relative}/${entry.name}` : entry.name;
      const absolute = path.join(current.directory, entry.name);

      if (entry.isSymbolicLink()) {
        // Allow intra-project symlinks by hashing their link target; block root escapes.
        const rawTarget = await fs.readlink(absolute);
        const resolvedTarget = path.resolve(current.directory, rawTarget);
        if (!isWithinRoot(root, resolvedTarget)) {
          throw new Error(`symlink "${relative}" points outside the project root`);
        }
        try {
          const canonicalTarget = await fs.realpath(absolute);
          if (!isWithinRoot(root, canonicalTarget)) {
            throw new Error(`symlink "${relative}" resolves outside the project root`);
          }
        } catch (err) {
          if (err && err.message && err.message.includes("outside the project root")) throw err;
          // Dangling intra-project symlink is hashed by target string safely.
        }
        fingerprintEntries.push(`${relative}:symlink:${sha256(`symlink\0${rawTarget}`)}`);
        continue;
      }

      if (entry.isDirectory()) {
        if (IGNORED_SCAN_DIRS.test(entry.name)) continue;
        const stat = await fs.lstat(absolute);
        if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
        fingerprintEntries.push(`${relative}/:directory`);
        if (entry.name === "by-arch" || /^(?:dist|build|out|deployment|deploy)$/iu.test(entry.name)) {
          outputs.add(relative);
        }
        if (
          path.posix.basename(current.relative) === "by-arch"
          && /^[a-z0-9]+-[a-z0-9_-]+$/iu.test(entry.name)
        ) {
          outputTargets.add(entry.name);
          const tuple = parseTargetTuple(entry.name);
          const bytes = await measureDirectoryBytes(fs, absolute);
          archArtifacts.push(Object.freeze({
            name: entry.name,
            path: relative,
            platform: tuple.platform,
            architecture: tuple.architecture,
            bytes,
            status: "detected",
          }));
        }
        if (current.depth < limits.MAX_SCAN_DEPTH) {
          queue.push({ directory: absolute, relative, depth: current.depth + 1 });
        } else {
          scanTruncated = true;
        }
      } else if (entry.isFile()) {
        const stat = await fs.lstat(absolute);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        // Hash regular source/config files by content; for oversized binary outputs
        // fall back to size+mtime metadata fingerprint so large apps never break discovery.
        if (stat.size > limits.MAX_HASH_FILE_BYTES || hashedBytes + stat.size > limits.MAX_HASH_TOTAL_BYTES) {
          fingerprintEntries.push(`${relative}:large-file:${stat.size}:${Math.trunc(stat.mtimeMs)}`);
        } else {
          const content = await readBoundedBuffer(fs, absolute, stat.size, false);
          hashedBytes += content.length;
          fingerprintEntries.push(`${relative}:file:${sha256(content)}`);
        }
      }
    }
  }

  return {
    outputs: [...outputs].sort(),
    outputTargets: [...outputTargets].sort(),
    archArtifacts,
    fingerprintEntries,
    scanTruncated,
  };
}

async function computeDirectoryFingerprint(directory, options = {}) {
  const fs = options.fs || fsDefault;
  const limits = { ...DISCOVERY_LIMITS, ...(options.limits || {}) };
  const canonicalPath = await fs.realpath(directory);
  const shapes = await scanShapes(fs, canonicalPath, limits);
  const hash = createHash("sha256");
  hash.update(canonicalPath);
  for (const entry of shapes.fingerprintEntries.sort()) {
    hash.update(`\0${entry}`);
  }
  return {
    canonicalPath,
    fingerprint: hash.digest("hex"),
    scanTruncated: shapes.scanTruncated,
    archArtifacts: shapes.archArtifacts,
  };
}

async function sourceFingerprint(canonicalPath, files, fingerprintEntries = []) {
  const hash = createHash("sha256");
  hash.update(canonicalPath);
  for (const item of files.sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.text !== null) hash.update(`\0${item.name}\0${sha256(item.text)}`);
  }
  for (const entry of fingerprintEntries.sort()) hash.update(`\0${entry}`);
  return hash.digest("hex");
}

function detectTemplateShape(packageJson, dependencyNames) {
  const name = typeof packageJson.name === "string" ? packageJson.name : "";
  if (name === "hello-pear-electron" || dependencyNames.has("pear-electron") || dependencyNames.has("electron")) {
    return "pear-electron";
  }
  if (name === "hello-pear-react-native" || dependencyNames.has("react-native") || dependencyNames.has("react-native-bare-kit")) {
    return "pear-mobile";
  }
  if (name === "hello-pear-bare-tui" || dependencyNames.has("bare-tui-paparam") || dependencyNames.has("bare-tui")) {
    return "pear-bare-tui";
  }
  if (
    name === "hello-pear-bare"
    || dependencyNames.has("pear-bare")
    || dependencyNames.has("pear-make")
    || dependencyNames.has("bare-build")
    || dependencyNames.has("bare-runtime")
  ) {
    return "pear-bare";
  }
  return null;
}

async function discoverLocalBins(fs, canonicalPath) {
  const binDir = path.join(canonicalPath, "node_modules", ".bin");
  try {
    const entries = await fs.readdir(binDir);
    return entries
      .filter((name) => /^(?:pear|bare)/iu.test(name) && !name.endsWith(".ps1"))
      .map((name) => name.replace(/\.(?:cmd|exe)$/iu, ""))
      .filter((value, index, array) => array.indexOf(value) === index)
      .sort();
  } catch {
    return [];
  }
}

async function discoverProject(directory, options = {}) {
  const fs = options.fs || fsDefault;
  const limits = { ...DISCOVERY_LIMITS, ...(options.limits || {}) };
  if (typeof directory !== "string" || directory.length === 0 || directory.includes("\0")) {
    throw new TypeError("project directory is invalid");
  }
  const canonicalPath = await fs.realpath(directory);
  const directoryStat = await fs.stat(canonicalPath);
  if (!directoryStat.isDirectory()) throw new Error("selected project path is not a directory");

  const packageText = await readBoundedFile(fs, path.join(canonicalPath, "package.json"), limits.MAX_JSON_BYTES, false);
  const pearText = await readBoundedFile(fs, path.join(canonicalPath, "pear.json"), limits.MAX_JSON_BYTES, true);
  const changelogText = await readBoundedFile(fs, path.join(canonicalPath, "CHANGELOG.md"), limits.MAX_CHANGELOG_BYTES, true);
  const snapshotText = await readBoundedFile(fs, path.join(canonicalPath, "ci", "snapshot.json"), limits.MAX_SNAPSHOT_BYTES, true);

  const packageJson = parseJson(packageText, "package.json");
  const pearJson = parseJson(pearText, "pear.json");
  const ciSnapshot = parseJson(snapshotText, "ci/snapshot.json");
  const config = releaseConfiguration(packageJson, pearJson);
  const shapes = await scanShapes(fs, canonicalPath, limits);

  const scripts = plainObject(packageJson.scripts);
  const buildScripts = Object.keys(scripts)
    .filter((name) => /(^|[:-])(build|make|compile|package|pack)($|[:-])/iu.test(name) && typeof scripts[name] === "string")
    .sort();

  const workflowPath = path.join(canonicalPath, ".github", "workflows");
  let ciWorkflows = [];
  try {
    const entries = await fs.readdir(workflowPath, { withFileTypes: true });
    ciWorkflows = entries
      .filter((entry) => entry.isFile() && /pear.*\.ya?ml$/iu.test(entry.name))
      .map((entry) => `.github/workflows/${entry.name}`)
      .sort();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const dependencyNames = new Set([
    ...Object.keys(plainObject(packageJson.dependencies)),
    ...Object.keys(plainObject(packageJson.devDependencies)),
  ]);
  const ecosystemPackages = ECOSYSTEM_PACKAGES.filter((pkg) => dependencyNames.has(pkg));
  const localTools = await discoverLocalBins(fs, canonicalPath);
  const templateShape = detectTemplateShape(packageJson, dependencyNames);
  const binEntry =
    typeof packageJson.bin === "string"
      ? packageJson.bin
      : packageJson.bin && typeof packageJson.bin === "object"
        ? Object.values(packageJson.bin).find((v) => typeof v === "string") || null
        : null;
  let hasBareWorker = false;
  try {
    hasBareWorker = (await fs.stat(path.join(canonicalPath, "workers", "main.js"))).isFile();
  } catch {
    hasBareWorker = false;
  }
  const architectureTargets = [...new Set([...config.architectureTargets, ...shapes.outputTargets])].sort();

  const fingerprint = await sourceFingerprint(
    canonicalPath,
    [
      { name: "package.json", text: packageText },
      { name: "pear.json", text: pearText },
      { name: "CHANGELOG.md", text: changelogText },
      { name: "ci/snapshot.json", text: snapshotText },
    ],
    shapes.fingerprintEntries,
  );

  const parsedChangelog = changelogText !== null ? parseChangelog(changelogText) : null;
  const buildArtifacts = shapes.archArtifacts.length > 0
    ? shapes.archArtifacts
    : shapes.outputs.map((output) => Object.freeze({
        path: output,
        name: output,
        status: "detected",
        platform: "unknown",
        architecture: "unknown",
        bytes: null,
      }));

  return Object.freeze({
    id: sha256(canonicalPath),
    canonicalPath,
    name: optionalMetadataString(packageJson.name) || path.basename(canonicalPath),
    productName:
      optionalMetadataString(packageJson.productName)
      || optionalMetadataString(plainObject(packageJson.build).productName),
    packageVersion: optionalMetadataString(packageJson.version, 128),
    description: optionalMetadataString(packageJson.description),
    upgradeLink: config.upgradeLink,
    upgradeChannels: config.upgradeChannels,
    upgradeLocation: config.upgradeLocation,
    upgradePlaceholder: config.upgradePlaceholder,
    stageFilters: config.stageFilters,
    architectureTargets,
    multisig: config.multisig,
    changelogStatus: Object.freeze({
      path: changelogText !== null ? "CHANGELOG.md" : null,
      hasCurrentVersion:
        Boolean(parsedChangelog && packageJson.version != null && parsedChangelog.versions.includes(String(packageJson.version))),
      valid: Boolean(parsedChangelog && parsedChangelog.valid),
      versions: parsedChangelog ? parsedChangelog.versions : Object.freeze([]),
      inStageProposal: null,
      publishedRange: null,
    }),
    buildArtifacts: Object.freeze(buildArtifacts),
    detected: Object.freeze({
      packageJson: true,
      pearJson: pearText !== null,
      changelog: changelogText !== null,
      binEntry,
      hasBareWorker,
      hasPearRuntime: dependencyNames.has("pear-runtime") || dependencyNames.has("pear-runtime-updater"),
      buildScripts,
      deploymentOutputs: shapes.outputs,
      templateShape,
      ecosystemPackages,
      localTools,
      scanTruncated: shapes.scanTruncated,
      ciManaged: ciWorkflows.length > 0 || ciSnapshot !== null,
      ciWorkflows,
      ciSnapshot: publicCiSnapshot(ciSnapshot),
    }),
    sourceFingerprint: fingerprint,
  });
}

function requireInterface(value, method, label) {
  if (!value || typeof value[method] !== "function") {
    throw new TypeError(`${label}.${method} is required`);
  }
}

class ProjectService {
  constructor({ selectionTokens, store, fs = fsDefault, limits } = {}) {
    requireInterface(selectionTokens, "consume", "selectionTokens");
    requireInterface(store, "list", "store");
    requireInterface(store, "get", "store");
    requireInterface(store, "put", "store");
    requireInterface(store, "remove", "store");
    this.selectionTokens = selectionTokens;
    this.store = store;
    this.fs = fs;
    this.limits = limits;
  }

  async add(selectionToken) {
    if (typeof selectionToken !== "string" || !selectionToken) {
      throw new TypeError("selection token is required");
    }
    const selection = await this.selectionTokens.consume(selectionToken, "project-directory");
    const directory = typeof selection === "string" ? selection : selection && selection.path;
    if (!directory) throw new Error("selection token did not resolve to a directory");
    const project = await discoverProject(directory, { fs: this.fs, limits: this.limits });
    await this.store.put(project.id, project);
    return project;
  }

  async list() {
    const items = await this.store.list();
    return items.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "en"));
  }

  async get(id) {
    const project = await this.store.get(id);
    if (!project) throw new Error("project not found");
    return project;
  }

  async refresh(id) {
    const existing = await this.get(id);
    const discovered = await discoverProject(existing.canonicalPath, { fs: this.fs, limits: this.limits });
    if (discovered.id !== id) throw new Error("canonical project identity changed");
    const project = Object.freeze({
      ...discovered,
      changelogStatus: Object.freeze({
        ...discovered.changelogStatus,
        inStageProposal: existing.changelogStatus && existing.changelogStatus.inStageProposal === true,
        publishedRange: (existing.changelogStatus && existing.changelogStatus.publishedRange) || null,
      }),
      ...(existing.deploymentDirectory
        ? {
            deploymentDirectory: existing.deploymentDirectory,
            deploymentBuiltAt: existing.deploymentBuiltAt || null,
            deploymentSourceFingerprint: existing.deploymentSourceFingerprint || null,
            deploymentFingerprint: existing.deploymentFingerprint || null,
            buildArtifacts: discovered.buildArtifacts.length ? discovered.buildArtifacts : existing.buildArtifacts || [],
          }
        : {}),
    });
    await this.store.put(id, project);
    return project;
  }

  async remove(id) {
    await this.get(id);
    await this.store.remove(id);
  }
}

module.exports = {
  DISCOVERY_LIMITS,
  ECOSYSTEM_PACKAGES,
  ProjectService,
  computeDirectoryFingerprint,
  discoverProject,
  readBoundedFile,
  releaseConfiguration,
  sha256,
};

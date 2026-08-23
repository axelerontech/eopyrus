"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { containedSpawnFactory, terminateProcessTree } = require("../contained-spawn");
const { sanitizedEnvironment } = require("../environment");
const { ECOSYSTEM_TOOLS } = require("../../shared/tool-manifests");

const spawn = containedSpawnFactory();

// Cold Pear sidecar startup can take 5-10 seconds on first invocation.
const VERIFY_TIMEOUT_MS = 15_000;
const TOOL_PROBE_TIMEOUT_MS = 4_000;
const VERIFY_OUTPUT_LIMIT = 64 * 1024;

function pathEntries(pathValue = process.env.PATH || "", platform = process.platform) {
  const delimiter = platform === "win32" ? ";" : ":";
  if (typeof pathValue !== "string") return [];
  return pathValue
    .split(delimiter)
    .map((entry) => {
      const trimmed = entry.trim();
      if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        return trimmed.slice(1, -1);
      }
      return trimmed;
    })
    .filter(Boolean);
}

function standardSearchRoots(platform = process.platform, env = process.env, homeDir = os.homedir()) {
  const roots = [];
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || (homeDir ? path.win32.join(homeDir, "AppData", "Local") : "");
    const appData = env.APPDATA || (homeDir ? path.win32.join(homeDir, "AppData", "Roaming") : "");
    if (localAppData) roots.push(path.win32.join(localAppData, "pear", "bin"));
    if (appData) {
      roots.push(path.win32.join(appData, "pear", "bin"));
      roots.push(path.win32.join(appData, "npm"));
    }
    if (homeDir) roots.push(path.win32.join(homeDir, ".local", "bin"));
    return roots;
  }

  if (homeDir) {
    roots.push(path.posix.join(homeDir, ".local", "bin"));
    if (platform === "darwin") {
      roots.push(path.posix.join(homeDir, "Library", "Application Support", "pear", "bin"));
    } else {
      roots.push(path.posix.join(homeDir, ".config", "pear", "bin"));
    }
    roots.push(path.posix.join(homeDir, ".pear", "bin"));
  }
  if (platform === "darwin") {
    roots.push("/opt/homebrew/bin");
  }
  roots.push("/usr/local/bin");
  return roots;
}

async function resolveExecutable(candidate, platform = process.platform) {
  if (typeof candidate !== "string" || !candidate || candidate.includes("\0")) return null;
  const resolved = path.resolve(candidate);
  try {
    const canonical = await fs.realpath(resolved);
    if (!path.isAbsolute(canonical)) return null;
    const stat = await fs.stat(canonical);
    if (!stat.isFile()) return null;
    if (platform === "win32") {
      const ext = path.extname(canonical).toLowerCase();
      if (ext !== ".exe") return null;
    } else {
      await fs.access(canonical, fs.constants.X_OK);
    }
    return Object.freeze({ path: resolved, canonicalPath: canonical });
  } catch {
    return null;
  }
}

async function canonicalExecutable(candidate, platform = process.platform) {
  const resolved = await resolveExecutable(candidate, platform);
  return resolved ? resolved.canonicalPath : null;
}

function parsePearVersionText(output) {
  if (typeof output !== "string") return null;
  if (!/pear:\/\//u.test(output)) return null;

  const semverMatch =
    output.match(/\bSemVer=(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/u)
    || output.match(/\/\s*v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/u);
  if (!semverMatch) return null;

  const linkMatch = output.match(/(pear:\/\/[^\s]+)/u);
  const keyMatch = output.match(/\bKey=([0-9a-zA-Z]+)/u);
  const forkMatch = output.match(/\bFork=(\d+)/u);
  const lengthMatch = output.match(/\bLength=(\d+)/u);

  return Object.freeze({
    version: semverMatch[1].split("+", 1)[0],
    link: linkMatch ? linkMatch[1] : null,
    key: keyMatch ? keyMatch[1] : null,
    fork: forkMatch ? Number(forkMatch[1]) : null,
    length: lengthMatch ? Number(lengthMatch[1]) : null,
  });
}

function runProbe(executable, argv, timeoutMs, envOverrides = null) {
  return new Promise((resolve) => {
    let child;
    let settled = false;
    let outputBytes = 0;
    let output = "";
    let timer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    try {
      child = spawn(executable, argv, {
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
        env: sanitizedEnvironment(process.env, { overrides: envOverrides }),
      });
    } catch {
      resolve(null);
      return;
    }

    const collectOutput = (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > VERIFY_OUTPUT_LIMIT) {
        void terminateProcessTree(child);
        finish(null);
        return;
      }
      output += chunk.toString("utf8");
    };

    child.stdout.on("data", collectOutput);
    child.stderr.on("data", collectOutput);
    child.once("error", () => finish(null));
    child.once("close", (code) => {
      finish(outputBytes <= VERIFY_OUTPUT_LIMIT ? { code, output } : null);
    });

    timer = setTimeout(() => {
      void terminateProcessTree(child);
      finish(null);
    }, timeoutMs);
    timer.unref();
  });
}

async function inspectExecutable(executable, timeoutMs = VERIFY_TIMEOUT_MS, envOverrides = null) {
  const probe = await runProbe(executable, ["-v"], timeoutMs, envOverrides);
  if (!probe || probe.code !== 0) return null;
  return parsePearVersionText(probe.output);
}

async function verifyExecutable(executable, timeoutMs = VERIFY_TIMEOUT_MS, envOverrides = null) {
  return Boolean(await inspectExecutable(executable, timeoutMs, envOverrides));
}

async function inspectPearInstallation(candidate, options = {}) {
  const platform = options.platform || process.platform;
  const resolved = await resolveExecutable(candidate, platform);
  if (!resolved) return null;
  const info = await inspectExecutable(
    resolved.path,
    options.timeoutMs ?? VERIFY_TIMEOUT_MS,
    options.envOverrides || null,
  );
  if (!info) return null;
  return Object.freeze({
    path: resolved.path,
    canonicalPath: resolved.canonicalPath,
    ...info,
  });
}

async function validatePearExecutable(candidate, options = {}) {
  const installation = await inspectPearInstallation(candidate, options);
  return installation ? installation.path : null;
}

async function discoverPearInstallation(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const pathValue = options.pathValue !== undefined ? options.pathValue : env.PATH || "";
  const homeDir = options.homeDir !== undefined ? options.homeDir : os.homedir();
  const names = platform === "win32" ? ["pear.exe"] : ["pear"];
  const directories = [
    ...pathEntries(pathValue, platform),
    ...standardSearchRoots(platform, env, homeDir),
  ];

  const seenCanonical = new Set();
  for (const directory of directories) {
    if (!path.isAbsolute(directory)) continue;
    for (const name of names) {
      const candidate = path.resolve(directory, name);
      const resolved = await resolveExecutable(candidate, platform);
      if (!resolved || seenCanonical.has(resolved.canonicalPath)) continue;
      seenCanonical.add(resolved.canonicalPath);
      const info = await inspectExecutable(
        resolved.path,
        options.timeoutMs ?? VERIFY_TIMEOUT_MS,
        options.envOverrides || null,
      );
      if (info) {
        return Object.freeze({
          path: resolved.path,
          canonicalPath: resolved.canonicalPath,
          ...info,
        });
      }
    }
  }
  return null;
}

async function discoverPear(pathValue = process.env.PATH || "", options = {}) {
  const installation = await discoverPearInstallation({ ...options, pathValue });
  return installation ? installation.path : null;
}

async function findBinary(binaryName, { projectPath = null, env = process.env, platform = process.platform, homeDir = os.homedir() } = {}) {
  const names = platform === "win32" ? [`${binaryName}.exe`] : [binaryName];
  const candidates = [];

  if (projectPath && path.isAbsolute(projectPath)) {
    const localBin = path.join(projectPath, "node_modules", ".bin");
    for (const name of names) {
      candidates.push({ file: path.join(localBin, name), source: "project" });
    }
  }

  const dirs = [
    ...pathEntries(env.PATH || "", platform),
    ...standardSearchRoots(platform, env, homeDir),
  ];
  for (const directory of dirs) {
    if (!path.isAbsolute(directory)) continue;
    for (const name of names) {
      candidates.push({ file: path.resolve(directory, name), source: "global" });
    }
  }

  for (const candidate of candidates) {
    const resolved = await resolveExecutable(candidate.file, platform);
    if (resolved) {
      return Object.freeze({
        path: resolved.path,
        canonicalPath: resolved.canonicalPath,
        source: candidate.source,
      });
    }
  }
  return null;
}

async function discoverCompanionTools({ pearInstallation = null, projectPath = null, env = process.env, platform = process.platform, homeDir = os.homedir() } = {}) {
  const results = [];
  for (const tool of ECOSYSTEM_TOOLS) {
    if (tool.id === "pear") {
      results.push(Object.freeze({
        id: tool.id,
        name: tool.name,
        binary: tool.binary,
        category: tool.category,
        available: Boolean(pearInstallation && pearInstallation.path),
        path: pearInstallation ? pearInstallation.path : null,
        canonicalPath: pearInstallation ? pearInstallation.canonicalPath : null,
        version: pearInstallation ? pearInstallation.version : null,
        source: pearInstallation ? (pearInstallation.source || "system") : null,
      }));
      continue;
    }

    const found = await findBinary(tool.binary, { projectPath, env, platform, homeDir });
    let version = null;
    if (found && tool.id === "bare") {
      const probe = await runProbe(found.path, ["--version"], TOOL_PROBE_TIMEOUT_MS);
      if (probe && probe.code === 0) {
        const match = probe.output.trim().match(/v?(\d+\.\d+\.\d+(?:[-+][^\s]+)?)/u);
        if (match) version = match[1];
      }
    }

    results.push(Object.freeze({
      id: tool.id,
      name: tool.name,
      binary: tool.binary,
      category: tool.category,
      available: Boolean(found),
      path: found ? found.path : null,
      canonicalPath: found ? found.canonicalPath : null,
      version,
      source: found ? found.source : null,
    }));
  }
  return Object.freeze(results);
}

async function selectPearExecutable(dialog, parentWindow, options = {}) {
  const result = await dialog.showOpenDialog(parentWindow, {
    title: "Select the Pear executable",
    buttonLabel: "Use Pear",
    properties: ["openFile", "dontAddToRecent"],
    filters: process.platform === "win32"
      ? [{ name: "Executables", extensions: ["exe"] }]
      : undefined,
  });
  if (result.canceled || result.filePaths.length !== 1) return null;
  return inspectPearInstallation(result.filePaths[0], options);
}

module.exports = {
  TOOL_PROBE_TIMEOUT_MS,
  VERIFY_TIMEOUT_MS,
  canonicalExecutable,
  discoverCompanionTools,
  discoverPear,
  discoverPearInstallation,
  findBinary,
  inspectExecutable,
  inspectPearInstallation,
  parsePearVersionText,
  pathEntries,
  resolveExecutable,
  runProbe,
  selectPearExecutable,
  standardSearchRoots,
  validatePearExecutable,
  verifyExecutable,
};

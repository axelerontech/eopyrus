"use strict";

const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { normalizeCores, normalizeVersions } = require("../pear/normalizers");
const { buildToolArgv } = require("../../shared/tool-manifests");

function defaultPearStorageDir(platform = process.platform, homeDir = os.homedir(), env = process.env) {
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", "pear");
  }
  if (platform === "win32") {
    const appData = env.APPDATA || path.join(homeDir, "AppData", "Roaming");
    return path.win32.join(appData, "pear");
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
  return path.join(configHome, "pear");
}

function redactPath(value, homeDir = os.homedir()) {
  if (typeof value !== "string" || !homeDir) return value;
  return value.split(homeDir).join("~");
}

function redactObject(value, homeDir = os.homedir()) {
  if (typeof value === "string") return redactPath(value, homeDir);
  if (Array.isArray(value)) return value.map((item) => redactObject(item, homeDir));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/(?:secret|password|token|private)/iu.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactObject(v, homeDir);
      }
    }
    return out;
  }
  return value;
}

function createDiagnosticsDomainService({
  getRuntimeState,
  runPear,
  operationsLog,
  networkService,
  pyrusDataDir,
  dialog,
  getParentWindow,
  now = Date.now,
}) {
  async function getDiagnostics() {
    const runtime = await getRuntimeState();
    const errors = [];

    let versions = {
      platform: { version: runtime.pearVersion || null, key: null, fork: null, length: null },
      runtimes: { pear: runtime.pearVersion || null, bare: null },
      libraries: {},
      modules: {},
      diagnostics: [],
    };
    let cores = {
      count: 0,
      writable: 0,
      byteLength: 0,
      cores: [],
      groups: [],
      diagnostics: [],
    };

    if (runtime.pearAvailable) {
      const [versionsOutcome, coresOutcome] = await Promise.allSettled([
        runPear({
          argv: buildToolArgv("pear", "versions", { options: { modules: true, json: true } }),
          timeoutMs: 25_000,
        }),
        runPear({
          argv: buildToolArgv("pear", "cores", { options: { json: true } }),
          timeoutMs: 25_000,
        }),
      ]);

      if (versionsOutcome.status === "fulfilled") {
        versions = normalizeVersions(versionsOutcome.value.events);
      } else {
        errors.push(`pear versions failed: ${versionsOutcome.reason && versionsOutcome.reason.message}`);
      }

      if (coresOutcome.status === "fulfilled") {
        cores = normalizeCores(coresOutcome.value.events);
      } else {
        errors.push(`pear cores failed: ${coresOutcome.reason && coresOutcome.reason.message}`);
      }
    } else {
      errors.push("Pear CLI executable was not found. Configure it in Runtime Settings.");
    }

    const [operations, seeds, infraServices] = await Promise.all([
      operationsLog.list(),
      networkService.listSeeds(),
      networkService.listInfraServices(),
    ]);

    return {
      generatedAt: now(),
      runtime: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.versions.node,
        electronVersion: process.versions.electron || null,
        pearAvailable: Boolean(runtime.pearAvailable),
        pearPath: runtime.pearPath || null,
        pearVersion: runtime.pearVersion || null,
        capabilityState: runtime.capabilityState || (runtime.pearAvailable ? "supported" : "unavailable"),
        capabilityReason: runtime.capabilityReason || null,
        unknownSubcommands: runtime.unknownSubcommands || [],
      },
      versions,
      cores,
      storage: {
        pearDir: defaultPearStorageDir(),
        pyrusDataDir: pyrusDataDir || null,
      },
      services: {
        activeSeeds: seeds.filter((s) => s.state === "running").length,
        activeInfra: infraServices.filter((s) => s.state === "running").length,
      },
      operations: operations.slice(0, 50),
      errors,
    };
  }

  async function exportDiagnostics() {
    const report = await getDiagnostics();
    const redacted = redactObject(report);
    if (!dialog) throw new Error("Save dialog is unavailable");
    const picked = await dialog.showSaveDialog(getParentWindow ? getParentWindow() : undefined, {
      title: "Export Redacted Diagnostics Report",
      defaultPath: `pyrus-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    await fsp.writeFile(picked.filePath, `${JSON.stringify(redacted, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return { canceled: false, path: picked.filePath };
  }

  return {
    getDiagnostics,
    exportDiagnostics,
  };
}

module.exports = {
  createDiagnosticsDomainService,
  defaultPearStorageDir,
  redactObject,
  redactPath,
};

"use strict";

const path = require("node:path");
const locator = require("./locator");
const {
  CAPABILITIES,
  MIN_STRUCTURED_PEAR_VERSION,
  atLeast,
  parseSemver,
} = require("../../shared/runtime-contracts");
const { getTool } = require("../../shared/tool-manifests");

const NO_CAPABILITIES = Object.freeze([]);
const HELP_PROBE_TIMEOUT_MS = 10_000;
const capabilityCache = new Map();

class PearCapabilityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PearCapabilityError";
    this.code = code;
  }
}

function parsePearVersionOutput(output) {
  const parsed = locator.parsePearVersionText(output);
  return parsed ? parseSemver(parsed.version) : null;
}

function parseHelpSubcommands(helpOutput) {
  if (typeof helpOutput !== "string" || !helpOutput) return Object.freeze([]);
  const commands = new Set();
  for (const line of helpOutput.split(/\r?\n/u)) {
    const match = line.match(/^\s{1,6}([a-z][a-z0-9-]{1,31})(?:\s+\[|\s+<|\s{2,})/u);
    if (match && match[1] !== "pear" && match[1] !== "usage") {
      commands.add(match[1]);
    }
  }
  return Object.freeze([...commands].sort());
}

function normalizedVersion(versionValue) {
  if (typeof versionValue === "string") return parseSemver(versionValue);
  if (
    !versionValue
    || !Number.isSafeInteger(versionValue.major)
    || !Number.isSafeInteger(versionValue.minor)
    || !Number.isSafeInteger(versionValue.patch)
    || versionValue.major < 0
    || versionValue.minor < 0
    || versionValue.patch < 0
  ) {
    return null;
  }
  const prerelease =
    typeof versionValue.prerelease === "string" && versionValue.prerelease
      ? versionValue.prerelease
      : null;
  return Object.freeze({
    major: versionValue.major,
    minor: versionValue.minor,
    patch: versionValue.patch,
    prerelease,
    raw: `${versionValue.major}.${versionValue.minor}.${versionValue.patch}${prerelease ? `-${prerelease}` : ""}`,
  });
}

function capabilitiesForVersion(versionValue, discoveredSubcommands = null) {
  const version = normalizedVersion(versionValue);
  if (!version || !atLeast(version, MIN_STRUCTURED_PEAR_VERSION)) {
    return Object.freeze({
      state: "unsupported",
      supported: false,
      contract: null,
      version: version || null,
      capabilities: NO_CAPABILITIES,
      discoveredSubcommands: Object.freeze([]),
      unknownSubcommands: Object.freeze([]),
      reason: `Pear ${MIN_STRUCTURED_PEAR_VERSION.join(".")} or newer is required for structured operations`,
    });
  }

  const pearTool = getTool("pear");
  const manifestById = new Map(pearTool.commands.map((cmd) => [cmd.id, cmd]));
  const discoveredSet = Array.isArray(discoveredSubcommands) && discoveredSubcommands.length > 0
    ? new Set(discoveredSubcommands)
    : null;

  const supportedCapabilities = [];
  for (const cap of CAPABILITIES) {
    const manifest = manifestById.get(cap);
    const meetsMinVersion = !manifest || !manifest.minVersion || atLeast(version, manifest.minVersion);
    if (discoveredSet) {
      if (discoveredSet.has(cap) || (meetsMinVersion && cap === "versions")) {
        supportedCapabilities.push(cap);
      }
    } else if (meetsMinVersion) {
      supportedCapabilities.push(cap);
    }
  }

  const unknownSubcommands = discoveredSet
    ? [...discoveredSet].filter((cmd) => !manifestById.has(cmd)).sort()
    : [];

  const isKnownSeries = version.major === 3 && version.minor >= 2 && version.minor <= 8;
  return Object.freeze({
    state: isKnownSeries ? "supported" : "forward-compatible",
    supported: true,
    contract: "pear-3.x-ndjson",
    version,
    capabilities: Object.freeze(supportedCapabilities),
    discoveredSubcommands: Object.freeze(discoveredSet ? [...discoveredSet].sort() : []),
    unknownSubcommands: Object.freeze(unknownSubcommands),
    reason: isKnownSeries
      ? null
      : `Pear v${version.raw} is newer than Eopyrus's tested 3.8 baseline; running in version-tolerant mode.`,
  });
}

async function inspectPearCapabilities(executable, options = {}) {
  if (typeof executable !== "string" || !path.isAbsolute(executable)) {
    throw new PearCapabilityError(
      "PEAR_EXECUTABLE_INVALID",
      "Pear executable must be an already-resolved absolute path",
    );
  }

  const resolveFn = options.resolveExecutable || locator.resolveExecutable;
  const inspectFn = options.inspectExecutable || locator.inspectExecutable;
  const probeHelpFn = options.probeHelp;

  const resolved = await resolveFn(executable, options.platform);
  if (!resolved) {
    throw new PearCapabilityError(
      "PEAR_EXECUTABLE_INVALID",
      "Pear executable did not pass executable verification",
    );
  }

  const info = await inspectFn(resolved.path, options.timeoutMs, options.envOverrides);
  if (!info || typeof info.version !== "string") {
    throw new PearCapabilityError(
      "PEAR_VERSION_UNAVAILABLE",
      "Pear executable did not return stable version metadata",
    );
  }

  const cacheKey = `${resolved.canonicalPath}@${info.version}`;
  if (!options.bypassCache && capabilityCache.has(cacheKey)) {
    return capabilityCache.get(cacheKey);
  }

  let discoveredSubcommands = null;
  if (options.probeHelp !== false) {
    try {
      const helpOutput = typeof probeHelpFn === "function"
        ? await probeHelpFn(resolved.path)
        : await locator.runProbe(resolved.path, ["--help"], HELP_PROBE_TIMEOUT_MS, options.envOverrides)
          .then((res) => (res && res.output ? res.output : ""));
      const parsed = parseHelpSubcommands(helpOutput);
      if (parsed.length > 0) discoveredSubcommands = parsed;
    } catch {
      // Help probe is optional; fall back to SemVer-gated capabilities.
    }
  }

  const record = capabilitiesForVersion(info.version, discoveredSubcommands);
  if (!record.version) {
    throw new PearCapabilityError("PEAR_VERSION_INVALID", "Pear returned invalid SemVer metadata");
  }

  const frozen = Object.freeze({
    ...record,
    executable: resolved.path,
    canonicalExecutable: resolved.canonicalPath,
    checkoutLink: info.link || null,
    checkoutKey: info.key || null,
    fork: info.fork ?? null,
    length: info.length ?? null,
  });

  if (!options.bypassCache) {
    capabilityCache.set(cacheKey, frozen);
  }
  return frozen;
}

function clearCapabilityCache() {
  capabilityCache.clear();
}

function requireStructuredCapabilities(record) {
  if (!record || record.supported !== true) {
    const reason =
      record && record.reason
        ? record.reason
        : `Pear ${MIN_STRUCTURED_PEAR_VERSION.join(".")} or newer is required`;
    throw new PearCapabilityError("PEAR_VERSION_UNSUPPORTED", reason);
  }
  return record;
}

module.exports = {
  PEAR_32_CAPABILITIES: CAPABILITIES,
  PearCapabilityError,
  capabilitiesForVersion,
  clearCapabilityCache,
  inspectPearCapabilities,
  parseHelpSubcommands,
  parsePearVersionOutput,
  requireStructuredCapabilities,
};

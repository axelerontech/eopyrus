"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ALLOWED_ENVIRONMENT_KEYS = Object.freeze([
  // User & OS paths
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "USERPROFILE",
  "USERNAME",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
  "TMPDIR",
  "TMP",
  "TEMP",
  // Locale & terminal hints
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "COLORTERM",
  // Network proxies & corporate TLS trust
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  // Linux desktop session
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "DBUS_SESSION_BUS_ADDRESS",
  // Windows runtime & system directories
  "PATHEXT",
  "SystemRoot",
  "SYSTEMROOT",
  "SystemDrive",
  "SYSTEMDRIVE",
  "windir",
  "WINDIR",
  "ComSpec",
  "COMSPEC",
  "ProgramData",
  "PROGRAMDATA",
  "ProgramFiles",
  "PROGRAMFILES",
  "ProgramFiles(x86)",
  "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS",
]);

const SENSITIVE_PEAR_ENV = /(?:SECRET|TOKEN|PASSWORD|PASS|PRIVATE|CREDENTIAL|AUTH|SEED_KEY|SIGNING_KEY)/iu;
const BLOCKED_ENV_KEYS = new Set([
  "NODE_OPTIONS",
  "ELECTRON_RUN_AS_NODE",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "BASH_ENV",
  "ENV",
  "PROMPT_COMMAND",
]);

function isSafeEnvValue(value) {
  return typeof value === "string" && value.length <= 32_768 && !value.includes("\0");
}

function isAllowedDynamicKey(key) {
  if (typeof key !== "string" || !key || BLOCKED_ENV_KEYS.has(key)) return false;
  if (key.startsWith("DYLD_") || key.startsWith("LD_")) return false;
  if (key.startsWith("PEAR_") && !SENSITIVE_PEAR_ENV.test(key)) return true;
  return false;
}

function sanitizedPath(value, platform = process.platform, prependEntries = []) {
  const delimiter = platform === "win32" ? ";" : ":";
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const directories = [];
  const seen = new Set();

  const rawEntries = [
    ...(Array.isArray(prependEntries) ? prependEntries : []),
    ...(typeof value === "string" ? value.split(delimiter) : []),
  ];

  for (let entry of rawEntries) {
    if (typeof entry !== "string") continue;
    entry = entry.trim();
    if (entry.length >= 2 && entry.startsWith('"') && entry.endsWith('"')) {
      entry = entry.slice(1, -1);
    }
    if (!entry || entry.includes("\0") || !pathApi.isAbsolute(entry)) continue;
    try {
      const canonical = fs.realpathSync(entry);
      if (!fs.statSync(canonical).isDirectory()) continue;
      const dedupeKey = platform === "win32" ? canonical.toLowerCase() : canonical;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      // Keep the original entry when it resolves cleanly so stable symlinked
      // bin folders (e.g. ~/.local/bin) stay readable and intact in PATH.
      directories.push(entry);
    } catch {
      // Skip missing or non-directory PATH entries.
    }
  }
  return directories.join(delimiter);
}

function sanitizedEnvironment(source = process.env, options = {}) {
  const platform = options.platform || process.platform;
  const environment = Object.create(null);

  for (const name of ALLOWED_ENVIRONMENT_KEYS) {
    const value = source[name];
    if (isSafeEnvValue(value)) environment[name] = value;
  }

  for (const [name, value] of Object.entries(source || {})) {
    if (isAllowedDynamicKey(name) && isSafeEnvValue(value)) {
      environment[name] = value;
    }
  }

  if (options.overrides && typeof options.overrides === "object") {
    for (const [name, value] of Object.entries(options.overrides)) {
      if (BLOCKED_ENV_KEYS.has(name) || name.startsWith("DYLD_") || name.startsWith("LD_")) continue;
      if (isSafeEnvValue(value)) environment[name] = value;
    }
  }

  environment.PATH = sanitizedPath(source && source.PATH, platform, options.prependPath);
  return environment;
}

module.exports = {
  ALLOWED_ENVIRONMENT_KEYS,
  sanitizedEnvironment,
  sanitizedPath,
};

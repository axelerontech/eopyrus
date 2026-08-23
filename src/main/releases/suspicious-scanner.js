"use strict";

const path = require("node:path");

const SCAN_LIMITS = Object.freeze({
  MAX_ENTRIES: 10_000,
  MAX_FINDINGS: 256,
  MAX_PREVIEW_BYTES: 8192,
  LARGE_ADDITION_BYTES: 100 * 1024 * 1024,
});

const SECRET_BASENAME = /^(?:\.env(?:\..+)?|\.npmrc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)|.*\.(?:pem|key|p7b|p7c|p12|pfx|jks|keystore|mobileprovision)|credentials?(?:\..+)?|secrets?(?:\..+)?)$/iu;
const JUNK_BASENAME = /^(?:\.DS_Store|Thumbs\.db|desktop\.ini|.*(?:\.swp|\.swo|~|\.tmp)|\.idea|\.vscode|\.fleet|\.history)$/iu;
const ARCHIVE_BINARY = /\.(?:zip|tar|tgz|gz|bz2|xz|7z|rar|dmg|exe|dll|so|dylib|node|wasm)$/iu;
const EXPECTED_BUILD_BINARY = /\.(?:exe|dll|so|dylib|node|wasm|appimage|pak|bin|dat|icns|ico|asar)$/iu;
const CREDENTIAL_TEXT = /(?:BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|(?:api[_-]?key|client[_-]?secret|access[_-]?token|github[_-]?token|aws[_-]?secret[_-]?access[_-]?key|password|authorization)\s*[:=]\s*["']?[A-Za-z0-9_+\/= .-]{8,})/iu;

function isExpectedBuildOutputPath(posixPath) {
  const lower = posixPath.toLowerCase();
  return (
    lower.startsWith("by-arch/")
    || lower.includes("/by-arch/")
    || lower.includes(".app/contents/")
    || lower.startsWith("prebuilds/")
  );
}

function normalizedEntry(entry) {
  const rawPath = String(entry.path || entry.file || "");
  const pathname = rawPath.replaceAll("\\", "/").replace(/^\.\//u, "").replace(/^\/+/u, "");
  const actionValue = String(entry.action || entry.type || "change").toLowerCase();
  const action = /delete|remove|purge/u.test(actionValue)
    ? "delete"
    : /add|create/u.test(actionValue)
      ? "add"
      : "change";
  const beforeBytes = Number.isSafeInteger(entry.beforeBytes) && entry.beforeBytes >= 0 ? entry.beforeBytes : 0;
  const afterBytes = Number.isSafeInteger(entry.afterBytes) && entry.afterBytes >= 0
    ? entry.afterBytes
    : Number.isSafeInteger(entry.bytes) && entry.bytes >= 0
      ? entry.bytes
      : 0;
  const preview = typeof entry.preview === "string"
    ? entry.preview.slice(0, SCAN_LIMITS.MAX_PREVIEW_BYTES)
    : typeof entry.contentPreview === "string"
      ? entry.contentPreview.slice(0, SCAN_LIMITS.MAX_PREVIEW_BYTES)
      : "";
  return { path: pathname, action, beforeBytes, afterBytes, preview };
}

function scanSuspiciousContent(diff, customLimits = {}) {
  if (!Array.isArray(diff)) throw new TypeError("semantic diff must be an array");
  const limits = { ...SCAN_LIMITS, ...customLimits };
  const entries = diff
    .slice(0, limits.MAX_ENTRIES)
    .map(normalizedEntry)
    .sort((a, b) => a.path.localeCompare(b.path, "en") || a.action.localeCompare(b.action, "en"));

  const findings = [];
  const add = (entry, code, severity, message) => {
    if (findings.length < limits.MAX_FINDINGS) {
      findings.push(Object.freeze({ path: entry.path, code, severity, message }));
    }
  };

  for (const entry of entries) {
    const basename = path.posix.basename(entry.path);
    const inBuildOutput = isExpectedBuildOutputPath(entry.path);

    if (SECRET_BASENAME.test(basename)) {
      add(entry, "secret-file", "high", "Possible secret, private key, certificate, or credential file.");
    }
    if (JUNK_BASENAME.test(basename) || entry.path.split("/").some((part) => JUNK_BASENAME.test(part))) {
      add(entry, "local-state", "medium", "Local OS, editor, or temporary state file is included.");
    }
    if (ARCHIVE_BINARY.test(basename) && !(inBuildOutput && EXPECTED_BUILD_BINARY.test(basename))) {
      add(entry, "unexpected-binary", "medium", "Unexpected archive or binary outside by-arch/ build outputs.");
    }
    const segments = entry.path.toLowerCase().split("/");
    const generated = segments.filter((part) => /^(?:deployment|deploy|dist|build|out|by-arch)$/u.test(part));
    if (generated.length > 1) {
      add(entry, "nested-generated-output", "high", "Generated deployment output appears nested inside another generated tree.");
    }
    if (entry.action === "add" && entry.afterBytes > limits.LARGE_ADDITION_BYTES && !inBuildOutput) {
      add(entry, "large-addition", "high", "Unexpectedly large file addition outside by-arch/.");
    }
    if (entry.action === "delete") {
      add(entry, "deletion", "medium", "Dry-run deletes content from the target drive.");
    }
    if (entry.preview && CREDENTIAL_TEXT.test(entry.preview)) {
      add(entry, "credential-pattern", "high", "Text preview contains a credential-like pattern.");
    }
  }

  if (diff.length > limits.MAX_ENTRIES) {
    add({ path: "" }, "scan-truncated", "high", "Diff exceeded the deterministic scan entry limit.");
  }

  return Object.freeze(findings);
}

module.exports = { SCAN_LIMITS, isExpectedBuildOutputPath, scanSuspiciousContent };

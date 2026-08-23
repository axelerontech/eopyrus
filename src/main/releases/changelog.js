"use strict";

const { createHash } = require("node:crypto");

const SEMVER = "(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-([0-9A-Za-z.-]+))?(?:\\+[0-9A-Za-z.-]+)?";
const HEADING = new RegExp(`^#{1,3}\\s+(?:\\[)?v?(${SEMVER})(?:\\])?(?:\\s+-\\s+.+)?\\s*$`, "u");

function parseChangelog(text) {
  if (text == null) return Object.freeze({ exists: false, valid: false, versions: Object.freeze([]), errors: Object.freeze([]), contentHash: null });
  if (typeof text !== "string") throw new TypeError("changelog text must be a string");
  const versions = [];
  const errors = [];
  const seen = new Set();
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^#{1,3}\s/u.test(lines[index])) continue;
    const match = lines[index].match(HEADING);
    if (!match) {
      if (/\d+\.\d+/u.test(lines[index])) errors.push({ line: index + 1, reason: "invalid SemVer heading" });
      continue;
    }
    if (seen.has(match[1])) errors.push({ line: index + 1, reason: "duplicate version heading" });
    else { seen.add(match[1]); versions.push(match[1]); }
  }
  return Object.freeze({ exists: true, valid: errors.length === 0 && versions.length > 0, versions: Object.freeze(versions), errors: Object.freeze(errors), contentHash: createHash("sha256").update(text).digest("hex") });
}

function changelogStatus(text, packageVersion, deploymentDiff = null) {
  const parsed = parseChangelog(text);
  const currentVersionPresent = typeof packageVersion === "string" && parsed.versions.includes(packageVersion);
  const deployed = Array.isArray(deploymentDiff) && deploymentDiff.some((entry) => {
    const name = String(entry.path || entry.file || "").replaceAll("\\", "/");
    return name === "CHANGELOG.md" && entry.action !== "delete" && entry.type !== "deletion";
  });
  return Object.freeze({ ...parsed, currentVersion: packageVersion || null, currentVersionPresent, includedInProposal: deploymentDiff === null ? null : deployed });
}

function publishedRange(adapterResult) {
  if (!adapterResult || typeof adapterResult !== "object") return null;
  const from = typeof adapterResult.from === "string" ? adapterResult.from : null;
  const to = typeof adapterResult.to === "string" ? adapterResult.to : null;
  return from || to ? Object.freeze({ from, to }) : null;
}

module.exports = { changelogStatus, parseChangelog, publishedRange };

"use strict";

const MIN_STRUCTURED_PEAR_VERSION = Object.freeze([3, 2, 0]);

const CAPABILITIES = Object.freeze([
  "touch",
  "build",
  "make",
  "stage",
  "provision",
  "seed",
  "blind-peer",
  "blind-relay",
  "identity",
  "install",
  "info",
  "dump",
  "changelog",
  "cores",
  "data",
  "gc",
  "versions",
  "multisig",
  "sidecar",
]);

function parseSemver(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u);
  if (!match) return null;
  return Object.freeze({
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || null,
    raw: `${match[1]}.${match[2]}.${match[3]}${match[4] ? `-${match[4]}` : ""}`,
  });
}

function compareSemver(leftValue, rightValue) {
  const left = typeof leftValue === "string" ? parseSemver(leftValue) : leftValue;
  const right = Array.isArray(rightValue)
    ? { major: rightValue[0], minor: rightValue[1], patch: rightValue[2], prerelease: null }
    : typeof rightValue === "string"
      ? parseSemver(rightValue)
      : rightValue;
  if (!left || !right) return -1;

  for (const key of ["major", "minor", "patch"]) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }

  if (!left.prerelease && !right.prerelease) return 0;
  if (left.prerelease && !right.prerelease) return -1;
  if (!left.prerelease && right.prerelease) return 1;

  const leftParts = left.prerelease.split(".");
  const rightParts = right.prerelease.split(".");
  const len = Math.max(leftParts.length, rightParts.length);
  for (let i = 0; i < len; i += 1) {
    if (leftParts[i] === undefined) return -1;
    if (rightParts[i] === undefined) return 1;
    const lNum = /^\d+$/u.test(leftParts[i]) ? Number(leftParts[i]) : null;
    const rNum = /^\d+$/u.test(rightParts[i]) ? Number(rightParts[i]) : null;
    if (lNum !== null && rNum !== null) {
      if (lNum !== rNum) return lNum > rNum ? 1 : -1;
    } else if (lNum !== null) {
      return -1;
    } else if (rNum !== null) {
      return 1;
    } else if (leftParts[i] !== rightParts[i]) {
      return leftParts[i] > rightParts[i] ? 1 : -1;
    }
  }
  return 0;
}

function atLeast(version, minimum = MIN_STRUCTURED_PEAR_VERSION) {
  if (!version) return false;
  return compareSemver(version, minimum) >= 0;
}

module.exports = {
  CAPABILITIES,
  MIN_STRUCTURED_PEAR_VERSION,
  atLeast,
  compareSemver,
  parseSemver,
};

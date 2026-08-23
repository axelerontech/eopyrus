"use strict";

const { LINK_KINDS } = require("../../shared/domain-contracts");

const MAX_LINK_LENGTH = 4096;
const Z32_KEY = "[ybndrfg8ejkmcpqxot1uwisza345h769]{52}";
const HEX_KEY = "[0-9a-f]{64}";
const KEY_PATTERN = new RegExp(`^(?:${Z32_KEY}|${HEX_KEY})$`, "u");
const VERSION_PATTERN = new RegExp(`^(0|[1-9]\\d{0,9})\\.(0|[1-9]\\d{0,15})\\.(${Z32_KEY}|${HEX_KEY})$`, "u");
const CONTROL_PATTERN = /[\0-\x1f\x7f]/u;

function invalid(message = "Invalid Pear link") {
  throw new TypeError(message);
}

function validateKey(key, label = "Pear key") {
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) invalid(`${label} is invalid`);
  return key;
}

function validatePath(pathname) {
  if (pathname === "") return Object.freeze([]);
  if (!pathname.startsWith("/") || pathname.endsWith("/") || pathname.includes("\\")) {
    invalid("Pear link path is invalid");
  }
  const rawSegments = pathname.slice(1).split("/");
  if (rawSegments.length > 64) invalid("Pear link path is too deep");
  return Object.freeze(
    rawSegments.map((rawSegment) => {
      if (!rawSegment || rawSegment.length > 768 || CONTROL_PATTERN.test(rawSegment)) {
        invalid("Pear link path segment is invalid");
      }
      let decoded;
      try {
        decoded = decodeURIComponent(rawSegment);
      } catch {
        invalid("Pear link path encoding is invalid");
      }
      if (
        !decoded
        || decoded === "."
        || decoded === ".."
        || decoded.length > 255
        || decoded.includes("/")
        || decoded.includes("\\")
        || CONTROL_PATTERN.test(decoded)
      ) {
        invalid("Pear link path segment is unsafe");
      }
      return decoded;
    }),
  );
}

function validateFragment(fragment) {
  if (fragment === null) return null;
  if (!fragment || fragment.length > 512 || CONTROL_PATTERN.test(fragment) || fragment.includes("#")) {
    invalid("Pear link hash is invalid");
  }
  let decoded;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    invalid("Pear link hash encoding is invalid");
  }
  if (!decoded || CONTROL_PATTERN.test(decoded)) invalid("Pear link hash is invalid");
  return decoded;
}

function parsePearLink(value) {
  if (
    typeof value !== "string"
    || value.length > MAX_LINK_LENGTH
    || CONTROL_PATTERN.test(value)
    || !value.startsWith("pear://")
  ) {
    invalid();
  }

  const remainder = value.slice(7);
  if (!remainder || remainder.includes("?") || remainder.includes("@")) invalid();

  const hashIndex = remainder.indexOf("#");
  const beforeHash = hashIndex === -1 ? remainder : remainder.slice(0, hashIndex);
  const rawHash = hashIndex === -1 ? null : remainder.slice(hashIndex + 1);
  const slashIndex = beforeHash.indexOf("/");
  const authority = slashIndex === -1 ? beforeHash : beforeHash.slice(0, slashIndex);
  const pathname = slashIndex === -1 ? "" : beforeHash.slice(slashIndex);
  if (!authority || authority.includes(":")) invalid();

  const version = authority.match(VERSION_PATTERN);
  let key;
  let fork = null;
  let length = null;
  let baseKind;

  if (version) {
    fork = Number(version[1]);
    length = Number(version[2]);
    if (!Number.isSafeInteger(fork) || !Number.isSafeInteger(length)) {
      invalid("Pear link version is outside the supported range");
    }
    key = validateKey(version[3]);
    baseKind = "versioned";
  } else {
    key = validateKey(authority);
    baseKind = "stable";
  }

  const segments = validatePath(pathname);
  const hash = validateFragment(rawHash);
  const kind = hash !== null ? "hash" : segments.length > 0 ? "path" : baseKind;
  if (!LINK_KINDS.includes(kind)) invalid();

  return Object.freeze({
    canonical: value,
    kind,
    baseKind,
    key,
    fork,
    length,
    stableLink: `pear://${key}`,
    path: segments.length ? `/${segments.join("/")}` : null,
    pathSegments: segments,
    hash,
  });
}

function isPearLink(value) {
  try {
    parsePearLink(value);
    return true;
  } catch {
    return false;
  }
}

function isVersionedPearLink(value) {
  try {
    return parsePearLink(value).baseKind === "versioned";
  } catch {
    return false;
  }
}

module.exports = {
  KEY_PATTERN,
  MAX_LINK_LENGTH,
  isPearLink,
  isVersionedPearLink,
  parsePearLink,
  validateKey,
};

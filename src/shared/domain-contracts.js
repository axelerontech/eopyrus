"use strict";

const RELEASE_LINE_KINDS = Object.freeze([
  "development",
  "preview",
  "rc",
  "prerelease",
  "production",
  "custom",
]);

const TRUST_MODES = Object.freeze([
  "writable",
  "provisioned",
  "multisig",
  "unknown",
]);

const LINK_KINDS = Object.freeze([
  "stable",
  "versioned",
  "path",
  "hash",
  "unknown",
]);

const RISK_LEVELS = Object.freeze([
  "read",
  "write",
  "network",
  "destructive",
  "tty",
]);

const CONTROL_CHARS = /[\0\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requireExactObject(value, required = [], optional = [], label = "value") {
  if (!isPlainObject(value)) throw new TypeError(`${label} must be a plain object`);
  const allowed = new Set([...required, ...optional]);
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw new TypeError(`${label}.${key} is required`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`${label}.${key} is not allowed`);
  }
  return value;
}

function requireIdentifier(value, label = "id") {
  if (typeof value !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/u.test(value)) {
    throw new TypeError(`${label} is invalid`);
  }
  return value;
}

function requireBoundedString(value, label, maximum = 4096, optional = false) {
  if (optional && value == null) return null;
  if (
    typeof value !== "string"
    || value.length === 0
    || value.length > maximum
    || CONTROL_CHARS.test(value)
  ) {
    throw new TypeError(`${label} is invalid`);
  }
  return value;
}

function stripControlText(value, maximum = 512) {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t\0-\u001f\u007f-\u009f]+/gu, " ").trim().slice(0, maximum);
}

module.exports = {
  LINK_KINDS,
  RELEASE_LINE_KINDS,
  RISK_LEVELS,
  TRUST_MODES,
  isPlainObject,
  requireBoundedString,
  requireExactObject,
  requireIdentifier,
  stripControlText,
};

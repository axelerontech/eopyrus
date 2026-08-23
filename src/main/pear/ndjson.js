"use strict";

const { TextDecoder } = require("node:util");
const { LIMITS } = require("../../shared/contracts");
const { OPERATION_LIMITS } = require("../../shared/operation-contracts");
const { isPlainObject } = require("../../shared/domain-contracts");

const DEFAULT_LIMITS = Object.freeze({
  maxLineBytes: OPERATION_LIMITS.MAX_NDJSON_LINE_BYTES,
  maxObjectBytes: OPERATION_LIMITS.MAX_EVENT_BYTES,
  maxEvents: OPERATION_LIMITS.MAX_EVENTS_PER_OPERATION,
  maxTotalBytes: LIMITS.MAX_OUTPUT_BYTES,
});

const COMMON_TAGS = Object.freeze(["final", "error", "progress", "data", "status", "info", "stats"]);

const KNOWN_TAGS_BY_COMMAND = Object.freeze({
  touch: Object.freeze([...COMMON_TAGS, "link", "key"]),
  stage: Object.freeze([
    ...COMMON_TAGS,
    "staging",
    "file",
    "add",
    "addition",
    "change",
    "changed",
    "delete",
    "deletion",
    "link",
    "complete",
  ]),
  provision: Object.freeze([
    ...COMMON_TAGS,
    "provisioning",
    "provisioned",
    "file",
    "add",
    "addition",
    "change",
    "changed",
    "delete",
    "deletion",
    "link",
    "complete",
  ]),
  build: Object.freeze([...COMMON_TAGS, "building", "artifact", "complete", "file"]),
  make: Object.freeze([...COMMON_TAGS, "making", "building", "artifact", "complete", "file"]),
  seed: Object.freeze([
    ...COMMON_TAGS,
    "seeding",
    "peer",
    "peer-add",
    "peer-join",
    "peer-remove",
    "peer-drop",
    "peer-sync",
    "sync",
    "stat",
    "availability",
    "announced",
    "link",
    "blind-peer",
  ]),
  "blind-peer": Object.freeze([
    ...COMMON_TAGS,
    "starting",
    "started",
    "ready",
    "listening",
    "request",
    "requested",
    "peer",
    "sync",
    "key",
    "link",
  ]),
  "blind-relay": Object.freeze([
    ...COMMON_TAGS,
    "starting",
    "started",
    "ready",
    "listening",
    "relay",
    "peer",
    "stat",
    "key",
  ]),
  identity: Object.freeze([...COMMON_TAGS, "identity", "key", "keys"]),
  info: Object.freeze([
    ...COMMON_TAGS,
    "retrieving",
    "metadata",
    "manifest",
    "multisig",
    "link",
    "key",
    "keys",
    "blobs",
  ]),
  dump: Object.freeze([...COMMON_TAGS, "dumping", "file", "entry", "byte-diff", "complete"]),
  install: Object.freeze([...COMMON_TAGS, "installing", "installed", "file", "downloading", "complete"]),
  changelog: Object.freeze([...COMMON_TAGS, "entry", "changelog"]),
  cores: Object.freeze([...COMMON_TAGS, "core"]),
  gc: Object.freeze([...COMMON_TAGS, "core", "cleared"]),
  versions: Object.freeze([...COMMON_TAGS, "version", "platform", "runtimes", "libraries", "modules"]),
  data: Object.freeze([...COMMON_TAGS, "dht", "multisig", "node", "record"]),
  multisig: Object.freeze([
    ...COMMON_TAGS,
    "multisig",
    "multisigging",
    "link",
    "request",
    "verified",
    "commit",
    "committed",
    "key",
    "keys",
    "getting-src-blobs",
    "verify-db-requestable-start",
    "getting-blobs-length",
    "verify-blobs-requestable-start",
    "creating-drive",
    "verify-committable-start",
    "commit-start",
    "verify-committed-start",
  ]),
});

const DEFAULT_KNOWN_TAGS = KNOWN_TAGS_BY_COMMAND;

class PearNDJSONError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "PearNDJSONError";
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

function boundedLimits(value = {}) {
  const limits = { ...DEFAULT_LIMITS, ...value };
  for (const [name, limit] of Object.entries(limits)) {
    if (!Number.isSafeInteger(limit) || limit <= 0 || limit > DEFAULT_LIMITS[name]) {
      throw new RangeError(`${name} must be a positive integer no greater than the shared contract limit`);
    }
  }
  return Object.freeze(limits);
}

function deepFreezeJson(root) {
  const pending = [{ value: root, depth: 0 }];
  const seen = new Set();
  while (pending.length) {
    const { value, depth } = pending.pop();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    if (depth > 64) {
      throw new PearNDJSONError("NDJSON_OBJECT_DEPTH", "NDJSON object nesting exceeds 64 levels");
    }
    seen.add(value);
    for (const child of Object.values(value)) {
      pending.push({ value: child, depth: depth + 1 });
    }
    Object.freeze(value);
  }
  return root;
}

function identity(value, label) {
  if (typeof value !== "string" || value.length === 0 || value.length > 128 || /[\0-\x1f\x7f]/u.test(value)) {
    throw new PearNDJSONError("NDJSON_EVENT_SHAPE", `${label} must be a bounded non-empty string`);
  }
  return value;
}

function validatePearEvent(value, options = {}) {
  if (!isPlainObject(value)) {
    throw new PearNDJSONError("NDJSON_EVENT_SHAPE", "NDJSON record must be a plain object");
  }
  for (const key of Object.keys(value)) {
    if (key !== "cmd" && key !== "tag" && key !== "data") {
      throw new PearNDJSONError("NDJSON_EVENT_SHAPE", `NDJSON record.${key} is not allowed`);
    }
  }

  const cmd = identity(value.cmd, "cmd");
  const tag = identity(value.tag, "tag");

  if (
    Object.hasOwn(value, "data")
    && value.data !== null
    && !isPlainObject(value.data)
    && !Array.isArray(value.data)
    && !(typeof value.data === "string" && value.data.length <= 16_384)
    && typeof value.data !== "number"
    && typeof value.data !== "boolean"
  ) {
    throw new PearNDJSONError("NDJSON_EVENT_SHAPE", "NDJSON record.data has an unsupported shape");
  }

  if (tag === "error" && value.data && isPlainObject(value.data)) {
    if (
      typeof value.data.message !== "string"
      || value.data.message.length === 0
      || value.data.message.length > 8192
    ) {
      throw new PearNDJSONError("NDJSON_ERROR_SHAPE", "structured error data.message is invalid");
    }
    if (
      Object.hasOwn(value.data, "code")
      && value.data.code != null
      && (typeof value.data.code !== "string" || value.data.code.length > 8192)
    ) {
      throw new PearNDJSONError("NDJSON_ERROR_SHAPE", "structured error data.code is invalid");
    }
  }

  const knownTags = options.knownTags || DEFAULT_KNOWN_TAGS;
  const commandTags = knownTags && knownTags[cmd];
  const known = knownTags instanceof Set
    ? knownTags.has(tag)
    : Boolean(commandTags && (commandTags instanceof Set ? commandTags.has(tag) : commandTags.includes(tag)));

  const event = {
    cmd,
    tag,
    data: Object.hasOwn(value, "data") ? value.data : null,
    known,
  };
  if (!known) {
    event.diagnostic = Object.freeze({ type: "unknown-tag", cmd, tag });
  }
  return deepFreezeJson(event);
}

class PearNDJSONParser {
  constructor(options = {}) {
    this.limits = boundedLimits(options.limits);
    this.knownTags = options.knownTags || DEFAULT_KNOWN_TAGS;
    this.pending = Buffer.alloc(0);
    this.totalBytes = 0;
    this.eventCount = 0;
    this.ended = false;
  }

  feed(chunk) {
    if (this.ended) {
      throw new PearNDJSONError("NDJSON_STREAM_ENDED", "cannot feed a completed NDJSON stream");
    }
    if (typeof chunk === "string") chunk = Buffer.from(chunk, "utf8");
    if (!(chunk instanceof Uint8Array)) {
      throw new TypeError("NDJSON chunk must be a string, Buffer, or Uint8Array");
    }
    const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    this.totalBytes += bytes.length;
    if (this.totalBytes > this.limits.maxTotalBytes) {
      throw new PearNDJSONError("NDJSON_TOTAL_LIMIT", "NDJSON stream exceeds the total-byte limit");
    }
    this.pending = this.pending.length ? Buffer.concat([this.pending, bytes]) : Buffer.from(bytes);

    const events = [];
    let newline;
    while ((newline = this.pending.indexOf(0x0a)) !== -1) {
      let line = this.pending.subarray(0, newline);
      this.pending = this.pending.subarray(newline + 1);
      if (line.length && line[line.length - 1] === 0x0d) {
        line = line.subarray(0, line.length - 1);
      }
      if (line.length) events.push(this.#parseLine(line));
    }

    if (this.pending.length > this.limits.maxLineBytes) {
      throw new PearNDJSONError("NDJSON_LINE_LIMIT", "NDJSON line exceeds the line-byte limit");
    }
    return Object.freeze(events);
  }

  resetWindow() {
    if (this.pending.length !== 0 || this.ended) return false;
    this.totalBytes = 0;
    this.eventCount = 0;
    return true;
  }

  finish(chunk) {
    const events = [];
    if (chunk !== undefined) events.push(...this.feed(chunk));
    if (this.ended) {
      throw new PearNDJSONError("NDJSON_STREAM_ENDED", "NDJSON stream is already completed");
    }
    this.ended = true;
    if (this.pending.length) events.push(this.#parseLine(this.pending));
    this.pending = Buffer.alloc(0);
    return Object.freeze(events);
  }

  #parseLine(line) {
    if (line.length > this.limits.maxLineBytes) {
      throw new PearNDJSONError("NDJSON_LINE_LIMIT", "NDJSON line exceeds the line-byte limit");
    }
    if (line.length > this.limits.maxObjectBytes) {
      throw new PearNDJSONError("NDJSON_OBJECT_LIMIT", "NDJSON object exceeds the event-byte limit");
    }
    this.eventCount += 1;
    if (this.eventCount > this.limits.maxEvents) {
      throw new PearNDJSONError("NDJSON_EVENT_LIMIT", "NDJSON stream exceeds the event-count limit");
    }

    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(line);
    } catch {
      throw new PearNDJSONError("NDJSON_UTF8", "NDJSON record is not valid UTF-8", {
        event: this.eventCount,
      });
    }

    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new PearNDJSONError("NDJSON_JSON", "NDJSON record is malformed JSON", {
        event: this.eventCount,
      });
    }

    return validatePearEvent(value, { knownTags: this.knownTags });
  }
}

function parseNDJSONChunks(chunks, options) {
  const parser = new PearNDJSONParser(options);
  const events = [];
  for (const chunk of chunks) events.push(...parser.feed(chunk));
  events.push(...parser.finish());
  return Object.freeze(events);
}

module.exports = {
  DEFAULT_KNOWN_TAGS,
  DEFAULT_LIMITS,
  KNOWN_TAGS_BY_COMMAND,
  PearNDJSONError,
  PearNDJSONParser,
  createNDJSONParser: (options) => new PearNDJSONParser(options),
  parseNDJSONChunks,
  validatePearEvent,
};

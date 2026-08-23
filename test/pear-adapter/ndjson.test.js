"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PearNDJSONParser, parseNDJSONChunks } = require("../../src/main/pear/ndjson");
const fixture = (name) => path.join(__dirname, "..", "fixtures", "pear", name);

test("parses split chunks, multiple lines, CRLF, and absent final events", () => {
  const chunks = JSON.parse(fs.readFileSync(fixture("split-json.chunks.json"), "utf8"));
  const split = parseNDJSONChunks(chunks);
  assert.equal(split.length, 1); assert.equal(split[0].data.path, "app.js"); assert.ok(Object.isFrozen(split[0].data));
  assert.equal(parseNDJSONChunks([fs.readFileSync(fixture("multiple-records.ndjson"))]).length, 2);
  assert.equal(parseNDJSONChunks(JSON.parse(fs.readFileSync(fixture("crlf.chunks.json"), "utf8"))).length, 2);
  const noFinal = parseNDJSONChunks([fs.readFileSync(fixture("no-final.ndjson"))]);
  assert.equal(noFinal.length, 1);
  const emptyFinal = parseNDJSONChunks([fs.readFileSync(fixture("empty-final.ndjson"))]);
  assert.equal(emptyFinal[0].tag, "final"); assert.equal(emptyFinal[0].data, null);
});

test("structured errors and unknown tags retain identity without becoming trusted", () => {
  const error = parseNDJSONChunks([fs.readFileSync(fixture("structured-error.ndjson"))])[0];
  assert.equal(error.tag, "error"); assert.equal(error.data.code, "ERR_PERMISSION");
  const unknown = parseNDJSONChunks([fs.readFileSync(fixture("unknown-tag.ndjson"))])[0];
  assert.equal(unknown.known, false); assert.deepEqual(unknown.diagnostic, { type: "unknown-tag", cmd: "stage", tag: "future-success" });
});

test("malformed JSON and UTF-8 fail deterministically", () => {
  assert.throws(() => parseNDJSONChunks([fs.readFileSync(fixture("malformed-json.ndjson"))]), { code: "NDJSON_JSON" });
  assert.throws(() => parseNDJSONChunks([fs.readFileSync(fixture("malformed-utf8.ndjson"))]), { code: "NDJSON_UTF8" });
});

test("all parser bounds fail closed", () => {
  assert.throws(() => parseNDJSONChunks([fs.readFileSync(fixture("oversized-line.ndjson"))]), { code: "NDJSON_LINE_LIMIT" });
  assert.throws(() => parseNDJSONChunks([fs.readFileSync(fixture("event-flood.ndjson"))], { limits: { maxEvents: 10_000 } }), { code: "NDJSON_EVENT_LIMIT" });
  const object = Buffer.from(JSON.stringify({ cmd: "stage", tag: "file", data: { text: "x".repeat(100) } }) + "\n");
  assert.throws(() => parseNDJSONChunks([object], { limits: { maxObjectBytes: 64 } }), { code: "NDJSON_OBJECT_LIMIT" });
  const parser = new PearNDJSONParser({ limits: { maxTotalBytes: 64 } });
  assert.throws(() => parser.feed(Buffer.alloc(65)), { code: "NDJSON_TOTAL_LIMIT" });
  const countParser = new PearNDJSONParser({ limits: { maxEvents: 1 } });
  assert.equal(countParser.feed('{"cmd":"stage","tag":"final"}\n').length, 1);
  assert.throws(() => countParser.feed('{"cmd":"stage","tag":"final"}\n'), { code: "NDJSON_EVENT_LIMIT" });
});

test("human prose and invalid event shapes never enter semantic streams", () => {
  assert.throws(() => parseNDJSONChunks(["staging app.js\n"]), { code: "NDJSON_JSON" });
  assert.throws(() => parseNDJSONChunks(['{"cmd":"stage","tag":"file","data":[],"extra":true}\n']), { code: "NDJSON_EVENT_SHAPE" });
});

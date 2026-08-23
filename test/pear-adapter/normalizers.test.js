"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parseNDJSONChunks } = require("../../src/main/pear/ndjson");
const {
  MAX_ACTIVITY_ENTRIES,
  applySeedEvent,
  normalizeChangelog,
  normalizeCores,
  normalizeIdentity,
  normalizeInfo,
  normalizeStageOrProvision,
  normalizeVersions,
} = require("../../src/main/pear/normalizers");

const FIXTURES = path.join(__dirname, "..", "fixtures", "pear");

function loadNdjson(...segments) {
  const raw = fs.readFileSync(path.join(FIXTURES, ...segments));
  return parseNDJSONChunks([raw]);
}

test("normalizeVersions parses real Pear 3.8 versions.ndjson without requiring a final tag", () => {
  const events = loadNdjson("protocol-3.8", "versions.ndjson");
  const parsed = normalizeVersions(events);
  assert.equal(parsed.platform.version, "3.8.0");
  assert.equal(parsed.platform.length, 100);
  assert.equal(parsed.runtimes.pear, "3.8.0");
  assert.equal(parsed.runtimes.bare, "1.37.1");
  assert.equal(parsed.libraries.uv, "1.53.0");
  assert.equal(parsed.modules["blind-peer"], "^3.12.6");
});

test("normalizeCores groups paired drive and blobs Hypercores cleanly", () => {
  const events = loadNdjson("protocol-3.8", "cores.ndjson");
  const parsed = normalizeCores(events);
  assert.equal(parsed.count, 5);
  assert.equal(parsed.writable, 2);
  assert.equal(parsed.groups.length, 3);

  const duck = parsed.groups.find((g) => g.name === "duck-standalone-preview");
  assert.ok(duck);
  assert.equal(duck.writable, true);
  assert.equal(duck.dbCore.length, 5);
  assert.equal(duck.blobsCore.length, 590);
  assert.equal(duck.totalBytes, 576 + 801256939);
});

test("normalizeInfo handles Pear 3.8 channel-map upgrade, target objects, keys, blobs, and multisig", () => {
  const events = loadNdjson("protocol-3.8", "info-channel-upgrade.ndjson");
  const info = normalizeInfo(events);
  assert.equal(info.name, "bmus");
  assert.equal(info.productName, "BMus");
  assert.equal(info.version, "1.4.2");
  assert.equal(info.upgradeLink, "pear://dpdamrbkzi66iinzr9hbmhi4hk3a6cz3nucth5h6dymfkoxb18yy");
  assert.deepEqual(info.upgradeChannels, {
    production: "pear://dpdamrbkzi66iinzr9hbmhi4hk3a6cz3nucth5h6dymfkoxb18yy",
    stage: "pear://bttb1sp9h7ebie7mrmar7igt11mpptusr5i1fgihtk4tydtr11io",
  });
  assert.deepEqual(info.targets, [
    { platform: "darwin-arm64", size: 98420112 },
    { platform: "linux-x64", size: 104812544 },
  ]);
  assert.equal(info.blobs.length, 332);
  assert.equal(info.multisig.quorum, 2);
  assert.equal(info.multisig.publicKeys.length, 2);
});

test("normalizeInfo remains compatible with Pear 3.2 fixtures and empty changelogs", () => {
  const infoEvents = loadNdjson("protocol-inspection-3.2", "info.ndjson");
  const manifestEvents = loadNdjson("protocol-inspection-3.2", "manifest.ndjson");
  const info = normalizeInfo(infoEvents, manifestEvents);
  assert.ok(info.link || info.name);

  const emptyChangelog = normalizeChangelog([]);
  assert.equal(emptyChangelog.empty, true);
  assert.deepEqual(emptyChangelog.entries, []);
});

test("normalizeIdentity extracts publicKey from real Pear 3.8 identity output", () => {
  const events = loadNdjson("protocol-3.8", "identity-seed.ndjson");
  assert.equal(
    normalizeIdentity(events),
    "rxfe1pqkgnj8613cypudot5gpo7zdrkjpdhju6p75uwmppzboj6y",
  );
});

test("normalizeStageOrProvision produces deterministic sorted semantic diffs", () => {
  const events = loadNdjson("stage-diff.ndjson");
  const stage = normalizeStageOrProvision(events);
  assert.ok(stage.summary.total >= 0);
  const paths = stage.diff.map((d) => d.path);
  assert.deepEqual(paths, [...paths].sort((a, b) => a.localeCompare(b, "en")));
});

test("applySeedEvent tracks peers, stats, and enforces bounded activity ring buffer", () => {
  let state = { link: "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy", peers: [], syncedPeers: [], activity: [] };
  state = applySeedEvent(state, { cmd: "seed", tag: "peer-join", data: { peer: "peer-aaa" } }, 100);
  state = applySeedEvent(state, { cmd: "seed", tag: "stats", data: { uploadSpeed: 5000, nat: "port-consistent" } }, 200);
  assert.deepEqual(state.peers, ["peer-aaa"]);
  assert.equal(state.uploadSpeed, 5000);
  assert.equal(state.nat, "port-consistent");

  for (let i = 0; i < MAX_ACTIVITY_ENTRIES + 50; i += 1) {
    state = applySeedEvent(state, { cmd: "seed", tag: "status", data: { message: `evt-${i}` } }, 300 + i);
  }
  assert.equal(state.activity.length, MAX_ACTIVITY_ENTRIES);
  assert.equal(state.activity.at(-1).summary, `evt-${MAX_ACTIVITY_ENTRIES + 49}`);
});

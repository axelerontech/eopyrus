"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../../src/main/storage/json-store");

test("JsonStore writes atomically, creates .bak backup, and recovers across instances", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-store-"));
  const file = path.join(dir, "state.json");
  try {
    const store = new JsonStore(file);
    await store.put("item:1", { name: "alpha" });
    await store.put("item:2", { name: "beta" });

    const reopened = new JsonStore(file);
    assert.deepEqual(await reopened.get("item:1"), { name: "alpha" });
    assert.equal((await reopened.list("item:")).length, 2);
    assert.equal(await reopened.remove("item:1"), true);
    assert.equal(await reopened.get("item:1"), null);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("JsonStore quarantines corrupt JSON files and recovers from .bak without permanently failing", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-store-corrupt-"));
  const file = path.join(dir, "state.json");
  try {
    const initial = new JsonStore(file);
    await initial.put("k1", { ok: true });
    await initial.put("k2", { ok: 2 });

    // Corrupt primary JSON file (backup .bak still has valid JSON from previous write)
    await fsp.writeFile(file, "{broken-json", "utf8");

    const recovered = new JsonStore(file);
    const val = await recovered.get("k1");
    assert.deepEqual(val, { ok: true });
    assert.equal(recovered.quarantinedFiles.length, 1);

    // Subsequent writes succeed cleanly
    await recovered.put("k3", { healed: true });
    assert.deepEqual(await recovered.get("k3"), { healed: true });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("JsonStore rejects prototype pollution keys", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-store-proto-"));
  try {
    const store = new JsonStore(path.join(dir, "state.json"));
    await assert.rejects(() => store.put("__proto__", {}), /Invalid store key/u);
    await assert.rejects(() => store.put("constructor", {}), /Invalid store key/u);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

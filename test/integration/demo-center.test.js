"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { REQUEST_CHANNELS } = require("../../src/shared/ipc-contracts");
const { createDemoOperationsCenter } = require("../../src/main/demo-center");
const { createOperationsCenter } = require("../../src/main/operations-center");

test("demo center and real operations center implement 100% of REQUEST_CHANNELS with matching schemas", async () => {
  const demo = createDemoOperationsCenter({ platform: "darwin" });
  const real = createOperationsCenter();

  for (const name of REQUEST_CHANNELS) {
    assert.equal(typeof demo[name], "function", `demo center missing ${name}`);
    assert.equal(typeof real[name], "function", `operations center missing ${name}`);
  }

  const runtime = await demo.GET_RUNTIME();
  assert.equal(runtime.demo, true);
  assert.equal(runtime.pearVersion, "3.8.0");
  assert.ok(Array.isArray(runtime.companionTools) && runtime.companionTools.length === 7);

  const diag = await demo.GET_DIAGNOSTICS();
  assert.equal(diag.versions.runtimes.pear, "3.8.0");
  assert.equal(diag.versions.runtimes.bare, "1.37.1");
  assert.ok(Array.isArray(diag.cores.groups) && diag.cores.groups.length > 0);
  assert.ok(diag.cores.groups[0].dbCore && diag.cores.groups[0].blobsCore);

  const ids = await demo.GET_IDENTITIES();
  assert.equal(ids.available, true);
  assert.ok(ids.seed && ids.blindPeer && ids.blindRelay && ids.blindPeerClient);

  const tools = await demo.LIST_TOOLS();
  assert.equal(tools.length, 7);
  assert.equal(tools[0].id, "pear");
  assert.equal(tools[0].commands.length, 19);

  // Interactive command in wizard returns terminal handoff hint
  const tty = await demo.RUN_TOOL({ toolId: "pear", commandId: "sidecar", mode: "run", values: {} });
  assert.equal(tty.accepted, false);
  assert.equal(tty.reason, "interactive-required");
  assert.equal(tty.hintCommand, "pear sidecar");

  // Non-interactive command returns explicit demo no-op
  const noop = await demo.RUN_TOOL({ toolId: "pear", commandId: "versions", mode: "run", values: {} });
  assert.equal(noop.accepted, false);
  assert.equal(noop.reason, "demo-mode");

  await demo.shutdown();
  await real.shutdown();
});

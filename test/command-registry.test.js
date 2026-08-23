"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ECOSYSTEM_TOOLS,
  buildToolArgv,
  isCommandDestructive,
  isCommandInteractive,
} = require("../src/shared/tool-manifests");
const { getPublicCommands, buildArgv } = require("../src/shared/command-registry");

test("exports Pear 3.8 full 19-command catalog plus companion Holepunch ecosystem tools", () => {
  const toolIds = ECOSYSTEM_TOOLS.map((t) => t.id);
  assert.deepEqual(toolIds, [
    "pear",
    "bare",
    "bare-build",
    "bare-pack",
    "pear-ci",
    "pear-make",
    "pear-build",
  ]);

  const pearCmds = getPublicCommands().map((c) => c.id);
  assert.equal(pearCmds.length, 19);
  for (const required of [
    "touch",
    "stage",
    "build",
    "make",
    "provision",
    "seed",
    "blind-peer",
    "blind-relay",
    "identity",
    "multisig",
    "info",
    "dump",
    "install",
    "changelog",
    "cores",
    "data",
    "versions",
    "gc",
    "sidecar",
  ]) {
    assert.ok(pearCmds.includes(required), `missing Pear command: ${required}`);
  }
});

test("places parent-level paparam flags (--json) before subcommand positionals where Pear 3.8 requires it", () => {
  assert.deepEqual(
    buildToolArgv("pear", "identity", { positionals: { command: "seed" }, options: { json: true } }),
    ["identity", "--json", "seed"],
  );
  assert.deepEqual(
    buildToolArgv("pear", "gc", {
      positionals: { command: "cores", target: "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy" },
      options: { json: true, force: true },
    }),
    ["gc", "--json", "cores", "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy", "--force"],
  );
  assert.deepEqual(
    buildToolArgv("pear", "blind-peer", {
      positionals: { command: "start" },
      options: { json: true, "trusted-peer": "rxfe1pqkgnj8613cypudot5gpo7zdrkjpdhju6p75uwmppzboj6y" },
    }),
    ["blind-peer", "--json", "start", "--trusted-peer", "rxfe1pqkgnj8613cypudot5gpo7zdrkjpdhju6p75uwmppzboj6y"],
  );
  assert.deepEqual(
    buildToolArgv("pear", "blind-relay", {
      positionals: { command: "start" },
      options: { "no-tty": true, json: true },
    }),
    ["blind-relay", "start", "--no-tty", "--json"],
  );
});

test("builds clean argv for companion ecosystem tools (bare, bare-pack, pear-make, pear-ci)", () => {
  assert.deepEqual(buildToolArgv("bare", "version", {}), ["--version"]);
  assert.deepEqual(buildToolArgv("bare", "run", { positionals: { entry: "index.js" } }), ["index.js"]);
  assert.deepEqual(
    buildToolArgv("bare-pack", "pack", {
      positionals: { entry: "app.js" },
      options: { out: "bundle.js", host: "darwin-arm64", linked: true },
    }),
    ["app.js", "--out", "bundle.js", "--host", "darwin-arm64", "--linked"],
  );
  assert.deepEqual(
    buildToolArgv("pear-make", "make", {
      positionals: { entry: "cli.js" },
      options: { host: "linux-x64", name: "my-cli" },
    }),
    ["cli.js", "--host", "linux-x64", "--name", "my-cli"],
  );
});

test("classifies interactive TTY commands and destructive commands/flags accurately", () => {
  assert.equal(isCommandInteractive("pear", "sidecar", {}), true);
  assert.equal(isCommandInteractive("pear", "multisig", { positionals: { command: "sign" } }), true);
  assert.equal(isCommandInteractive("pear", "multisig", { positionals: { command: "keys" } }), true);
  assert.equal(isCommandInteractive("pear", "multisig", { positionals: { command: "link" } }), false);
  assert.equal(isCommandInteractive("pear", "info", {}), false);

  assert.equal(isCommandDestructive("pear", "gc", {}), true);
  assert.equal(isCommandDestructive("pear", "stage", { options: { truncate: 5 } }), true);
  assert.equal(isCommandDestructive("pear", "stage", { options: { purge: true } }), true);
  assert.equal(isCommandDestructive("pear", "stage", { options: { "dry-run": true } }), false);
  assert.equal(isCommandDestructive("pear", "dump", { options: { force: true } }), true);
});

test("rejects option smuggling, control characters, unknown fields, and oversize arguments", () => {
  assert.throws(
    () => buildArgv("info", { positionals: { link: "--evil-flag" } }),
    /must not look like an option/u,
  );
  assert.throws(
    () => buildArgv("info", { positionals: { link: "pear://abc\x00def" } }),
    /control character/u,
  );
  assert.throws(
    () => buildArgv("info", { options: { nonexistent: true } }),
    /Unknown option field/u,
  );
  assert.throws(
    () => buildArgv("seed", { positionals: { link: "pear://abc" }, options: { "until-sync": "not-array" } }),
    /must be an array/u,
  );
  // Shell-like payload stays literal single argv token without splitting
  const argv = buildArgv("info", { positionals: { link: "pear://abc; rm -rf /" } });
  assert.deepEqual(argv, ["info", "pear://abc; rm -rf /"]);
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { atLeast, compareSemver, parseSemver } = require("../../src/shared/runtime-contracts");
const {
  capabilitiesForVersion,
  clearCapabilityCache,
  inspectPearCapabilities,
  parseHelpSubcommands,
  parsePearVersionOutput,
} = require("../../src/main/toolchain/capabilities");

test("SemVer comparison properly orders prereleases below stable releases", () => {
  assert.equal(compareSemver("3.2.0-rc.1", "3.2.0"), -1);
  assert.equal(compareSemver("3.2.0", "3.2.0-rc.1"), 1);
  assert.equal(compareSemver("3.2.0-alpha.2", "3.2.0-alpha.10"), -1);
  assert.equal(compareSemver("3.8.0", "3.2.0"), 1);
  assert.equal(atLeast("3.2.0-rc.1", [3, 2, 0]), false);
  assert.equal(atLeast("3.2.0", [3, 2, 0]), true);
  assert.equal(atLeast("3.8.0", [3, 8, 0]), true);
  assert.deepEqual(parseSemver("v3.8.0"), {
    major: 3,
    minor: 8,
    patch: 0,
    prerelease: null,
    raw: "3.8.0",
  });
});

test("capabilities gate Pear 3.2 vs 3.8 vs forward-compatible 3.9+ cleanly", () => {
  const old = capabilitiesForVersion("3.1.9");
  assert.equal(old.supported, false);
  assert.equal(old.state, "unsupported");

  const v32 = capabilitiesForVersion("3.2.0");
  assert.equal(v32.supported, true);
  assert.equal(v32.state, "supported");
  assert.ok(v32.capabilities.includes("stage"));
  assert.equal(v32.capabilities.includes("blind-peer"), false);
  assert.equal(v32.capabilities.includes("make"), false);

  const v38 = capabilitiesForVersion("3.8.0");
  assert.equal(v38.supported, true);
  assert.equal(v38.state, "supported");
  assert.ok(v38.capabilities.includes("blind-peer"));
  assert.ok(v38.capabilities.includes("blind-relay"));
  assert.ok(v38.capabilities.includes("identity"));
  assert.ok(v38.capabilities.includes("make"));

  const v39 = capabilitiesForVersion("3.9.2", ["touch", "stage", "info", "future-sync"]);
  assert.equal(v39.supported, true);
  assert.equal(v39.state, "forward-compatible");
  assert.deepEqual(v39.unknownSubcommands, ["future-sync"]);
});

test("parsePearVersionOutput and parseHelpSubcommands parse real Pear 3.8 output", () => {
  const version = parsePearVersionOutput(
    "pear://0.100.smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy / v3.8.0\nKey=abc\nSemVer=3.8.0\nFork=0\nLength=100\n",
  );
  assert.equal(version.raw, "3.8.0");

  const help = [
    "Commands:",
    "  touch                    Generate a project link",
    "  blind-peer               Manage blind peers",
    "  blind-relay              Run a blind relay",
    "  make                     Build a Pear CLI app",
    "  brand-new                Future command",
  ].join("\n");
  const cmds = parseHelpSubcommands(help);
  assert.deepEqual(cmds, ["blind-peer", "blind-relay", "brand-new", "make", "touch"]);
});

test("inspectPearCapabilities rejects non-absolute executables and caches probed capabilities", async () => {
  clearCapabilityCache();
  await assert.rejects(() => inspectPearCapabilities("pear"), /absolute path/u);

  let helpCalls = 0;
  const record = await inspectPearCapabilities("/usr/local/bin/pear", {
    resolveExecutable: async (p) => ({ path: p, canonicalPath: "/opt/pear/bin/pear" }),
    inspectExecutable: async () => ({ version: "3.8.0", fork: 0, length: 100 }),
    probeHelp: async () => {
      helpCalls += 1;
      return "  touch   Create link\n  stage   Sync\n  identity  Keys\n";
    },
  });
  assert.equal(record.supported, true);
  assert.equal(record.executable, "/usr/local/bin/pear");
  assert.equal(record.canonicalExecutable, "/opt/pear/bin/pear");
  assert.equal(helpCalls, 1);

  // Cached hit should not re-run help probe
  await inspectPearCapabilities("/usr/local/bin/pear", {
    resolveExecutable: async (p) => ({ path: p, canonicalPath: "/opt/pear/bin/pear" }),
    inspectExecutable: async () => ({ version: "3.8.0", fork: 0, length: 100 }),
    probeHelp: async () => {
      helpCalls += 1;
      return "";
    },
  });
  assert.equal(helpCalls, 1);
  clearCapabilityCache();
});

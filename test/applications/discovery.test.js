"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  createApplicationsDomainService,
  discoverOsApplications,
} = require("../../src/main/services/applications-service");
const { ProposalRegistry } = require("../../src/main/services/proposal-registry");

const KEET_LINK = "pear://17pwkcszz18deaccarhrrixhzf1f5ko1b1dz6j3pxhexebutjwzy";
const INTERNAL_LINK = "pear://17jzbtd43phyfp9ngmjz7wucex7wbz1m3116df46j58873f1jweo";

test("discoverOsApplications detects Keet-style and Pear v3 macOS .app bundles while ignoring non-Pear Electron apps", async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-apps-mac-"));
  try {
    // 1. Keet-style bundle (top-level upgrade + build.json channel + Info.plist)
    const keetApp = path.join(root, "Keet-Internal.app");
    await fsp.mkdir(path.join(keetApp, "Contents", "Resources", "app"), { recursive: true });
    await fsp.writeFile(
      path.join(keetApp, "Contents", "Resources", "app", "package.json"),
      JSON.stringify({
        name: "keet",
        productName: "Keet-Internal",
        version: "4.27.1",
        upgrade: INTERNAL_LINK,
        dependencies: { "pear-runtime-updater": "^3.1.0" },
      }),
    );
    await fsp.writeFile(
      path.join(keetApp, "Contents", "Resources", "app", "build.json"),
      JSON.stringify({ channel: "internal" }),
    );
    await fsp.writeFile(
      path.join(keetApp, "Contents", "Info.plist"),
      `<plist><dict><key>CFBundleIdentifier</key><string>io.keet.internal</string><key>CFBundleDisplayName</key><string>Keet-Internal</string></dict></plist>`,
    );

    // 2. Pear v3 bundle with pear.json channel map
    const pearV3App = path.join(root, "Nebula.app");
    await fsp.mkdir(path.join(pearV3App, "Contents", "Resources", "app"), { recursive: true });
    await fsp.writeFile(
      path.join(pearV3App, "Contents", "Resources", "app", "pear.json"),
      JSON.stringify({
        name: "nebula",
        productName: "Nebula Notes",
        version: "2.0.0",
        upgrade: { production: KEET_LINK, stage: INTERNAL_LINK },
      }),
    );

    // 3. Unrelated Electron app (must NOT be listed!)
    const nonPearApp = path.join(root, "RegularCode.app");
    await fsp.mkdir(path.join(nonPearApp, "Contents", "Resources", "app"), { recursive: true });
    await fsp.writeFile(
      path.join(nonPearApp, "Contents", "Resources", "app", "package.json"),
      JSON.stringify({ name: "regular-code", version: "1.90.0", dependencies: { electron: "^35.0.0" } }),
    );
    await fsp.writeFile(
      path.join(nonPearApp, "Contents", "Info.plist"),
      `<plist><dict><key>CFBundleIdentifier</key><string>com.example.code</string><key>CFBundleURLSchemes</key><array><string>vscode</string></array><key>Other</key><string>pear</string></dict></plist>`,
    );

    const found = await discoverOsApplications("darwin", root, {}, [root]);
    assert.equal(found.length, 2);

    const keet = found.find((a) => a.name === "Keet-Internal");
    assert.ok(keet);
    assert.equal(keet.version, "4.27.1");
    assert.equal(keet.channel, "internal");
    assert.equal(keet.bundleId, "io.keet.internal");
    assert.equal(keet.link, INTERNAL_LINK);

    const nebula = found.find((a) => a.name === "Nebula Notes");
    assert.ok(nebula);
    assert.equal(nebula.version, "2.0.0");
    assert.equal(nebula.link, KEET_LINK);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test("discoverOsApplications detects Windows unpacked Pear apps under resources/app", async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-apps-win-"));
  try {
    const winApp = path.join(root, "Keet");
    await fsp.mkdir(path.join(winApp, "resources", "app"), { recursive: true });
    await fsp.writeFile(
      path.join(winApp, "resources", "app", "package.json"),
      JSON.stringify({ name: "keet", productName: "Keet", version: "4.25.1", upgrade: KEET_LINK }),
    );

    const found = await discoverOsApplications("win32", root, {}, [root]);
    assert.equal(found.length, 1);
    assert.equal(found[0].name, "Keet");
    assert.equal(found[0].link, KEET_LINK);
    assert.equal(found[0].version, "4.25.1");
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test("listApplications surfaces non-Electron Corestore pear:// apps and inspectLink defaults to a single fast pear info spawn", async () => {
  const BMUS_LINK = "pear://dpdamrbkzi66iinzr9hbmhi4hk3a6cz3nucth5h6dymfkoxb18yy";
  const DUCK_LINK = "pear://bttb1sp9h7ebie7mrmar7igt11mpptusr5i1fgihtk4tydtr11io";
  const PEAR_LINK = "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy";
  const calls = [];

  const service = createApplicationsDomainService({
    store: null,
    proposals: new ProposalRegistry(),
    operationsLog: { run: async (_meta, fn) => fn({ signal: new AbortController().signal, operationId: "op-1" }) },
    runPear: async ({ argv }) => {
      calls.push(argv);
      if (argv[0] === "cores") {
        return {
          events: [
            { cmd: "cores", tag: "core", data: { link: PEAR_LINK, drive: PEAR_LINK, blobs: false, writable: false, length: 100, byteLength: 18000, name: "pear" } },
            { cmd: "cores", tag: "core", data: { link: BMUS_LINK, drive: BMUS_LINK, blobs: false, writable: false, length: 8, byteLength: 1320, name: "bmus" } },
            { cmd: "cores", tag: "core", data: { link: DUCK_LINK, drive: DUCK_LINK, blobs: false, writable: true, length: 5, byteLength: 576, name: "duck-standalone-preview" } },
          ],
        };
      }
      if (argv[0] === "info" && argv.includes("--manifest")) {
        return {
          events: [
            { cmd: "info", tag: "manifest", data: { manifest: { name: "duck-standalone-preview", version: "0.6.0", pear: { type: "terminal" } } } },
          ],
        };
      }
      if (argv[0] === "info") {
        return {
          events: [
            { cmd: "info", tag: "info", data: { link: DUCK_LINK, name: "duck-standalone-preview", version: "0.6.0", writable: true, length: 5, byteLength: 576 } },
          ],
        };
      }
      return { events: [] };
    },
  });

  const apps = await service.listApplications();
  const bmus = apps.find((a) => a.link === BMUS_LINK);
  const duck = apps.find((a) => a.link === DUCK_LINK);
  const pearPlatform = apps.find((a) => a.link === PEAR_LINK);
  assert.ok(bmus && bmus.source === "corestore");
  assert.ok(duck && duck.source === "corestore" && duck.writable === true);
  assert.equal(pearPlatform, undefined);

  // Default inspectLink spawns ONLY 1 pear info command (no slow manifest/changelog stall)
  calls.length = 0;
  const inspected = await service.inspectLink({ link: DUCK_LINK });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ["info", DUCK_LINK, "--json"]);
  assert.equal(inspected.info.name, "duck-standalone-preview");

  // Lazy manifest call unwraps Pear 3.8 data.manifest and detects terminal appType
  const manifestRes = await service.inspectLink({ link: DUCK_LINK, onlyManifest: true });
  assert.equal(manifestRes.manifest.name, "duck-standalone-preview");
  assert.equal(manifestRes.appType, "terminal");
});

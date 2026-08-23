"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPearUpdater,
  parseUpdateFlags,
  resolveUnpackedWorkerPath,
  shouldEnableUpdates,
} = require("../../src/main/updater");

const VALID_LINK = "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy";

test("shouldEnableUpdates enforces safe OS/store/dev guardrails", () => {
  assert.equal(shouldEnableUpdates({ isPackaged: true, upgradeLink: null }).enabled, false);
  assert.equal(shouldEnableUpdates({ isPackaged: true, upgradeLink: "pear://<YOUR_KEY_HERE>" }).enabled, false);
  assert.equal(shouldEnableUpdates({ isPackaged: false, upgradeLink: VALID_LINK }).enabled, false);
  assert.equal(shouldEnableUpdates({ isPackaged: false, forceUpdates: true, upgradeLink: VALID_LINK }).enabled, true);
  assert.equal(shouldEnableUpdates({ isPackaged: true, forceUpdates: false, upgradeLink: VALID_LINK }).enabled, false);

  // macOS App Store, Linux Snap, Linux Flatpak, and non-MSIX Windows never attempt in-place swaps
  assert.equal(shouldEnableUpdates({ isPackaged: true, platform: "darwin", mas: true, upgradeLink: VALID_LINK }).enabled, false);
  assert.equal(shouldEnableUpdates({ isPackaged: true, platform: "darwin", mas: false, upgradeLink: VALID_LINK }).enabled, true);
  assert.equal(shouldEnableUpdates({ isPackaged: true, platform: "linux", env: { SNAP: "/snap/eopyrus" }, upgradeLink: VALID_LINK }).enabled, false);
  assert.equal(shouldEnableUpdates({ isPackaged: true, platform: "linux", env: { FLATPAK_ID: "tech.axeleron.Eopyrus" }, upgradeLink: VALID_LINK }).enabled, false);
  assert.equal(shouldEnableUpdates({ isPackaged: true, platform: "linux", env: { APPIMAGE: "/tmp/Eopyrus.AppImage" }, upgradeLink: VALID_LINK }).enabled, true);
  assert.equal(shouldEnableUpdates({ isPackaged: true, platform: "win32", windowsStore: false, upgradeLink: VALID_LINK }).enabled, false);
  assert.equal(shouldEnableUpdates({ isPackaged: true, platform: "win32", windowsStore: true, upgradeLink: VALID_LINK }).enabled, true);
});

test("resolveUnpackedWorkerPath rewrites app.asar paths to app.asar.unpacked for Bare sidecar", () => {
  assert.equal(
    resolveUnpackedWorkerPath("/Applications/Eopyrus.app/Contents/Resources/app.asar/src/workers/updater.js"),
    "/Applications/Eopyrus.app/Contents/Resources/app.asar.unpacked/src/workers/updater.js",
  );
  assert.equal(
    resolveUnpackedWorkerPath("C:\\Apps\\Eopyrus\\resources\\app.asar\\src\\workers\\updater.js"),
    "C:\\Apps\\Eopyrus\\resources\\app.asar.unpacked\\src\\workers\\updater.js",
  );
});

test("parseUpdateFlags parses --updates and --no-updates while ignoring unrelated flags", () => {
  assert.equal(parseUpdateFlags(["electron", ".", "--inspect=0", "--no-updates"]), false);
  assert.equal(parseUpdateFlags(["electron", ".", "--updates", "--storage", "/tmp/x"]), true);
  assert.equal(parseUpdateFlags(["electron", ".", "--unknown-os-flag"]), null);
});

test("createPearUpdater starts cleanly in disabled state when no package.json#upgrade link is set", () => {
  const updater = createPearUpdater({
    app: { isPackaged: false },
    pkg: { name: "eopyrus", productName: "Eopyrus", version: "0.1.0" },
    argv: ["electron", "."],
  });
  const state = updater.start();
  assert.equal(state.enabled, false);
  assert.equal(state.status, "disabled");
  assert.equal(state.currentVersion, "0.1.0");
  updater.shutdown();
});

test("after-pack prunePrebuildsInDir strips foreign platform prebuilds and koffi binaries", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { allowedTargetHosts, prunePrebuildsInDir } = require("../../scripts/after-pack");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eopyrus-prune-"));
  try {
    for (const host of ["darwin-arm64", "darwin-x64", "linux-x64", "win32-x64", "android-arm64"]) {
      fs.mkdirSync(path.join(tmp, "bare-sidecar", "prebuilds", host), { recursive: true });
    }
    for (const koffi of ["koffi-darwin-arm64", "koffi-win32-x64"]) {
      fs.mkdirSync(path.join(tmp, "@koromix", koffi), { recursive: true });
    }

    const removed = prunePrebuildsInDir(tmp, allowedTargetHosts("linux", 1));
    assert.equal(removed, 6);
    assert.deepEqual(fs.readdirSync(path.join(tmp, "bare-sidecar", "prebuilds")), ["linux-x64"]);
    assert.deepEqual(fs.readdirSync(path.join(tmp, "@koromix")), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

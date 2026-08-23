"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  parsePearVersionText,
  resolveExecutable,
  standardSearchRoots,
} = require("../../src/main/toolchain/locator");
const { RuntimeProfileStore } = require("../../src/main/toolchain/profiles");
const {
  buildTerminalLaunchPlan,
  posixSingleQuote,
} = require("../../src/main/toolchain/terminal-launcher");

test("standardSearchRoots includes standard Pear install paths per OS", () => {
  const macRoots = standardSearchRoots("darwin", {}, "/Users/dev");
  assert.ok(macRoots.includes("/Users/dev/.local/bin"));
  assert.ok(macRoots.includes("/Users/dev/Library/Application Support/pear/bin"));
  assert.ok(macRoots.includes("/opt/homebrew/bin"));

  const linuxRoots = standardSearchRoots("linux", {}, "/home/dev");
  assert.ok(linuxRoots.includes("/home/dev/.local/bin"));
  assert.ok(linuxRoots.includes("/home/dev/.config/pear/bin"));

  const winRoots = standardSearchRoots(
    "win32",
    { LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local", APPDATA: "C:\\Users\\dev\\AppData\\Roaming" },
    "C:\\Users\\dev",
  );
  assert.ok(winRoots.includes("C:\\Users\\dev\\AppData\\Local\\pear\\bin"));
  assert.ok(winRoots.includes("C:\\Users\\dev\\AppData\\Roaming\\pear\\bin"));
});

test("resolveExecutable preserves stable symlink path while recording canonical target", async () => {
  if (process.platform === "win32") return;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-locator-"));
  try {
    const realBin = path.join(dir, "pear-3.8.0");
    const symlinkBin = path.join(dir, "pear");
    await fsp.writeFile(realBin, "#!/bin/sh\necho hi\n", { mode: 0o755 });
    await fsp.symlink(realBin, symlinkBin);

    const resolved = await resolveExecutable(symlinkBin);
    assert.ok(resolved);
    assert.equal(resolved.path, symlinkBin);
    assert.equal(resolved.canonicalPath, await fsp.realpath(realBin));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("parsePearVersionText parses real Pear 3.8 output and rejects unrelated output", () => {
  const parsed = parsePearVersionText(
    "pear://0.100.smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy / v3.8.0\nKey=smw4\nSemVer=3.8.0\nFork=0\nLength=100",
  );
  assert.equal(parsed.version, "3.8.0");
  assert.equal(parsed.fork, 0);
  assert.equal(parsed.length, 100);
  assert.equal(parsePearVersionText("v24.22.3"), null);
});

test("RuntimeProfileStore persists pearPathOverride cleanly", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-profile-"));
  try {
    const store = new RuntimeProfileStore(path.join(dir, "profiles.json"));
    const initial = await store.getActive();
    assert.equal(initial.pearPathOverride, null);

    await store.setPearOverride("/opt/pear/bin/pear");
    const reloaded = new RuntimeProfileStore(path.join(dir, "profiles.json"));
    const active = await reloaded.getActive();
    assert.equal(active.pearPathOverride, "/opt/pear/bin/pear");

    await reloaded.setPearOverride(null);
    assert.equal((await reloaded.getActive()).pearPathOverride, null);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("buildTerminalLaunchPlan builds injection-safe plans across macOS, Windows, and Linux", () => {
  const hostileHint = "pear info 'pear://abc'; $(touch /tmp/pwned) `id`";

  const macPlan = buildTerminalLaunchPlan({
    platform: "darwin",
    cwd: "/tmp",
    pearPath: "/usr/bin/pear",
    pearVersion: "3.8.0",
    hintCommand: hostileHint,
    env: { PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" },
  });
  assert.equal(macPlan.kind, "macos-command-script");
  assert.ok(macPlan.scriptContent.includes("rm -f -- \"$0\""));
  assert.ok(macPlan.scriptContent.includes(posixSingleQuote(macPlan.banner)));
  // Banner is printed safely as a single-quoted printf argument, NEVER executed.
  assert.ok(macPlan.scriptContent.includes("printf '%s\\n' "));

  const winPlan = buildTerminalLaunchPlan({
    platform: "win32",
    cwd: "C:\\Work",
    pearPath: "C:\\pear\\bin\\pear.exe",
    pearVersion: "3.8.0",
    hintCommand: hostileHint,
    env: { PATH: "C:\\Windows\\System32", SystemRoot: "C:\\Windows" },
    findExecutable: (names) => (names.includes("wt.exe") ? "C:\\wt.exe" : "C:\\pwsh.exe"),
  });
  assert.equal(winPlan.kind, "windows-terminal");
  assert.equal(winPlan.executable, "C:\\wt.exe");
  // Static command reads banner from env var so user hint is never interpolated into shell syntax.
  assert.ok(winPlan.argv.includes("Write-Host $env:PYRUS_TERMINAL_BANNER"));
  assert.equal(winPlan.env.PYRUS_HINT_COMMAND, hostileHint);

  const linuxPlan = buildTerminalLaunchPlan({
    platform: "linux",
    cwd: "/tmp",
    pearPath: "/usr/bin/pear",
    hintCommand: hostileHint,
    env: { PATH: "/usr/bin:/bin", SHELL: "/bin/bash" },
    findExecutable: (names) => (names.includes("alacritty") ? "/usr/bin/alacritty" : null),
  });
  assert.equal(linuxPlan.kind, "linux-alacritty");
  assert.equal(linuxPlan.executable, "/usr/bin/alacritty");
  assert.equal(linuxPlan.env.PYRUS_HINT_COMMAND, hostileHint);
});

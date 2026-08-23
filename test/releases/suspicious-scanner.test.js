"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { scanSuspiciousContent } = require("../../src/main/releases/suspicious-scanner");

test("scanSuspiciousContent flags secrets, credentials, junk files, and unexpected root binaries", () => {
  const findings = scanSuspiciousContent([
    { path: ".env.production", action: "add", bytes: 120 },
    { path: "src/.DS_Store", action: "add", bytes: 512 },
    { path: "rogue.exe", action: "add", bytes: 4096 },
    { path: "config.js", action: "change", preview: "api_key = 'supersecretvalue12345'" },
  ]);
  const codes = findings.map((f) => f.code);
  assert.ok(codes.includes("secret-file"));
  assert.ok(codes.includes("local-state"));
  assert.ok(codes.includes("unexpected-binary"));
  assert.ok(codes.includes("credential-pattern"));
});

test("scanSuspiciousContent does NOT false-flag native desktop binaries inside by-arch/ outputs", () => {
  const findings = scanSuspiciousContent([
    { path: "by-arch/win32-x64/MyApp.exe", action: "add", bytes: 140 * 1024 * 1024 },
    { path: "by-arch/darwin-arm64/MyApp.app/Contents/Frameworks/libfoo.dylib", action: "add", bytes: 4_000_000 },
    { path: "by-arch/linux-x64/prebuild.node", action: "add", bytes: 800_000 },
  ]);
  assert.deepEqual(findings, []);
});

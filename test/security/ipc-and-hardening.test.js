"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { IPC } = require("../../src/shared/ipc-contracts");

const ROOT = path.resolve(__dirname, "../..");

test("secure-confirmation passes phrase and scope strictly over IPC, never on process CLI arguments", () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, "src/main/secure-confirmation.js"), "utf8");
  const preloadSrc = fs.readFileSync(path.join(ROOT, "src/confirmation/preload.js"), "utf8");

  assert.doesNotMatch(mainSrc, /additionalArguments/u);
  assert.doesNotMatch(preloadSrc, /process\.argv/u);
  assert.match(mainSrc, /event\.sender !== session\.window\.webContents/u);
  assert.match(mainSrc, /event\.senderFrame !== session\.window\.webContents\.mainFrame/u);
});

test("main Electron BrowserWindow keeps sandbox, contextIsolation, webSecurity, and exact local file sender check", () => {
  const indexSrc = fs.readFileSync(path.join(ROOT, "src/main/index.js"), "utf8");
  assert.match(indexSrc, /nodeIntegration:\s*false/u);
  assert.match(indexSrc, /contextIsolation:\s*true/u);
  assert.match(indexSrc, /sandbox:\s*true/u);
  assert.match(indexSrc, /webSecurity:\s*true/u);
  assert.match(indexSrc, /sender\.protocol === "file:"/u);
  // macOS menu retains Edit shortcuts while keeping non-macOS menuless
  assert.match(indexSrc, /role:\s*"editMenu"/u);
});

test("preload channel map stays 100% synchronized with src/shared/ipc-contracts.js", () => {
  const preloadSrc = fs.readFileSync(path.join(ROOT, "src/preload/index.js"), "utf8");
  for (const [key, channel] of Object.entries(IPC)) {
    assert.ok(
      preloadSrc.includes(`${key}: "${channel}"`),
      `src/preload/index.js is missing or mismatched for ${key}: "${channel}"`,
    );
  }
});

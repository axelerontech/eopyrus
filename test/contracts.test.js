"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { IPC } = require("../src/shared/contracts");

test("sandboxed preload channel constants match the main-process contract", () => {
  const preload = fs.readFileSync(
    path.resolve(__dirname, "../src/preload/index.js"),
    "utf8",
  );

  for (const channel of Object.values(IPC)) {
    assert.match(preload, new RegExp(`\\b${channel.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\b`));
  }
});

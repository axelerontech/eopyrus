"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");

test("renderer source and built dist HTML enforce strict local-only CSP with zero inline scripts", () => {
  const srcHtml = fs.readFileSync(path.join(ROOT, "src/renderer/index.html"), "utf8");
  assert.match(srcHtml, /default-src 'none'/u);
  assert.match(srcHtml, /script-src 'self'/u);
  assert.match(srcHtml, /style-src 'self'/u);
  assert.match(srcHtml, /connect-src 'none'/u);
  assert.doesNotMatch(srcHtml, /unsafe-inline|unsafe-eval/u);

  const distHtmlPath = path.join(ROOT, "dist/renderer/index.html");
  if (fs.existsSync(distHtmlPath)) {
    const distHtml = fs.readFileSync(distHtmlPath, "utf8");
    assert.match(distHtml, /default-src 'none'/u);
    assert.match(distHtml, /src="\.\/assets\//u);
    assert.match(distHtml, /href="\.\/assets\//u);
    assert.doesNotMatch(distHtml, /<script(?![^>]*\bsrc=)/u);
  }
});

test("Prebuilt Preact workspaces exist for all 6 primary destinations", () => {
  const views = [
    "HomeView.jsx",
    "ProjectsView.jsx",
    "NetworkView.jsx",
    "ApplicationsView.jsx",
    "ToolsWizardView.jsx",
    "DiagnosticsView.jsx",
  ];
  for (const file of views) {
    assert.ok(fs.existsSync(path.join(ROOT, "src/renderer/views", file)), `Missing view ${file}`);
  }
});

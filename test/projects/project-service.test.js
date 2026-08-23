"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { discoverProject } = require("../../src/main/projects/project-service");

test("discoverProject supports deep trees (depth > 4), intra-project symlinks, channel upgrades, and by-arch artifacts", async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-proj-"));
  try {
    await fsp.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        name: "my-pear-app",
        version: "1.2.0",
        dependencies: { "pear-electron": "^1.0.0", hyperdrive: "^13.0.0" },
        scripts: { build: "pear build" },
        pear: {
          upgrade: {
            production: "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy",
            stage: "pear://dpdamrbkzi66iinzr9hbmhi4hk3a6cz3nucth5h6dymfkoxb18yy",
          },
        },
      }),
    );
    await fsp.writeFile(path.join(root, "CHANGELOG.md"), "# Changelog\n\n## 1.2.0\n- Added channels\n");
    const deepDir = path.join(root, "a", "b", "c", "d", "e", "f");
    await fsp.mkdir(deepDir, { recursive: true });
    await fsp.writeFile(path.join(deepDir, "deep.js"), "module.exports = 42;\n");

    const archDir = path.join(root, "deployment", "by-arch", "darwin-arm64");
    await fsp.mkdir(archDir, { recursive: true });
    await fsp.writeFile(path.join(archDir, "app.bin"), Buffer.alloc(1024));

    if (process.platform !== "win32") {
      await fsp.symlink("package.json", path.join(root, "pkg-link.json"));
    }

    const project = await discoverProject(root);
    assert.equal(project.name, "my-pear-app");
    assert.equal(project.packageVersion, "1.2.0");
    assert.equal(project.detected.templateShape, "pear-electron");
    assert.ok(project.detected.ecosystemPackages.includes("hyperdrive"));
    assert.equal(project.detected.scanTruncated, false);
    assert.equal(project.upgradeLink, "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy");
    assert.equal(project.upgradeChannels.stage, "pear://dpdamrbkzi66iinzr9hbmhi4hk3a6cz3nucth5h6dymfkoxb18yy");
    assert.equal(project.changelogStatus.hasCurrentVersion, true);
    assert.equal(project.buildArtifacts.length, 1);
    assert.equal(project.buildArtifacts[0].platform, "darwin");
    assert.equal(project.buildArtifacts[0].architecture, "arm64");
    assert.equal(project.buildArtifacts[0].bytes, 1024);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test("discoverProject blocks symlinks that escape the project root", async () => {
  if (process.platform === "win32") return;
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-proj-escape-"));
  const outside = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-outside-"));
  try {
    await fsp.writeFile(path.join(root, "package.json"), JSON.stringify({ name: "escape-test", version: "1.0.0" }));
    await fsp.writeFile(path.join(outside, "secret.txt"), "top-secret");
    await fsp.symlink(path.join(outside, "secret.txt"), path.join(root, "escape-link"));

    await assert.rejects(() => discoverProject(root), /outside the project root/u);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
    await fsp.rm(outside, { recursive: true, force: true });
  }
});

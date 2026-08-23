"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const sdk = require("../../src/sdk");

const LINK_A = "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy";
const VERLINK_A = `pear://0.10.${LINK_A.slice(7)}`;

test("Pyrus SDK loads in plain Node with zero Electron dependencies", () => {
  assert.equal(typeof sdk.createPearClient, "function");
  assert.equal(typeof sdk.discoverProject, "function");
  assert.equal(typeof sdk.buildToolArgv, "function");
  assert.equal(typeof sdk.normalizers.applySeedEvent, "function");

  const loadedElectron = Object.keys(require.cache).filter((file) =>
    /[\\/]node_modules[\\/]electron[\\/]/u.test(file),
  );
  assert.deepEqual(loadedElectron, []);
});

test("SDK detects hello-pear-bare projects, placeholder upgrades, external sibling deployment staging, symmetric NAT, and multisig hints", async () => {
  const workspace = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-sdk-bare-"));
  const projectDir = path.join(workspace, "hello-pear-bare");
  const siblingDeploy = path.join(workspace, "hello-pear-bare-deployment-v0.1.0");
  const dataDir = path.join(workspace, "sdk-data");

  try {
    await fsp.mkdir(path.join(projectDir, "workers"), { recursive: true });
    await fsp.mkdir(siblingDeploy, { recursive: true });
    await fsp.writeFile(
      path.join(projectDir, "package.json"),
      JSON.stringify({
        name: "hello-pear-bare",
        version: "0.1.0",
        bin: "bin.mjs",
        upgrade: "pear://<YOUR_KEY_HERE>",
        dependencies: { "pear-runtime": "^1.4.0", corestore: "^7.16.1" },
        devDependencies: { "bare-build": "^1.7.0", "bare-runtime": "^1.38.0" },
      }),
    );
    await fsp.writeFile(path.join(projectDir, "workers", "main.js"), "// bare worker\n");
    await fsp.writeFile(path.join(siblingDeploy, "package.json"), JSON.stringify({ name: "hello-pear-bare", version: "0.1.0" }));

    const client = sdk.createPearClient({
      dataDir,
      runPearImpl: async ({ argv }) => {
        if (argv[0] === "stage") {
          return {
            exitCode: 0,
            events: [
              { cmd: "stage", tag: "add", data: { path: "package.json", bytes: 42 }, known: true },
              { cmd: "stage", tag: "final", data: { success: true, link: LINK_A, verlink: VERLINK_A }, known: true },
            ],
            stdout: "",
            stderr: "",
          };
        }
        if (argv[0] === "multisig" && argv[1] === "request") {
          const err = new Error("Source core has insufficient peers");
          err.code = "SOURCE_CORE_INSUFFICIENT_PEERS";
          throw err;
        }
        return { exitCode: 0, events: [], stdout: "", stderr: "" };
      },
    });

    try {
      const { project } = await client.projects.add(projectDir);
      assert.equal(project.detected.templateShape, "pear-bare");
      assert.equal(project.detected.binEntry, "bin.mjs");
      assert.equal(project.detected.hasBareWorker, true);
      assert.equal(project.detected.hasPearRuntime, true);
      assert.equal(project.upgradePlaceholder, true);
      assert.equal(project.upgradeLocation, "package-root");

      // Staging from sibling deployment folder outside project root succeeds (official Pear pattern)
      const stagePrep = await client.releases.prepareStage({
        projectId: project.id,
        targetLink: LINK_A,
        directory: siblingDeploy,
      });
      assert.equal(stagePrep.stageDir, await fsp.realpath(siblingDeploy));

      // Staging from unrelated parent root like os.tmpdir() is still blocked
      await assert.rejects(
        () => client.releases.prepareStage({ projectId: project.id, targetLink: LINK_A, directory: os.tmpdir() }),
        /sibling deployment folder/u,
      );

      // Multisig insufficient peers error includes clear actionable recovery guidance
      await assert.rejects(
        () => client.multisig.createRequest({ projectId: project.id, sourceVerlink: VERLINK_A }),
        /at least 2 OTHER peers/u,
      );

      // Nested Pear 3.8 seed stats normalize natType + upload.totalBytes and flag symmetric NAT
      const seedState = sdk.normalizers.applySeedEvent(
        { link: LINK_A, peers: [], syncedPeers: [], activity: [] },
        {
          cmd: "seed",
          tag: "stats",
          data: { firewalled: true, natType: "Random", upload: { speed: 0, totalBytes: 0 } },
        },
        1000,
      );
      assert.equal(seedState.firewalled, true);
      assert.equal(seedState.nat, "Random");
      assert.equal(seedState.symmetricNat, true);
      assert.equal(seedState.uploadedBytes, 0);
    } finally {
      await client.shutdown();
    }
  } finally {
    await fsp.rm(workspace, { recursive: true, force: true });
  }
});

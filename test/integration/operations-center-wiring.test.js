"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createOperationsCenter } = require("../../src/main/operations-center");
const { computePortableFingerprint } = require("../../src/main/services/multisig-service");

const LINK_A = "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy";
const LINK_B = "pear://dpdamrbkzi66iinzr9hbmhi4hk3a6cz3nucth5h6dymfkoxb18yy";
const VERLINK_A = `pear://0.12.${LINK_A.slice(7)}`;
const BLOBS_KEY = "4yjgc44sx5sm6dt6k1wxtcfrjhfoz9cjr4iyye7gu1795ga4o9bo";
const PUBKEY_1 = "rxfe1pqkgnj8613cypudot5gpo7zdrkjpdhju6p75uwmppzboj6y";
const PUBKEY_2 = "p7yfw4em48mj9s3wew8o1ymf79zqdnkxtgstht7sikb5msezo6wy";

test("end-to-end operations center: projects, stage without /tmp copy, read-only LIST_SEEDS, unified REJECT_PROPOSAL, portable multisig, and single-confirm reset", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-int-"));
  const dataDir = path.join(tmpDir, "data");
  const projectDir = path.join(tmpDir, "my-app");
  await fsp.mkdir(path.join(projectDir, "a/b/c/d/e"), { recursive: true });
  await fsp.writeFile(
    path.join(projectDir, "package.json"),
    `${JSON.stringify({ name: "my-app", version: "1.0.0", pear: { upgrade: LINK_A } }, null, 2)}\n`,
  );
  await fsp.writeFile(
    path.join(projectDir, "pear.json"),
    `${JSON.stringify({ multisig: { quorum: 2, publicKeys: [PUBKEY_1, PUBKEY_2], namespace: "org/app" } }, null, 2)}\n`,
  );
  await fsp.writeFile(path.join(projectDir, "a/b/c/d/e/mod.js"), "module.exports = 1;\n");

  const calls = [];
  let confirmCount = 0;

  const center = createOperationsCenter({
    dataDir,
    secureConfirm: async () => {
      confirmCount += 1;
      return true;
    },
    runPearImpl: async ({ argv }) => {
      calls.push(argv);
      if (argv[0] === "touch") {
        return { exitCode: 0, events: [{ cmd: "touch", tag: "link", data: { link: LINK_A }, known: true }], stdout: "", stderr: "" };
      }
      if (argv[0] === "stage") {
        const isDry = argv.includes("--dry-run");
        return {
          exitCode: 0,
          events: [
            { cmd: "stage", tag: "add", data: { path: "package.json", bytes: 120 }, known: true },
            { cmd: "stage", tag: "final", data: { success: true, dryRun: isDry, link: LINK_A, verlink: VERLINK_A }, known: true },
          ],
          stdout: "",
          stderr: "",
        };
      }
      if (argv[0] === "multisig" && argv[1] === "request") {
        return {
          exitCode: 0,
          events: [{ cmd: "multisig", tag: "request", data: { request: "reqPayload1234567890abcdef", link: LINK_B }, known: true }],
          stdout: "",
          stderr: "",
        };
      }
      if (argv[0] === "multisig" && argv[1] === "verify") {
        return {
          exitCode: 0,
          events: [{ cmd: "multisig", tag: "verified", data: { verified: true, signers: [PUBKEY_1, PUBKEY_2] }, known: true }],
          stdout: "",
          stderr: "",
        };
      }
      if (argv[0] === "info") {
        return {
          exitCode: 0,
          events: [
            { cmd: "info", tag: "keys", data: { project: LINK_A, content: `pear://${BLOBS_KEY}` }, known: true },
            { cmd: "info", tag: "info", data: { link: LINK_A, name: "my-app", blobs: { key: BLOBS_KEY, byteLength: 5000 } }, known: true },
          ],
          stdout: "",
          stderr: "",
        };
      }
      if (argv[0] === "cores") {
        return {
          exitCode: 0,
          events: [
            { cmd: "cores", tag: "core", data: { link: LINK_A, drive: LINK_A, blobs: false, writable: false, length: 12, byteLength: 200, name: "my-app" }, known: true },
            { cmd: "cores", tag: "core", data: { link: `pear://${BLOBS_KEY}`, drive: LINK_A, blobs: true, writable: false, length: 40, byteLength: 5000, name: "my-app" }, known: true },
          ],
          stdout: "",
          stderr: "",
        };
      }
      if (argv[0] === "gc") {
        return { exitCode: 0, events: [{ cmd: "gc", tag: "final", data: { success: true }, known: true }], stdout: "", stderr: "" };
      }
      return { exitCode: 0, events: [], stdout: "", stderr: "" };
    },
    startServiceImpl: ({ onEvent }) => {
      if (onEvent) onEvent({ cmd: "seed", tag: "announced", data: { name: "my-app" }, known: true });
      return { pid: 99999, isRunning: () => true, stop: async () => true };
    },
  });

  try {
    // 1. Add project (depth > 4 works cleanly!)
    const added = await center.ADD_PROJECT({ directory: projectDir });
    assert.equal(added.canceled, false);
    const projectId = added.project.id;

    // 2. Create release line via pear touch, then stage prepare -> confirm (fixes old missing await bug!)
    const line = await center.CREATE_RELEASE_LINE({ projectId, label: "dev", kind: "development", createLink: true });
    assert.equal(line.stableLink, LINK_A);

    const stagePrep = await center.PREPARE_STAGE({ projectId, releaseLineId: line.id });
    assert.equal(stagePrep.summary.additions, 1);

    // 3. LIST_SEEDS must be strictly read-only and NOT invalidate our pending stage proposal!
    const seedsBefore = await center.LIST_SEEDS();
    assert.deepEqual(seedsBefore, []);
    const stageConfirmed = await center.CONFIRM_PROPOSAL({ token: stagePrep.token });
    assert.equal(stageConfirmed.verlink, VERLINK_A);
    assert.equal(stageConfirmed.diffMatchedDryRun, true);

    // 4. Drift check: modifying a file after PREPARE_STAGE blocks live confirm!
    const driftPrep = await center.PREPARE_STAGE({ projectId, releaseLineId: line.id });
    await fsp.writeFile(path.join(projectDir, "a/b/c/d/e/mod.js"), "module.exports = 2;\n");
    await assert.rejects(() => center.CONFIRM_PROPOSAL({ token: driftPrep.token }), /changed after dry-run review/u);

    // 5. REJECT_PROPOSAL works cleanly across different proposal types without throwing
    const editPrep = await center.PREPARE_PROJECT_EDIT({ projectId, kind: "package-version", input: { version: "1.0.1" } });
    assert.deepEqual(await center.REJECT_PROPOSAL({ token: editPrep.token }), { rejected: true });
    assert.deepEqual(await center.REJECT_PROPOSAL({ token: "unknown-token" }), { rejected: false });

    // 6. Portable multisig fingerprint excludes local configPath, and verify waits until quorum!
    const req = await center.CREATE_MULTISIG_REQUEST({
      projectId,
      sourceVerlink: VERLINK_A,
      configPath: "/Users/alice/local/pear.json",
    });
    const expectedFp = computePortableFingerprint({
      sourceVerlink: VERLINK_A,
      targetLink: LINK_B,
      requestPayload: "reqPayload1234567890abcdef",
      publicKeys: [PUBKEY_1, PUBKEY_2],
      quorum: 2,
      namespace: "org/app",
    });
    assert.equal(req.fingerprint, expectedFp);

    const verifyCountBefore = calls.filter((c) => c[0] === "multisig" && c[1] === "verify").length;
    const afterSig1 = await center.IMPORT_MULTISIG_RESPONSE({ requestId: req.id, response: "sigOne1111111111111111" });
    assert.equal(afterSig1.quorumMet, false);
    assert.equal(calls.filter((c) => c[0] === "multisig" && c[1] === "verify").length, verifyCountBefore);

    const afterSig2 = await center.IMPORT_MULTISIG_RESPONSE({ requestId: req.id, response: "sigTwo2222222222222222" });
    assert.equal(afterSig2.quorumMet, true);
    assert.equal(afterSig2.request.verified, true);
    assert.equal(calls.filter((c) => c[0] === "multisig" && c[1] === "verify").length, verifyCountBefore + 1);

    // Reject option-like leading-dash multisig payloads/responses
    await assert.rejects(
      () => center.IMPORT_MULTISIG_RESPONSE({ requestId: req.id, response: "--config=/tmp/evil-pear.json" }),
      /valid non-empty signing response/u,
    );
    await assert.rejects(
      () => center.IMPORT_MULTISIG_REQUEST({ document: { sourceVerlink: VERLINK_A, requestPayload: "--config=/tmp/evil.json" } }),
      /valid requestPayload/u,
    );

    // Reject staging outside project root or sibling deployment folder
    await assert.rejects(
      () => center.PREPARE_STAGE({ projectId, releaseLineId: line.id, directory: ".." }),
      /sibling deployment folder/u,
    );

    // Reject multisig commit if responses change after prepareCommit
    const commitPrep = await center.PREPARE_MULTISIG_COMMIT({ requestId: req.id });
    await center.IMPORT_MULTISIG_RESPONSE({ requestId: req.id, response: "sigThree333333333333333" });
    await assert.rejects(() => center.CONFIRM_PROPOSAL({ token: commitPrep.token }), /responses changed after verification/u);

    // Deleting multisig requests works cleanly
    assert.deepEqual(await center.DELETE_MULTISIG_REQUEST({ id: req.id }), { deleted: true, id: req.id });
    assert.equal((await center.LIST_MULTISIG_REQUESTS({ projectId })).length, 0);

    // 7. Reset local data resolves db + blobs cores and invokes secureConfirm ONCE
    const resetPrep = await center.PREPARE_APPLICATION_RESET({ link: LINK_A, name: "my-app" });
    assert.equal(resetPrep.matchedCores.length, 2);
    assert.equal(resetPrep.totalBytes, 5200);
    const resetDone = await center.CONFIRM_APPLICATION_RESET({ token: resetPrep.token });
    assert.equal(resetDone.reset, true);
    assert.equal(confirmCount, 1);
    const gcCall = calls.find((c) => c[0] === "gc");
    assert.deepEqual(gcCall, ["gc", "--json", "cores", LINK_A]);
  } finally {
    await center.shutdown();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

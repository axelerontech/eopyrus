"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ProposalRegistry } = require("../../src/main/services/proposal-registry");
const { discoverProject } = require("../../src/main/projects/project-service");
const { ReviewedEditService } = require("../../src/main/projects/reviewed-edits");

test("ReviewedEditService supports multi-field package.json diffs and detects concurrent file modifications", async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-edit-"));
  try {
    await fsp.writeFile(
      path.join(root, "package.json"),
      `${JSON.stringify({ name: "edit-app", version: "1.0.0" }, null, 2)}\n`,
    );
    const project = await discoverProject(root);
    const proposals = new ProposalRegistry();
    const service = new ReviewedEditService({
      projectService: { get: async () => project, refresh: async () => discoverProject(root) },
      proposalTokens: proposals,
    });

    const proposal = await service.propose(project.id, "project-config", {
      version: "1.1.0",
      upgradeLink: "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy",
      stageIgnore: [".env", "coverage"],
    });
    assert.ok(proposal.diff.unified.includes('+   "version": "1.1.0"') || proposal.diff.unified.includes('"1.1.0"'));

    const applied = await service.confirm(proposal.token);
    assert.equal(applied.path, "package.json");
    const updated = JSON.parse(await fsp.readFile(path.join(root, "package.json"), "utf8"));
    assert.equal(updated.version, "1.1.0");
    assert.equal(updated.upgrade, "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy");
    assert.deepEqual(updated.pear.stage.ignore, [".env", "coverage"]);

    // Stale target file modification between propose and confirm is rejected
    const stale = await service.propose(project.id, "package-version", { version: "1.2.0" });
    await fsp.writeFile(
      path.join(root, "package.json"),
      `${JSON.stringify({ name: "edit-app", version: "9.9.9" }, null, 2)}\n`,
    );
    await assert.rejects(() => service.confirm(stale.token), /changed after review/u);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

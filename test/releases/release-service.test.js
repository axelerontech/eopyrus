"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("../../src/main/storage/json-store");
const { ReleaseService, nextActionWarnings } = require("../../src/main/releases/release-service");

const VALID_LINK = "pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy";
const VALID_VERLINK = `pear://0.12.${VALID_LINK.slice(7)}`;

test("ReleaseService manages release lines CRUD and validates Pear links", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pyrus-rel-"));
  try {
    const store = new JsonStore(path.join(dir, "releases.json"));
    const service = new ReleaseService({ store });

    const created = await service.createReleaseLine("proj-1", {
      label: "production",
      kind: "production",
      trustMode: "multisig",
      stableLink: VALID_LINK,
    });
    assert.equal(created.label, "production");
    assert.equal(created.stableLink, VALID_LINK);

    // Duplicate label rejected
    await assert.rejects(
      () => service.createReleaseLine("proj-1", { label: "PRODUCTION", kind: "rc" }),
      /already exists/u,
    );

    // Invalid link rejected
    await assert.rejects(
      () => service.updateReleaseLine(created.id, { latestVersionedLink: "https://example.com" }),
      /valid Pear link/u,
    );

    const updated = await service.updateReleaseLine(created.id, {
      latestVersionedLink: VALID_VERLINK,
    });
    assert.equal(updated.latestVersionedLink, VALID_VERLINK);

    assert.equal((await service.listReleaseLines("proj-1")).length, 1);
    await service.removeReleaseLine(created.id);
    assert.equal((await service.listReleaseLines("proj-1")).length, 0);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("nextActionWarnings reports missing changelog entry and stale build artifacts", () => {
  const warnings = nextActionWarnings(
    { packageVersion: "2.0.0", sourceFingerprint: "fp-new", buildArtifacts: [] },
    [],
    { changelogStatus: { hasCurrentVersion: false } },
  );
  const codes = warnings.map((w) => w.code);
  assert.ok(codes.includes("changelog-missing-version"));
  assert.ok(codes.includes("build-missing"));
});

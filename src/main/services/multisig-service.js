"use strict";

const fsp = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { isPearLink, isVersionedPearLink } = require("../pear/link");
const {
  normalizeMultisigCommit,
  normalizeMultisigLink,
  normalizeMultisigRequest,
  normalizeMultisigVerify,
} = require("../pear/normalizers");
const { buildToolArgv } = require("../../shared/tool-manifests");

const REQUEST_TOKEN_PATTERN = /^[A-Za-z0-9+/_=][A-Za-z0-9+/_=-]{15,16383}$/u;

function hashResponses(responses = []) {
  return createHash("sha256").update(JSON.stringify([...responses])).digest("hex");
}

/**
 * Portable request fingerprint: hashes ONLY cross-machine consensus fields.
 * Intentionally excludes local filesystem paths (such as `configPath`) so a
 * request created on maintainer A's laptop matches identically on cosigner B's.
 */
function computePortableFingerprint({
  sourceVerlink,
  targetLink,
  requestPayload,
  publicKeys = [],
  quorum = null,
  namespace = null,
}) {
  const canonical = JSON.stringify({
    namespace: namespace || null,
    publicKeys: [...publicKeys].sort(),
    quorum: Number.isSafeInteger(quorum) ? quorum : null,
    requestPayload,
    sourceVerlink,
    targetLink: targetLink || null,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function formatSignCommand(requestPayload) {
  return `pear multisig sign ${requestPayload}`;
}

function enrichMultisigError(error) {
  const code = String((error && error.code) || "");
  const message = String((error && error.message) || error || "");
  if (/SOURCE_CORE_INSUFFICIENT_PEERS|insufficient peers/iu.test(`${code} ${message}`)) {
    const enhanced = new Error(
      `${message} — Pear multisig requires at least 2 OTHER peers seeding the source link (a single machine's sidecar counts as 1 peer). Seed the link from another machine or mirror it via a remote Blind Peer before retrying.`,
    );
    enhanced.code = "SOURCE_CORE_INSUFFICIENT_PEERS";
    return enhanced;
  }
  if (/INCOMPATIBLE_SOURCE_AND_TARGET/iu.test(`${code} ${message}`)) {
    const enhanced = new Error(
      `${message} — Recovery: run "pear touch" for a fresh target link, then "pear provision <source-verlink> <new-link> <production-multisig-link>" and re-commit using the new provisioned link.`,
    );
    enhanced.code = "INCOMPATIBLE_SOURCE_AND_TARGET";
    return enhanced;
  }
  return error;
}

function createMultisigDomainService({
  store,
  projectService,
  releaseService,
  proposals,
  clipboard,
  dialog,
  getParentWindow,
  operationsLog,
  runPear,
  emitEvent = () => {},
  now = Date.now,
}) {
  async function listRequests({ projectId = null } = {}) {
    const all = store ? await store.list("msig:") : [];
    return all
      .filter((item) => item && (!projectId || item.projectId === projectId))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  async function getRequest(id) {
    const req = store ? await store.get(`msig:${id}`) : null;
    if (!req) throw new Error("Multisig request not found");
    return req;
  }

  async function deriveLink({ projectId, configPath = null, vanity = null }) {
    const project = await projectService.get(projectId);
    const options = { json: true };
    if (configPath) options.config = configPath;
    if (vanity) options.vanity = vanity;

    const argv = ["multisig", "link"];
    if (configPath) argv.push("--config", configPath);
    if (vanity) argv.push("--vanity", vanity);
    argv.push("--json");

    const result = await operationsLog.run(
      {
        kind: "multisig:link",
        label: `Derive multisig link (${project.name})`,
        operationClass: "query",
        target: project.id,
      },
      ({ signal }) => runPear({ argv, cwd: project.canonicalPath, signal, timeoutMs: 30_000 }),
    );

    const parsed = normalizeMultisigLink(result.events);
    return {
      projectId: project.id,
      link: parsed.link,
      key: parsed.key,
      quorum: parsed.quorum ?? (project.multisig && project.multisig.quorum) ?? null,
      namespace: parsed.namespace ?? (project.multisig && project.multisig.namespace) ?? null,
    };
  }

  async function createRequest({
    projectId,
    sourceVerlink,
    releaseLineId = null,
    targetLink = null,
    configPath = null,
    force = false,
  }) {
    const project = await projectService.get(projectId);
    if (!isVersionedPearLink(sourceVerlink)) {
      throw new TypeError("sourceVerlink must be a versioned Pear link (pear://<fork>.<len>.<key>)");
    }

    const argv = ["multisig", "request", sourceVerlink, "--json"];
    if (configPath) argv.push("--config", configPath);
    if (force) argv.push("--force");

    const result = await operationsLog
      .run(
        {
          kind: "multisig:request",
          label: `Create multisig request (${project.name})`,
          operationClass: "mutation",
          target: sourceVerlink,
        },
        ({ signal }) => runPear({ argv, cwd: project.canonicalPath, signal, timeoutMs: 60_000 }),
      )
      .catch((error) => {
        throw enrichMultisigError(error);
      });

    const parsed = normalizeMultisigRequest(result.events);
    if (!parsed.request) {
      throw new Error("pear multisig request did not emit a signing request payload");
    }

    const resolvedTarget = parsed.link || targetLink || null;
    const multisigMeta = project.multisig || { publicKeys: [], quorum: null, namespace: null };
    const fingerprint = computePortableFingerprint({
      sourceVerlink,
      targetLink: resolvedTarget,
      requestPayload: parsed.request,
      publicKeys: multisigMeta.publicKeys,
      quorum: multisigMeta.quorum,
      namespace: multisigMeta.namespace,
    });

    const id = randomUUID();
    const record = {
      id,
      projectId: project.id,
      projectName: project.name,
      releaseLineId: releaseLineId || null,
      sourceVerlink,
      targetLink: resolvedTarget,
      requestPayload: parsed.request,
      signCommand: formatSignCommand(parsed.request),
      quorum: multisigMeta.quorum || null,
      publicKeys: multisigMeta.publicKeys || [],
      namespace: multisigMeta.namespace || null,
      localConfigPath: configPath || null,
      fingerprint,
      responses: [],
      verified: false,
      verifiedSigners: [],
      committed: false,
      committedAt: null,
      createdAt: now(),
      updatedAt: now(),
    };

    if (store) await store.put(`msig:${id}`, record);
    emitEvent({ type: "multisig-changed", projectId: project.id, requestId: id });
    return record;
  }

  async function importRequest({ projectId = null, releaseLineId = null, document }) {
    let parsedDoc = document;
    if (typeof document === "string") {
      try {
        parsedDoc = JSON.parse(document);
      } catch {
        throw new TypeError("Multisig request document must be valid JSON");
      }
    }
    if (!parsedDoc || typeof parsedDoc !== "object" || Array.isArray(parsedDoc)) {
      throw new TypeError("Invalid multisig request document");
    }
    if (!isVersionedPearLink(parsedDoc.sourceVerlink)) {
      throw new TypeError("Document is missing a valid versioned sourceVerlink");
    }
    if (
      typeof parsedDoc.requestPayload !== "string"
      || !REQUEST_TOKEN_PATTERN.test(parsedDoc.requestPayload.trim())
    ) {
      throw new TypeError("Document is missing a valid requestPayload");
    }
    if (parsedDoc.targetLink && !isPearLink(parsedDoc.targetLink)) {
      throw new TypeError("Document targetLink is not a valid Pear link");
    }

    const requestPayload = parsedDoc.requestPayload.trim();
    const expectedFingerprint = computePortableFingerprint({
      sourceVerlink: parsedDoc.sourceVerlink,
      targetLink: parsedDoc.targetLink || null,
      requestPayload,
      publicKeys: Array.isArray(parsedDoc.publicKeys) ? parsedDoc.publicKeys : [],
      quorum: Number.isSafeInteger(parsedDoc.quorum) ? parsedDoc.quorum : null,
      namespace: typeof parsedDoc.namespace === "string" ? parsedDoc.namespace : null,
    });
    if (parsedDoc.fingerprint && parsedDoc.fingerprint !== expectedFingerprint) {
      throw new Error("Multisig request fingerprint does not match the request contents");
    }

    const id = randomUUID();
    const record = {
      id,
      projectId: projectId || parsedDoc.projectId || null,
      projectName: typeof parsedDoc.projectName === "string" ? parsedDoc.projectName : null,
      releaseLineId: releaseLineId || null,
      sourceVerlink: parsedDoc.sourceVerlink,
      targetLink: parsedDoc.targetLink || null,
      requestPayload,
      signCommand: formatSignCommand(requestPayload),
      quorum: Number.isSafeInteger(parsedDoc.quorum) ? parsedDoc.quorum : null,
      publicKeys: Array.isArray(parsedDoc.publicKeys) ? [...parsedDoc.publicKeys] : [],
      namespace: typeof parsedDoc.namespace === "string" ? parsedDoc.namespace : null,
      localConfigPath: null,
      fingerprint: expectedFingerprint,
      responses: Array.isArray(parsedDoc.responses)
        ? parsedDoc.responses.filter((r) => typeof r === "string" && REQUEST_TOKEN_PATTERN.test(r.trim()))
        : [],
      verified: false,
      verifiedSigners: [],
      committed: false,
      committedAt: null,
      createdAt: now(),
      updatedAt: now(),
    };

    if (store) await store.put(`msig:${id}`, record);
    emitEvent({ type: "multisig-changed", projectId: record.projectId, requestId: id });
    return record;
  }

  async function deleteRequest({ id }) {
    const existing = await getRequest(id);
    if (store) await store.remove(`msig:${id}`);
    proposals.invalidateWhere((payload) => payload && payload.requestId === id);
    emitEvent({ type: "multisig-changed", projectId: existing.projectId, requestId: id });
    return { deleted: true, id };
  }

  function portableDocumentFor(record) {
    return {
      schema: "pyrus-multisig-request/v1",
      sourceVerlink: record.sourceVerlink,
      targetLink: record.targetLink,
      requestPayload: record.requestPayload,
      quorum: record.quorum,
      publicKeys: record.publicKeys,
      namespace: record.namespace,
      fingerprint: record.fingerprint,
      responses: record.responses,
    };
  }

  async function copyRequest({ id }) {
    const record = await getRequest(id);
    const json = JSON.stringify(portableDocumentFor(record), null, 2);
    if (clipboard && typeof clipboard.writeText === "function") {
      clipboard.writeText(json);
    }
    return { copied: true, id, document: json };
  }

  async function exportRequest({ id }) {
    const record = await getRequest(id);
    const json = `${JSON.stringify(portableDocumentFor(record), null, 2)}\n`;
    if (!dialog) throw new Error("Save dialog is unavailable");
    const picked = await dialog.showSaveDialog(getParentWindow ? getParentWindow() : undefined, {
      title: "Export Multisig Signing Request",
      defaultPath: `multisig-request-${record.fingerprint.slice(0, 10)}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    await fsp.writeFile(picked.filePath, json, { encoding: "utf8", mode: 0o600 });
    return { canceled: false, path: picked.filePath };
  }

  async function copySignCommand({ id }) {
    const record = await getRequest(id);
    const command = formatSignCommand(record.requestPayload);
    if (clipboard && typeof clipboard.writeText === "function") {
      clipboard.writeText(command);
    }
    return { copied: true, id, command };
  }

  async function runVerify(record) {
    const project = record.projectId ? await projectService.get(record.projectId).catch(() => null) : null;
    const argv = ["multisig", "verify", record.sourceVerlink, record.requestPayload, ...record.responses, "--json"];
    if (record.localConfigPath) argv.push("--config", record.localConfigPath);

    const raw = await operationsLog
      .run(
        {
          kind: "multisig:verify",
          label: "Verify multisig quorum signatures",
          operationClass: "query",
          target: record.id,
        },
        ({ signal }) =>
          runPear({
            argv,
            cwd: project ? project.canonicalPath : undefined,
            signal,
            timeoutMs: 60_000,
          }),
      )
      .catch((error) => {
        throw enrichMultisigError(error);
      });

    return normalizeMultisigVerify(raw.events);
  }

  async function importResponse({ requestId, response }) {
    const record = await getRequest(requestId);
    if (record.committed) throw new Error("Multisig request has already been committed");
    if (typeof response !== "string" || !REQUEST_TOKEN_PATTERN.test(response.trim())) {
      throw new TypeError("Response must be a valid non-empty signing response string");
    }

    const cleanResponse = response.trim();
    if (record.responses.includes(cleanResponse)) {
      throw new Error("That signing response has already been imported");
    }

    const responses = [...record.responses, cleanResponse];
    let verified = false;
    let verifiedSigners = record.verifiedSigners || [];
    let verifyNote = null;

    // Only invoke `pear multisig verify` once quorum is met (verify runs a commit dry-run).
    const quorumMet = !record.quorum || responses.length >= record.quorum;
    if (quorumMet) {
      const check = await runVerify({ ...record, responses });
      verified = check.verified;
      verifiedSigners = check.signers;
      if (!verified) {
        verifyNote = "Quorum responses collected, but verification did not confirm readiness.";
      }
    } else {
      verifyNote = `Collected ${responses.length} of ${record.quorum} required signatures. Verification runs once quorum is reached.`;
    }

    const updated = {
      ...record,
      responses,
      verified,
      verifiedSigners,
      updatedAt: now(),
    };
    if (store) await store.put(`msig:${record.id}`, updated);
    emitEvent({ type: "multisig-changed", projectId: record.projectId, requestId: record.id });
    return { request: updated, quorumMet, verifyNote };
  }

  async function prepareCommit({ requestId }) {
    const record = await getRequest(requestId);
    if (record.committed) throw new Error("Multisig request has already been committed");
    if (record.responses.length === 0) {
      throw new Error("Import cosigner responses before committing");
    }
    if (record.quorum && record.responses.length < record.quorum) {
      throw new Error(`Quorum requires ${record.quorum} signatures (currently ${record.responses.length})`);
    }

    const verification = await runVerify(record);
    if (!verification.verified) {
      throw new Error("Multisig signatures failed verification dry-run");
    }

    const token = proposals.issue(
      {
        type: "multisig-commit",
        requestId: record.id,
        projectId: record.projectId,
        releaseLineId: record.releaseLineId,
        fingerprint: record.fingerprint,
        responsesHash: hashResponses(record.responses),
      },
      { kind: "multisig-commit" },
    );

    return {
      token,
      kind: "multisig-commit",
      request: record,
      verification,
    };
  }

  async function confirmCommit(binding) {
    const record = await getRequest(binding.requestId);
    if (record.fingerprint !== binding.fingerprint) {
      throw new Error("Multisig request changed after verification");
    }
    if (hashResponses(record.responses) !== binding.responsesHash) {
      throw new Error("Multisig responses changed after verification; re-verify before committing");
    }
    const project = record.projectId ? await projectService.get(record.projectId).catch(() => null) : null;
    const argv = ["multisig", "commit", record.sourceVerlink, record.requestPayload, ...record.responses, "--json"];
    if (record.localConfigPath) argv.push("--config", record.localConfigPath);

    const raw = await operationsLog
      .run(
        {
          kind: "multisig:commit",
          label: `Commit multisig release`,
          operationClass: "mutation",
          target: record.targetLink || record.sourceVerlink,
        },
        ({ signal }) =>
          runPear({
            argv,
            cwd: project ? project.canonicalPath : undefined,
            signal,
            timeoutMs: 2 * 60 * 1000,
          }),
      )
      .catch((error) => {
        throw enrichMultisigError(error);
      });

    const parsed = normalizeMultisigCommit(raw.events);
    const timestamp = now();
    const updated = {
      ...record,
      verified: true,
      committed: true,
      committedAt: timestamp,
      committedVerlink: parsed.verlink || null,
      updatedAt: timestamp,
    };
    if (store) await store.put(`msig:${record.id}`, updated);

    if (record.releaseLineId && releaseService) {
      await releaseService
        .updateReleaseLine(record.releaseLineId, {
          ...(parsed.verlink ? { latestVersionedLink: parsed.verlink } : {}),
          lastCommit: {
            state: "succeeded",
            observedAt: timestamp,
            evidence: {
              requestId: record.id,
              sourceVerlink: record.sourceVerlink,
              verlink: parsed.verlink,
            },
          },
        })
        .catch(() => {});
    }

    emitEvent({ type: "multisig-changed", projectId: record.projectId, requestId: record.id });
    if (record.projectId) emitEvent({ type: "releases-changed", projectId: record.projectId });
    return {
      kind: "multisig-commit",
      request: updated,
      commit: parsed,
    };
  }

  return {
    listRequests,
    deriveLink,
    createRequest,
    importRequest,
    deleteRequest,
    copyRequest,
    exportRequest,
    copySignCommand,
    importResponse,
    prepareCommit,
    confirmCommit,
  };
}

module.exports = {
  computePortableFingerprint,
  createMultisigDomainService,
  formatSignCommand,
};

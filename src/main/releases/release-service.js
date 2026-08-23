"use strict";

const { createHash } = require("node:crypto");
const { RELEASE_LINE_KINDS, TRUST_MODES } = require("../../shared/domain-contracts");
const { isPearLink } = require("../pear/link");

const PLATFORMS = Object.freeze(["darwin", "linux", "win32", "android", "ios", "unknown"]);
const ARCHITECTURES = Object.freeze(["x64", "arm64", "arm", "ia32", "universal", "unknown"]);
const STATUS_STATES = Object.freeze(["unknown", "pending", "succeeded", "failed", "interrupted"]);

function idFor(...parts) {
  return createHash("sha256").update(parts.join("\0")).digest("hex");
}

function bounded(value, label, maximum = 4096) {
  if (typeof value !== "string" || value.length === 0 || value.length > maximum || value.includes("\0")) {
    throw new TypeError(`${label} is invalid`);
  }
  return value;
}

function pearLink(value, label, optional = true) {
  if (optional && (value == null || value === "")) return null;
  bounded(value, label);
  if (!isPearLink(value)) throw new TypeError(`${label} must be a valid Pear link`);
  return value;
}

function semver(value) {
  bounded(value, "version", 128);
  if (
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(value)
  ) {
    throw new TypeError("version must be valid SemVer");
  }
  return value;
}

function timestamp(value) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("timestamp is invalid");
  return value;
}

function statusRecord(value) {
  if (value == null) {
    return Object.freeze({ state: "unknown", observedAt: null, operationId: null, evidence: null });
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || !STATUS_STATES.includes(value.state)) {
    throw new TypeError("status is invalid");
  }
  let evidence = null;
  if (value.evidence != null) {
    if (typeof value.evidence === "string") {
      evidence = bounded(value.evidence, "status evidence", 4096);
    } else {
      const serialized = JSON.stringify(value.evidence);
      if (serialized.length > 4096) throw new TypeError("status evidence is too large");
      evidence = Object.freeze(JSON.parse(serialized));
    }
  }
  return Object.freeze({
    state: value.state,
    observedAt: timestamp(value.observedAt),
    operationId: value.operationId == null ? null : bounded(value.operationId, "operationId", 128),
    evidence,
  });
}

function artifactMatrix(artifacts = []) {
  if (!Array.isArray(artifacts) || artifacts.length > 128) {
    throw new TypeError("artifacts must be a bounded array");
  }
  const result = {};
  for (const item of artifacts) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new TypeError("artifact is invalid");
    }
    const platform = PLATFORMS.includes(item.platform) ? item.platform : "unknown";
    const architecture = ARCHITECTURES.includes(item.architecture) ? item.architecture : "unknown";
    const key = `${platform}-${architecture}`;
    if (result[key]) throw new Error(`duplicate artifact target ${key}`);
    result[key] = Object.freeze({
      platform,
      architecture,
      path: item.path == null ? null : bounded(item.path, "artifact path"),
      bytes: item.bytes == null ? null : item.bytes,
      contentHash: item.contentHash == null ? null : bounded(item.contentHash, "artifact hash", 256),
      builtAt: timestamp(item.builtAt),
      sourceFingerprint:
        item.sourceFingerprint == null ? null : bounded(item.sourceFingerprint, "artifact source fingerprint", 256),
    });
    if (result[key].bytes !== null && (!Number.isSafeInteger(result[key].bytes) || result[key].bytes < 0)) {
      throw new TypeError("artifact bytes is invalid");
    }
  }
  return Object.freeze(result);
}

class ReleaseService {
  constructor({ store, now = Date.now } = {}) {
    for (const method of ["list", "get", "put", "remove"]) {
      if (!store || typeof store[method] !== "function") {
        throw new TypeError(`store.${method} is required`);
      }
    }
    this.store = store;
    this.now = now;
  }

  lineKey(id) {
    return `line:${id}`;
  }

  releaseKey(id) {
    return `release:${id}`;
  }

  async listReleaseLines(projectId) {
    const all = await this.store.list("line:");
    return all
      .filter((line) => !projectId || line.projectId === projectId)
      .sort((a, b) => a.label.localeCompare(b.label, "en"));
  }

  async getReleaseLine(id) {
    const line = await this.store.get(this.lineKey(id));
    if (!line) throw new Error("release line not found");
    return line;
  }

  async createReleaseLine(projectId, input) {
    bounded(projectId, "projectId", 128);
    const label = bounded(input.label, "label", 128).trim();
    if (!label) throw new TypeError("label is invalid");
    if (!RELEASE_LINE_KINDS.includes(input.kind)) throw new TypeError("release line kind is invalid");
    const trustMode = input.trustMode == null ? "unknown" : input.trustMode;
    if (!TRUST_MODES.includes(trustMode)) throw new TypeError("trust mode is invalid");

    const lines = await this.listReleaseLines(projectId);
    if (lines.some((line) => line.label.toLocaleLowerCase("en") === label.toLocaleLowerCase("en"))) {
      throw new Error("release line label already exists");
    }

    const id = idFor(projectId, label.toLocaleLowerCase("en"));
    const now = this.now();
    const line = Object.freeze({
      id,
      projectId,
      label,
      kind: input.kind,
      stableLink: pearLink(input.stableLink, "stableLink"),
      latestVersionedLink: pearLink(input.latestVersionedLink, "latestVersionedLink"),
      upgradeTarget: pearLink(input.upgradeTarget, "upgradeTarget"),
      trustMode,
      availability: statusRecord(input.availability),
      lastStage: statusRecord(input.lastStage),
      lastProvision: statusRecord(input.lastProvision),
      lastCommit: statusRecord(input.lastCommit),
      createdAt: now,
      updatedAt: now,
    });
    await this.store.put(this.lineKey(id), line);
    return line;
  }

  async updateReleaseLine(id, patch) {
    const line = await this.getReleaseLine(id);
    const allowed = new Set([
      "label",
      "kind",
      "stableLink",
      "latestVersionedLink",
      "upgradeTarget",
      "trustMode",
      "availability",
      "lastStage",
      "lastProvision",
      "lastCommit",
    ]);
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some((key) => !allowed.has(key))) {
      throw new TypeError("release line patch is invalid");
    }
    const candidate = { ...line, ...patch };
    candidate.label = bounded(candidate.label, "label", 128).trim();
    if (!candidate.label) throw new TypeError("label is invalid");
    if (!RELEASE_LINE_KINDS.includes(candidate.kind)) throw new TypeError("release line kind is invalid");
    if (!TRUST_MODES.includes(candidate.trustMode)) throw new TypeError("trust mode is invalid");

    const peers = await this.listReleaseLines(line.projectId);
    if (peers.some((peer) => peer.id !== id && peer.label.toLocaleLowerCase("en") === candidate.label.toLocaleLowerCase("en"))) {
      throw new Error("release line label already exists");
    }

    candidate.stableLink = pearLink(candidate.stableLink, "stableLink");
    candidate.latestVersionedLink = pearLink(candidate.latestVersionedLink, "latestVersionedLink");
    candidate.upgradeTarget = pearLink(candidate.upgradeTarget, "upgradeTarget");
    candidate.availability = statusRecord(candidate.availability);
    candidate.lastStage = statusRecord(candidate.lastStage);
    candidate.lastProvision = statusRecord(candidate.lastProvision);
    candidate.lastCommit = statusRecord(candidate.lastCommit);
    candidate.updatedAt = this.now();

    const updated = Object.freeze(candidate);
    await this.store.put(this.lineKey(id), updated);
    return updated;
  }

  async removeReleaseLine(id) {
    await this.getReleaseLine(id);
    await this.store.remove(this.lineKey(id));
  }

  async putRelease(projectId, input) {
    bounded(projectId, "projectId", 128);
    semver(input.version);
    bounded(input.sourceFingerprint, "sourceFingerprint", 256);
    const id = idFor(projectId, input.releaseLineId || "unassigned", input.version, input.sourceFingerprint);
    const existing = await this.store.get(this.releaseKey(id));
    const release = Object.freeze({
      id,
      projectId,
      version: input.version,
      sourceFingerprint: input.sourceFingerprint,
      releaseLineId: input.releaseLineId == null ? null : bounded(input.releaseLineId, "releaseLineId", 128),
      artifactsByPlatform: artifactMatrix(
        input.artifacts || Object.values((existing && existing.artifactsByPlatform) || {}),
      ),
      changelogStatus: input.changelogStatus || (existing && existing.changelogStatus) || null,
      stageStatus: statusRecord(input.stageStatus || (existing && existing.stageStatus)),
      provisionStatus: statusRecord(input.provisionStatus || (existing && existing.provisionStatus)),
      productionStatus: statusRecord(input.productionStatus || (existing && existing.productionStatus)),
      availabilityStatus: statusRecord(input.availabilityStatus || (existing && existing.availabilityStatus)),
      stableLink: pearLink(input.stableLink == null && existing ? existing.stableLink : input.stableLink, "stableLink"),
      versionedLink: pearLink(
        input.versionedLink == null && existing ? existing.versionedLink : input.versionedLink,
        "versionedLink",
      ),
      publishedChangelogRange: input.publishedChangelogRange || (existing && existing.publishedChangelogRange) || null,
      createdAt: existing ? existing.createdAt : this.now(),
      updatedAt: this.now(),
    });
    await this.store.put(this.releaseKey(id), release);
    return release;
  }

  async getRelease(id) {
    const release = await this.store.get(this.releaseKey(id));
    if (!release) throw new Error("release not found");
    return release;
  }

  async listReleases(projectId) {
    const all = await this.store.list("release:");
    return all
      .filter((item) => !projectId || item.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }
}

function nextActionWarnings(project, releases, options = {}) {
  const latest = releases && releases[0];
  const warnings = [];
  if (!project.packageVersion) {
    warnings.push({ code: "missing-version", message: "Package version is missing." });
  }
  if (latest && project.packageVersion === latest.version && project.sourceFingerprint !== latest.sourceFingerprint) {
    warnings.push({ code: "version-unchanged", message: "Source changed without a package version bump." });
  }
  if (!options.changelogStatus || !(options.changelogStatus.currentVersionPresent || options.changelogStatus.hasCurrentVersion)) {
    warnings.push({ code: "changelog-missing-version", message: "CHANGELOG.md has no entry for the current version." });
  }
  const artifacts = latest ? Object.values(latest.artifactsByPlatform || {}) : [];
  if (!artifacts.length && (!project.buildArtifacts || project.buildArtifacts.length === 0)) {
    warnings.push({ code: "build-missing", message: "No build artifacts recorded yet." });
  } else if (artifacts.length && artifacts.some((artifact) => artifact.sourceFingerprint && artifact.sourceFingerprint !== project.sourceFingerprint)) {
    warnings.push({ code: "build-stale", message: "Build artifacts predate the latest source changes." });
  }
  if (latest && latest.stageStatus.state === "succeeded" && latest.availabilityStatus.state !== "succeeded") {
    warnings.push({ code: "not-available", message: "Stage succeeded, but active seeding/availability has not been verified." });
  }
  if (latest && latest.productionStatus.state === "succeeded" && latest.availabilityStatus.state !== "succeeded") {
    warnings.push({ code: "production-replication-unknown", message: "Production committed, but active seeding is not confirmed." });
  }
  return Object.freeze(warnings);
}

module.exports = {
  ARCHITECTURES,
  PLATFORMS,
  ReleaseService,
  STATUS_STATES,
  artifactMatrix,
  nextActionWarnings,
  statusRecord,
};

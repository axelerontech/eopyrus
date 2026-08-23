"use strict";

const fsDefault = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { OPERATION_LIMITS } = require("../../shared/operation-contracts");
const { isPearLink } = require("../pear/link");
const { readBoundedFile, sha256 } = require("./project-service");

const EDIT_KINDS = Object.freeze([
  "package-version",
  "upgrade-link",
  "project-config",
  "pear-public-release",
  "ci-workflow",
]);
const MAX_EDIT_BYTES = 1024 * 1024;

function parseObject(text, label) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${label} contains invalid JSON`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must contain an object`);
  }
  return value;
}

function formatting(text) {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const match = text.match(/^[\r\n]*([ \t]+)"/mu);
  return { indent: match ? match[1] : "  ", newline, trailing: text.endsWith(newline) };
}

function stringifyLike(value, original) {
  const format = formatting(original);
  let output = JSON.stringify(value, null, format.indent).replaceAll("\n", format.newline);
  if (format.trailing) output += format.newline;
  return output;
}

function buildLineDiff(before, after, filename) {
  const beforeLines = before ? before.replaceAll("\r\n", "\n").split("\n") : [];
  const afterLines = after ? after.replaceAll("\r\n", "\n").split("\n") : [];
  const maxLines = Math.max(beforeLines.length, afterLines.length);
  const lines = [`--- a/${filename}`, `+++ b/${filename}`];
  for (let i = 0; i < maxLines; i += 1) {
    const left = beforeLines[i];
    const right = afterLines[i];
    if (left === right) {
      if (left !== undefined) lines.push(`  ${left}`);
    } else {
      if (left !== undefined) lines.push(`- ${left}`);
      if (right !== undefined) lines.push(`+ ${right}`);
    }
  }
  return lines.join("\n");
}

function exactDiff(before, after, filename) {
  return Object.freeze({
    filename,
    before,
    after,
    unified: buildLineDiff(before, after, filename),
    beforeHash: sha256(before),
    afterHash: sha256(after),
  });
}

function validateSemver(value) {
  if (
    typeof value !== "string"
    || value.length > 128
    || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(value)
  ) {
    throw new TypeError("version must be valid SemVer");
  }
}

function validatePearLink(value) {
  if (!isPearLink(value)) {
    throw new TypeError("upgrade link must be a valid pear:// link");
  }
}

function validateUpgradeChannels(channels) {
  if (!channels || typeof channels !== "object" || Array.isArray(channels)) {
    throw new TypeError("upgradeChannels must be an object mapping channel names to pear:// links");
  }
  const entries = Object.entries(channels);
  if (entries.length === 0 || entries.length > 16) {
    throw new TypeError("upgradeChannels must contain between 1 and 16 channels");
  }
  const clean = {};
  for (const [channel, link] of entries) {
    if (!/^[a-zA-Z0-9._-]{1,32}$/u.test(channel)) {
      throw new TypeError(`Invalid upgrade channel name: ${channel}`);
    }
    validatePearLink(link);
    clean[channel] = link;
  }
  return clean;
}

function validateStagePaths(list, label) {
  if (!Array.isArray(list) || list.length > 128) {
    throw new TypeError(`${label} must be an array of paths`);
  }
  return list.map((item) => {
    if (typeof item !== "string" || !item.trim() || item.length > 512 || /[\0\r\n]/u.test(item)) {
      throw new TypeError(`${label} contains an invalid path`);
    }
    return item.trim();
  });
}

function validatePublicRelease(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("public release configuration is invalid");
  }
  const keys = value.publicKeys;
  if (
    !Array.isArray(keys)
    || keys.length === 0
    || keys.length > 64
    || keys.some((key) => typeof key !== "string" || !/^[0-9A-Za-z_-]{16,256}$/u.test(key))
  ) {
    throw new TypeError("public release keys are invalid");
  }
  if (!Number.isSafeInteger(value.quorum) || value.quorum < 1 || value.quorum > keys.length) {
    throw new TypeError("public release quorum is invalid");
  }
  if (
    value.namespace != null
    && (typeof value.namespace !== "string" || value.namespace.length > 256 || /[\0\r\n]/u.test(value.namespace))
  ) {
    throw new TypeError("public release namespace is invalid");
  }
  const allowed = new Set(["publicKeys", "quorum", "namespace"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new TypeError("public release configuration contains secret or unknown fields");
  }
  return {
    publicKeys: [...keys],
    quorum: value.quorum,
    ...(value.namespace ? { namespace: value.namespace } : {}),
  };
}

function workflowText(options = {}) {
  const node = options.nodeVersion == null ? "22" : options.nodeVersion;
  const pearCi = options.pearCiVersion == null ? "0.1.1" : options.pearCiVersion;
  if (typeof node !== "string" || !/^\d{1,2}(?:\.\d{1,2})?$/u.test(node)) {
    throw new TypeError("nodeVersion is invalid");
  }
  if (typeof pearCi !== "string" || !/^v?\d+\.\d+\.\d+$/u.test(pearCi)) {
    throw new TypeError("pearCiVersion is invalid");
  }
  return [
    "name: Pear CI",
    "on:",
    "  push:",
    "    branches: [main]",
    "permissions:",
    "  contents: read",
    "jobs:",
    "  stage:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2",
    "      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0",
    "        with:",
    `          node-version: ${node}`,
    `      - run: npx pear-ci@${pearCi}`,
    "",
  ].join("\n");
}

async function safeLstat(fs, filename) {
  try {
    return await fs.lstat(filename);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function relativeTarget(kind, input = {}) {
  if (kind === "ci-workflow") return path.join(".github", "workflows", "pear-ci.yml");
  if (kind === "pear-public-release") return "pear.json";
  if (kind === "project-config" && input.targetFile === "pear.json") return "pear.json";
  return "package.json";
}

async function buildEdit(fs, root, kind, input = {}) {
  const relative = relativeTarget(kind, input);
  const target = path.join(root, relative);
  const before = await readBoundedFile(fs, target, MAX_EDIT_BYTES, true);
  let original = before;

  if (before === null && kind !== "ci-workflow" && kind !== "pear-public-release" && relative !== "pear.json") {
    throw new Error(`${relative} does not exist`);
  }

  let after;
  let semantic;

  if (kind === "ci-workflow") {
    if (before !== null) throw new Error("the Pear CI workflow already exists");
    original = "";
    after = workflowText(input);
    semantic = { kind, created: true };
  } else {
    const source = before === null ? "{}\n" : before;
    const document = parseObject(source, relative);
    original = before === null ? "" : before;

    if (kind === "package-version") {
      validateSemver(input.version);
      semantic = { kind, from: document.version == null ? null : document.version, to: input.version };
      document.version = input.version;
    } else if (kind === "upgrade-link") {
      // Official Pear v3 templates (hello-pear-electron, hello-pear-bare, Keet) use top-level
      // package.json#upgrade; preserve package.json#pear.upgrade if the project already uses it.
      const useNestedPear =
        document.upgrade === undefined
        && document.pear
        && typeof document.pear === "object"
        && !Array.isArray(document.pear)
        && document.pear.upgrade !== undefined;
      const nextVal = input.upgradeChannels
        ? validateUpgradeChannels(input.upgradeChannels)
        : (validatePearLink(input.upgradeLink), input.upgradeLink);
      if (useNestedPear) {
        const pear = { ...document.pear };
        semantic = { kind, from: pear.upgrade ?? null, to: nextVal };
        pear.upgrade = nextVal;
        document.pear = pear;
      } else {
        semantic = { kind, from: document.upgrade ?? null, to: nextVal };
        document.upgrade = nextVal;
      }
    } else if (kind === "pear-public-release") {
      const config = validatePublicRelease(input.configuration);
      semantic = { kind, from: document.multisig || null, to: config };
      document.multisig = config;
    } else if (kind === "project-config") {
      // Multi-field reviewed update to package.json (or pear.json) in a single diff.
      const changes = [];
      if (relative === "package.json") {
        if (input.version !== undefined && input.version !== "") {
          validateSemver(input.version);
          if (document.version !== input.version) {
            changes.push({ field: "version", from: document.version ?? null, to: input.version });
            document.version = input.version;
          }
        }
        const pear = document.pear && typeof document.pear === "object" && !Array.isArray(document.pear)
          ? { ...document.pear }
          : {};
        const useNestedPear = document.upgrade === undefined && pear.upgrade !== undefined;
        let pearTouched = false;
        if (input.upgradeChannels) {
          const clean = validateUpgradeChannels(input.upgradeChannels);
          if (useNestedPear) {
            changes.push({ field: "pear.upgrade", from: pear.upgrade ?? null, to: clean });
            pear.upgrade = clean;
            pearTouched = true;
          } else {
            changes.push({ field: "upgrade", from: document.upgrade ?? null, to: clean });
            document.upgrade = clean;
          }
        } else if (input.upgradeLink !== undefined && input.upgradeLink !== "") {
          validatePearLink(input.upgradeLink);
          if (useNestedPear) {
            if (pear.upgrade !== input.upgradeLink) {
              changes.push({ field: "pear.upgrade", from: pear.upgrade ?? null, to: input.upgradeLink });
              pear.upgrade = input.upgradeLink;
              pearTouched = true;
            }
          } else if (document.upgrade !== input.upgradeLink) {
            changes.push({ field: "upgrade", from: document.upgrade ?? null, to: input.upgradeLink });
            document.upgrade = input.upgradeLink;
          }
        }
        if (input.stageIgnore !== undefined) {
          const ignore = validateStagePaths(input.stageIgnore, "pear.stage.ignore");
          const stage = pear.stage && typeof pear.stage === "object" && !Array.isArray(pear.stage)
            ? { ...pear.stage }
            : {};
          changes.push({ field: "pear.stage.ignore", from: stage.ignore ?? [], to: ignore });
          stage.ignore = ignore;
          pear.stage = stage;
          pearTouched = true;
        }
        if (pearTouched) document.pear = pear;
      } else {
        if (input.upgradeChannels) {
          const clean = validateUpgradeChannels(input.upgradeChannels);
          changes.push({ field: "upgrade", from: document.upgrade ?? null, to: clean });
          document.upgrade = clean;
        } else if (input.upgradeLink !== undefined && input.upgradeLink !== "") {
          validatePearLink(input.upgradeLink);
          changes.push({ field: "upgrade", from: document.upgrade ?? null, to: input.upgradeLink });
          document.upgrade = input.upgradeLink;
        }
        if (input.multisig) {
          const config = validatePublicRelease(input.multisig);
          changes.push({ field: "multisig", from: document.multisig ?? null, to: config });
          document.multisig = config;
        }
      }
      if (changes.length === 0) {
        throw new Error("No configuration changes were provided");
      }
      semantic = { kind, changes };
    }

    after = stringifyLike(document, source);
  }

  if (Buffer.byteLength(after) > MAX_EDIT_BYTES) {
    throw new Error("proposed file exceeds the size limit");
  }
  return {
    relative,
    target,
    before: original,
    after,
    semantic,
    diff: exactDiff(original, after, relative),
  };
}

async function ensureSafeParent(fs, root, target) {
  const relative = path.relative(root, path.dirname(target));
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("edit target escapes project");
  }
  let cursor = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    const stat = await safeLstat(fs, cursor);
    if (!stat) await fs.mkdir(cursor);
    else if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error("edit parent is not a safe directory");
    }
    const canonical = await fs.realpath(cursor);
    if (canonical !== cursor && path.normalize(canonical) !== path.normalize(cursor)) {
      throw new Error("edit parent changed or contains a symlink");
    }
  }
}

async function atomicReplace(fs, root, target, content, expectedHash, expectedMissing) {
  await ensureSafeParent(fs, root, target);
  const currentStat = await safeLstat(fs, target);
  if (currentStat && (!currentStat.isFile() || currentStat.isSymbolicLink())) {
    throw new Error("edit target was replaced by a symlink or non-file");
  }
  if (expectedMissing && currentStat) throw new Error("edit target appeared after review");
  if (!expectedMissing && !currentStat) throw new Error("edit target disappeared after review");
  if (currentStat) {
    const current = await readBoundedFile(fs, target, MAX_EDIT_BYTES, false);
    if (sha256(current) !== expectedHash) throw new Error("edit source changed after review");
  }

  const temporary = path.join(
    path.dirname(target),
    `.${path.basename(target)}.pyrus-${randomBytes(12).toString("hex")}.tmp`,
  );
  let handle;
  try {
    handle = await fs.open(temporary, "wx", currentStat ? currentStat.mode & 0o777 : 0o600);
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = null;

    const finalCheck = await safeLstat(fs, target);
    if (
      expectedMissing
        ? Boolean(finalCheck)
        : !finalCheck || finalCheck.isSymbolicLink() || !finalCheck.isFile()
    ) {
      throw new Error("edit target changed during confirmation");
    }
    if (finalCheck && !expectedMissing) {
      const current = await readBoundedFile(fs, target, MAX_EDIT_BYTES, false);
      if (sha256(current) !== expectedHash) throw new Error("edit source changed during confirmation");
    }
    await fs.rename(temporary, target);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
}

class ReviewedEditService {
  constructor({ projectService, proposalTokens, fs = fsDefault, now = Date.now } = {}) {
    if (!projectService || typeof projectService.get !== "function") {
      throw new TypeError("projectService.get is required");
    }
    if (
      !proposalTokens
      || typeof proposalTokens.issue !== "function"
      || typeof proposalTokens.consume !== "function"
    ) {
      throw new TypeError("proposalTokens issue/consume are required");
    }
    this.projectService = projectService;
    this.tokens = proposalTokens;
    this.fs = fs;
    this.now = now;
  }

  async propose(projectId, kind, input = {}) {
    if (!EDIT_KINDS.includes(kind)) throw new TypeError("unsupported edit kind");
    const project = await this.projectService.get(projectId);
    const canonicalPath = await this.fs.realpath(project.canonicalPath);
    if (canonicalPath !== project.canonicalPath) throw new Error("canonical project path changed");
    const edit = await buildEdit(this.fs, canonicalPath, kind, input);
    const createdAt = this.now();
    const binding = {
      type: "project-edit",
      projectId,
      canonicalPath,
      kind,
      relativePath: edit.relative,
      originalHash: sha256(edit.before),
      proposedHash: sha256(edit.after),
      proposedContent: edit.after,
      semantic: edit.semantic,
      createdAt,
      expiresAt: createdAt + OPERATION_LIMITS.MAX_PROPOSAL_AGE_MS,
    };
    const token = await this.tokens.issue(binding, { singleUse: true, expiresAt: binding.expiresAt });
    return Object.freeze({
      token,
      kind,
      path: edit.relative,
      diff: edit.diff,
      semantic: edit.semantic,
      expiresAt: binding.expiresAt,
    });
  }

  async confirm(token) {
    const binding = await this.tokens.consume(token, "project-edit");
    if (!binding || binding.type !== "project-edit") {
      throw new Error("invalid edit proposal token");
    }
    if (this.now() > binding.expiresAt) throw new Error("edit proposal expired");
    const project = await this.projectService.get(binding.projectId);
    const canonicalPath = await this.fs.realpath(project.canonicalPath);
    if (canonicalPath !== binding.canonicalPath) throw new Error("project path changed after review");
    const target = path.join(canonicalPath, binding.relativePath);
    await atomicReplace(
      this.fs,
      canonicalPath,
      target,
      binding.proposedContent,
      binding.originalHash,
      binding.originalHash === sha256(""),
    );
    if (typeof this.projectService.refresh === "function") {
      await this.projectService.refresh(binding.projectId);
    }
    return Object.freeze({
      projectId: binding.projectId,
      kind: binding.kind,
      path: binding.relativePath,
      contentHash: binding.proposedHash,
    });
  }
}

module.exports = {
  EDIT_KINDS,
  MAX_EDIT_BYTES,
  ReviewedEditService,
  atomicReplace,
  buildLineDiff,
  exactDiff,
  workflowText,
};

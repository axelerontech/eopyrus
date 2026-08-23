"use strict";

const fsp = require("node:fs/promises");
const path = require("node:path");
const { ReleaseService, nextActionWarnings } = require("../releases/release-service");
const { scanSuspiciousContent } = require("../releases/suspicious-scanner");
const { changelogStatus } = require("../releases/changelog");
const { computeDirectoryFingerprint, readBoundedFile } = require("../projects/project-service");
const { isPearLink, isVersionedPearLink } = require("../pear/link");
const { normalizeStageOrProvision, normalizeTouch } = require("../pear/normalizers");
const { buildToolArgv } = require("../../shared/tool-manifests");

function semanticDiffSignature(diff = []) {
  return diff.map((entry) => `${entry.action}:${entry.path}`).sort().join("\n");
}

function createReleasesDomainService({
  store,
  projectService,
  proposals,
  operationsLog,
  runPear,
  emitEvent = () => {},
  now = Date.now,
}) {
  const releaseService = new ReleaseService({ store, now });

  async function listReleaseLines({ projectId } = {}) {
    const lines = await releaseService.listReleaseLines(projectId);
    const releases = await releaseService.listReleases(projectId);
    let warnings = [];
    if (projectId) {
      try {
        const project = await projectService.get(projectId);
        warnings = nextActionWarnings(project, releases, {
          changelogStatus: project.changelogStatus,
        });
      } catch {
        warnings = [];
      }
    }
    return { lines, releases, warnings };
  }

  async function createReleaseLine({
    projectId,
    label,
    kind = "development",
    trustMode = "writable",
    stableLink = null,
    upgradeTarget = null,
    createLink = false,
    vanity = null,
  }) {
    const project = await projectService.get(projectId);
    let resolvedStableLink = stableLink || null;

    if (!resolvedStableLink && createLink) {
      const options = { json: true };
      if (vanity) options.vanity = vanity;
      const argv = buildToolArgv("pear", "touch", { options });
      const touched = await operationsLog.run(
        {
          kind: "releases:touch",
          label: `Touch new link for ${label}`,
          operationClass: "mutation",
          target: project.id,
        },
        ({ signal }) => runPear({ argv, cwd: project.canonicalPath, signal }),
      );
      const parsed = normalizeTouch(touched.events);
      if (!parsed.link) throw new Error("pear touch did not return a Pear link");
      resolvedStableLink = parsed.link;
    }

    const line = await releaseService.createReleaseLine(projectId, {
      label,
      kind,
      trustMode,
      stableLink: resolvedStableLink,
      upgradeTarget,
    });
    emitEvent({ type: "releases-changed", projectId });
    return line;
  }

  async function updateReleaseLine({ id, patch }) {
    const line = await releaseService.updateReleaseLine(id, patch);
    emitEvent({ type: "releases-changed", projectId: line.projectId });
    return line;
  }

  async function removeReleaseLine({ id }) {
    const line = await releaseService.getReleaseLine(id);
    await releaseService.removeReleaseLine(id);
    proposals.invalidateWhere((payload) => payload && payload.releaseLineId === id);
    emitEvent({ type: "releases-changed", projectId: line.projectId });
    return { removed: true, id };
  }

  async function prepareStage({
    projectId,
    releaseLineId = null,
    targetLink = null,
    directory = null,
    ignore = null,
    only = null,
    purge = false,
    skipPackageJson = false,
  }) {
    const project = await projectService.refresh(projectId);
    const line = releaseLineId ? await releaseService.getReleaseLine(releaseLineId) : null;
    const link = targetLink || (line && line.stableLink);
    if (!link || !isPearLink(link)) {
      throw new Error("A valid target Pear link is required before staging");
    }

    const stageDir = directory
      ? path.resolve(project.canonicalPath, directory)
      : project.deploymentDirectory || project.canonicalPath;

    const dirReal = await fsp.realpath(stageDir);
    const projectParent = path.dirname(project.canonicalPath);
    const relFromProject = path.relative(project.canonicalPath, dirReal);
    const insideProject =
      relFromProject === "" || (!relFromProject.startsWith("..") && !path.isAbsolute(relFromProject));
    const isRecordedDeployment = Boolean(
      project.deploymentDirectory
      && path.resolve(project.deploymentDirectory) === dirReal,
    );
    // Official Pear pattern keeps deployment dirs as siblings outside the project folder
    // (e.g. ../my-app-deployment-v1.0.0), while still blocking unrelated filesystem roots.
    const isSiblingDeployment =
      path.dirname(dirReal) === projectParent && dirReal !== projectParent && dirReal !== project.canonicalPath;

    if (!insideProject && !isRecordedDeployment && !isSiblingDeployment) {
      throw new Error(
        "Stage directory must be inside the selected project, its recorded deployment directory, or a sibling deployment folder",
      );
    }
    const dirStat = await fsp.stat(dirReal);
    if (!dirStat.isDirectory()) throw new Error("Stage target is not a directory");

    // Lightweight directory fingerprint (replaces the old 1 GB /tmp copy).
    const beforeSnapshot = await computeDirectoryFingerprint(dirReal);

    const options = { "dry-run": true, json: true };
    if (ignore) options.ignore = ignore;
    if (only) options.only = only;
    if (purge) options.purge = true;
    if (skipPackageJson) options["skip-package-json"] = true;

    const argv = buildToolArgv("pear", "stage", {
      positionals: { link, dir: dirReal },
      options,
    });

    const dryRunRaw = await operationsLog.run(
      {
        kind: "releases:stage:dry-run",
        label: `Stage dry-run (${line ? line.label : project.name})`,
        operationClass: "query",
        target: link,
      },
      ({ signal }) =>
        runPear({
          argv,
          cwd: project.canonicalPath,
          signal,
          timeoutMs: 5 * 60 * 1000,
        }),
    );

    const normalized = normalizeStageOrProvision(dryRunRaw.events);
    const findings = scanSuspiciousContent(normalized.diff);
    const changelogText = await readBoundedFile(fsp, path.join(project.canonicalPath, "CHANGELOG.md"), 2 * 1024 * 1024, true);
    const changelog = changelogStatus(changelogText, project.packageVersion, normalized.diff);

    const payload = {
      type: "stage",
      projectId: project.id,
      releaseLineId: line ? line.id : null,
      link,
      stageDir: dirReal,
      dirFingerprint: beforeSnapshot.fingerprint,
      sourceFingerprint: project.sourceFingerprint,
      dryRunDiffSignature: semanticDiffSignature(normalized.diff),
      dryRunSummary: normalized.summary,
      options: { ignore, only, purge, skipPackageJson },
    };
    const token = proposals.issue(payload, { kind: "stage" });

    return Object.freeze({
      token,
      kind: "stage",
      projectId: project.id,
      releaseLineId: line ? line.id : null,
      releaseLineLabel: line ? line.label : null,
      link,
      stageDir: dirReal,
      diff: normalized.diff,
      summary: normalized.summary,
      findings,
      changelog,
      diagnostics: normalized.diagnostics,
    });
  }

  async function confirmStage(binding) {
    const project = await projectService.get(binding.projectId);
    const currentSnapshot = await computeDirectoryFingerprint(binding.stageDir);
    if (currentSnapshot.fingerprint !== binding.dirFingerprint) {
      throw new Error(
        "Files inside the staging directory changed after dry-run review. Run a fresh stage preview before publishing.",
      );
    }

    const options = { json: true };
    if (binding.options.ignore) options.ignore = binding.options.ignore;
    if (binding.options.only) options.only = binding.options.only;
    if (binding.options.purge) options.purge = true;
    if (binding.options.skipPackageJson) options["skip-package-json"] = true;

    const argv = buildToolArgv("pear", "stage", {
      positionals: { link: binding.link, dir: binding.stageDir },
      options,
    });

    const liveRaw = await operationsLog.run(
      {
        kind: "releases:stage:live",
        label: `Publish stage to ${binding.link.slice(0, 20)}…`,
        operationClass: "mutation",
        target: binding.link,
      },
      ({ signal }) =>
        runPear({
          argv,
          cwd: project.canonicalPath,
          signal,
          timeoutMs: 10 * 60 * 1000,
        }),
    );

    const normalized = normalizeStageOrProvision(liveRaw.events);
    const liveSignature = semanticDiffSignature(normalized.diff);
    const diffMatchedDryRun =
      normalized.diff.length === 0 || liveSignature === binding.dryRunDiffSignature;

    const timestamp = now();
    const versionedLink = normalized.verlink && isVersionedPearLink(normalized.verlink)
      ? normalized.verlink
      : null;

    if (binding.releaseLineId) {
      await releaseService.updateReleaseLine(binding.releaseLineId, {
        ...(versionedLink ? { latestVersionedLink: versionedLink } : {}),
        lastStage: {
          state: "succeeded",
          observedAt: timestamp,
          evidence: {
            verlink: versionedLink,
            summary: normalized.summary,
            diffMatchedDryRun,
          },
        },
      });
    }

    if (project.packageVersion) {
      await releaseService.putRelease(project.id, {
        version: project.packageVersion,
        sourceFingerprint: project.sourceFingerprint,
        releaseLineId: binding.releaseLineId,
        stableLink: binding.link,
        versionedLink,
        stageStatus: { state: "succeeded", observedAt: timestamp },
      }).catch(() => {});
    }

    emitEvent({ type: "releases-changed", projectId: project.id });
    return Object.freeze({
      kind: "stage",
      projectId: project.id,
      releaseLineId: binding.releaseLineId,
      link: normalized.link || binding.link,
      verlink: versionedLink,
      summary: normalized.summary,
      diffMatchedDryRun,
      diagnostics: normalized.diagnostics,
    });
  }

  async function prepareProvision({
    projectId = null,
    releaseLineId = null,
    sourceVerlink,
    targetLink,
    productionVerlink,
  }) {
    if (!isVersionedPearLink(sourceVerlink)) {
      throw new TypeError("sourceVerlink must be a versioned Pear link (pear://<fork>.<len>.<key>)");
    }
    if (!isPearLink(targetLink)) {
      throw new TypeError("targetLink must be a valid Pear link");
    }
    if (!isVersionedPearLink(productionVerlink)) {
      throw new TypeError("productionVerlink must be a versioned Pear link (pear://<fork>.<len>.<key>)");
    }

    const project = projectId ? await projectService.get(projectId) : null;
    const argv = buildToolArgv("pear", "provision", {
      positionals: {
        "source-verlink": sourceVerlink,
        "target-link": targetLink,
        "production-verlink": productionVerlink,
      },
      options: { "dry-run": true, json: true },
    });

    const dryRunRaw = await operationsLog.run(
      {
        kind: "releases:provision:dry-run",
        label: "Provision dry-run",
        operationClass: "query",
        target: targetLink,
      },
      ({ signal }) =>
        runPear({
          argv,
          cwd: project ? project.canonicalPath : undefined,
          signal,
          timeoutMs: 5 * 60 * 1000,
        }),
    );

    const normalized = normalizeStageOrProvision(dryRunRaw.events);
    const findings = scanSuspiciousContent(normalized.diff);
    const token = proposals.issue(
      {
        type: "provision",
        projectId: project ? project.id : null,
        releaseLineId: releaseLineId || null,
        sourceVerlink,
        targetLink,
        productionVerlink,
        dryRunDiffSignature: semanticDiffSignature(normalized.diff),
      },
      { kind: "provision" },
    );

    return Object.freeze({
      token,
      kind: "provision",
      projectId: project ? project.id : null,
      releaseLineId: releaseLineId || null,
      sourceVerlink,
      targetLink,
      productionVerlink,
      diff: normalized.diff,
      summary: normalized.summary,
      findings,
      diagnostics: normalized.diagnostics,
    });
  }

  async function confirmProvision(binding) {
    const project = binding.projectId ? await projectService.get(binding.projectId) : null;
    const argv = buildToolArgv("pear", "provision", {
      positionals: {
        "source-verlink": binding.sourceVerlink,
        "target-link": binding.targetLink,
        "production-verlink": binding.productionVerlink,
      },
      options: { json: true },
    });

    const liveRaw = await operationsLog.run(
      {
        kind: "releases:provision:live",
        label: `Provision onto ${binding.targetLink.slice(0, 20)}…`,
        operationClass: "mutation",
        target: binding.targetLink,
      },
      ({ signal }) =>
        runPear({
          argv,
          cwd: project ? project.canonicalPath : undefined,
          signal,
          timeoutMs: 10 * 60 * 1000,
        }),
    );

    const normalized = normalizeStageOrProvision(liveRaw.events);
    const timestamp = now();
    const versionedLink = normalized.verlink && isVersionedPearLink(normalized.verlink)
      ? normalized.verlink
      : null;

    if (binding.releaseLineId) {
      await releaseService.updateReleaseLine(binding.releaseLineId, {
        ...(versionedLink ? { latestVersionedLink: versionedLink } : {}),
        lastProvision: {
          state: "succeeded",
          observedAt: timestamp,
          evidence: {
            sourceVerlink: binding.sourceVerlink,
            verlink: versionedLink,
            summary: normalized.summary,
          },
        },
      });
    }

    if (binding.projectId) emitEvent({ type: "releases-changed", projectId: binding.projectId });
    return Object.freeze({
      kind: "provision",
      projectId: binding.projectId,
      releaseLineId: binding.releaseLineId,
      targetLink: binding.targetLink,
      verlink: versionedLink,
      summary: normalized.summary,
    });
  }

  return {
    releaseService,
    listReleaseLines,
    createReleaseLine,
    updateReleaseLine,
    removeReleaseLine,
    prepareStage,
    confirmStage,
    prepareProvision,
    confirmProvision,
  };
}

module.exports = { createReleasesDomainService, semanticDiffSignature };

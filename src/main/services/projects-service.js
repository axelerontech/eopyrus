"use strict";

const fsp = require("node:fs/promises");
const path = require("node:path");
const {
  ProjectService,
  computeDirectoryFingerprint,
} = require("../projects/project-service");
const { ReviewedEditService } = require("../projects/reviewed-edits");
const { buildToolArgv } = require("../../shared/tool-manifests");

const ARCH_APP_FLAGS = Object.freeze([
  "darwin-arm64-app",
  "darwin-x64-app",
  "linux-arm64-app",
  "linux-x64-app",
  "win32-x64-app",
  "win32-arm64-app",
  "ios-arm64",
  "ios-arm64-simulator",
  "ios-x64-simulator",
  "android-arm64",
]);

function createProjectsDomainService({
  store,
  proposals,
  dialog,
  getParentWindow,
  operationsLog,
  runPear,
  emitEvent = () => {},
  now = Date.now,
}) {
  const projectService = new ProjectService({
    selectionTokens: proposals,
    store,
  });

  const reviewedEdits = new ReviewedEditService({
    projectService,
    proposalTokens: proposals,
    now,
  });

  async function listProjects() {
    return projectService.list();
  }

  async function addProject(request = {}) {
    let directory = null;
    if (dialog) {
      // In Electron, always require native OS folder selection rather than trusting renderer paths.
      const picked = await dialog.showOpenDialog(getParentWindow ? getParentWindow() : undefined, {
        title: "Add Pear Project Directory",
        buttonLabel: "Add Project",
        properties: ["openDirectory", "dontAddToRecent"],
      });
      if (picked.canceled || !picked.filePaths || picked.filePaths.length !== 1) {
        return { canceled: true, project: null };
      }
      directory = picked.filePaths[0];
    } else if (request && typeof request.directory === "string" && path.isAbsolute(request.directory)) {
      directory = request.directory;
    } else {
      throw new Error("A project directory is required");
    }

    const token = proposals.issue({ type: "project-directory", path: directory }, { kind: "project-directory" });
    const project = await projectService.add(token);
    emitEvent({ type: "projects-changed", projectId: project.id });
    return { canceled: false, project };
  }

  async function refreshProject({ projectId }) {
    const project = await projectService.refresh(projectId);
    emitEvent({ type: "projects-changed", projectId: project.id });
    return project;
  }

  async function removeProject({ projectId }) {
    await projectService.remove(projectId);
    proposals.invalidateWhere((payload) => payload && payload.projectId === projectId);
    emitEvent({ type: "projects-changed", projectId });
    return { removed: true, projectId };
  }

  async function prepareProjectEdit({ projectId, kind, input }) {
    return reviewedEdits.propose(projectId, kind, input || {});
  }

  async function confirmProjectEdit(token) {
    const result = await reviewedEdits.confirm(token);
    emitEvent({ type: "projects-changed", projectId: result.projectId });
    return result;
  }

  function defaultExternalDeploymentDir(project) {
    const safeName = String(project.name || "pear-app").replace(/[^a-zA-Z0-9._-]+/gu, "-");
    const ver = project.packageVersion ? `-v${project.packageVersion}` : "";
    return path.resolve(project.canonicalPath, "..", `${safeName}-deployment${ver}`);
  }

  async function buildProject({
    projectId,
    targetDirectory = null,
    packagePath = null,
    configPath = null,
    targets = {},
  }) {
    const project = await projectService.refresh(projectId);
    // Official Pear guidance: place the deployment directory OUTSIDE the project folder
    // so subsequent builds never bundle a prior deployment inside itself.
    const deploymentDir = targetDirectory
      ? path.resolve(project.canonicalPath, targetDirectory)
      : defaultExternalDeploymentDir(project);

    const relToProject = path.relative(project.canonicalPath, deploymentDir);
    const targetInsideProject =
      relToProject === "" || (!relToProject.startsWith("..") && !path.isAbsolute(relToProject));

    const options = {
      json: true,
      package: packagePath || path.join(project.canonicalPath, "package.json"),
      target: deploymentDir,
    };
    if (configPath) options.config = configPath;

    if (targets && typeof targets === "object") {
      for (const flag of ARCH_APP_FLAGS) {
        if (typeof targets[flag] === "string" && targets[flag].trim()) {
          options[flag] = targets[flag].trim();
        }
      }
    }

    const argv = buildToolArgv("pear", "build", { options });
    const result = await operationsLog.run(
      {
        kind: "project:build",
        label: `Build ${project.name}`,
        operationClass: "mutation",
        target: project.id,
      },
      async ({ signal }) =>
        runPear({
          argv,
          cwd: path.dirname(deploymentDir),
          signal,
          timeoutMs: 10 * 60 * 1000,
        }),
    );

    let deploymentFingerprint = null;
    let archArtifacts = [];
    try {
      const stat = await fsp.stat(deploymentDir);
      if (stat.isDirectory()) {
        const measured = await computeDirectoryFingerprint(deploymentDir);
        deploymentFingerprint = measured.fingerprint;
        archArtifacts = measured.archArtifacts;
      }
    } catch {
      // Custom build target may be elsewhere; refresh project anyway.
    }

    const updated = Object.freeze({
      ...project,
      deploymentDirectory: deploymentDir,
      deploymentBuiltAt: now(),
      deploymentSourceFingerprint: project.sourceFingerprint,
      deploymentFingerprint,
      buildArtifacts: archArtifacts.length ? archArtifacts : project.buildArtifacts,
    });
    await store.put(project.id, updated);
    emitEvent({ type: "projects-changed", projectId: project.id });

    return {
      project: updated,
      deploymentDirectory: deploymentDir,
      targetInsideProject,
      warning: targetInsideProject
        ? "Deployment directory is inside your project root. Move it outside (e.g. ../my-app-deployment) so future builds do not recursively inflate."
        : null,
      artifacts: updated.buildArtifacts,
      events: result.events,
    };
  }

  async function makeProject({
    projectId,
    entry = null,
    host = null,
    outputPath = null,
    name = null,
    noInstall = false,
  }) {
    const project = await projectService.get(projectId);
    const positionals = {};
    const options = { json: true };
    if (entry) positionals.entry = entry;
    if (host) options.host = host;
    if (outputPath) options.path = outputPath;
    if (name) options.name = name;
    if (noInstall) options["no-install"] = true;

    const argv = buildToolArgv("pear", "make", { positionals, options });
    const result = await operationsLog.run(
      {
        kind: "project:make",
        label: `Make CLI ${project.name}`,
        operationClass: "mutation",
        target: project.id,
      },
      ({ signal }) =>
        runPear({
          argv,
          cwd: project.canonicalPath,
          signal,
          timeoutMs: 10 * 60 * 1000,
        }),
    );

    const refreshed = await projectService.refresh(projectId);
    emitEvent({ type: "projects-changed", projectId: project.id });
    return {
      project: refreshed,
      events: result.events,
      stdout: result.stdout,
    };
  }

  return {
    projectService,
    listProjects,
    addProject,
    refreshProject,
    removeProject,
    prepareProjectEdit,
    confirmProjectEdit,
    buildProject,
    makeProject,
  };
}

module.exports = { ARCH_APP_FLAGS, createProjectsDomainService };

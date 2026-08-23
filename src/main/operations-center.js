"use strict";

const os = require("node:os");
const path = require("node:path");
const { JsonStore } = require("./storage/json-store");
const { SemanticTaskScheduler } = require("./operations/task-scheduler");
const {
  discoverCompanionTools,
  discoverPearInstallation,
  inspectPearInstallation,
  selectPearExecutable: pickPearExecutable,
} = require("./toolchain/locator");
const {
  clearCapabilityCache,
  inspectPearCapabilities,
} = require("./toolchain/capabilities");
const { RuntimeProfileStore } = require("./toolchain/profiles");
const { openPearTerminal } = require("./toolchain/terminal-launcher");
const { runPearJson, startPearService } = require("./pear/runner");
const { ProposalRegistry } = require("./services/proposal-registry");
const { OperationsLog } = require("./services/operations-log");
const { createProjectsDomainService } = require("./services/projects-service");
const { createReleasesDomainService } = require("./services/releases-service");
const { createNetworkDomainService } = require("./services/network-service");
const { createApplicationsDomainService } = require("./services/applications-service");
const { createMultisigDomainService } = require("./services/multisig-service");
const { createDiagnosticsDomainService } = require("./services/diagnostics-service");
const { createToolRunnerService } = require("./services/tool-runner-service");

function createOperationsCenter({
  app = null,
  dataDir = null,
  dialog = null,
  electronShell = null,
  clipboard = null,
  getParentWindow = null,
  secureConfirm = null,
  processManager = null,
  updater = null,
  emitDomainEvent = () => {},
  runPearImpl = null,
  startServiceImpl = null,
  openTerminalImpl = openPearTerminal,
  now = Date.now,
} = {}) {
  const resolvedDataDir =
    dataDir
    || (app && typeof app.getPath === "function" ? path.join(app.getPath("userData"), "pyrus-data") : null);

  const makeStore = (filename) => (resolvedDataDir ? new JsonStore(path.join(resolvedDataDir, filename)) : new JsonStore(path.join(os.tmpdir(), `pyrus-mem-${process.pid}-${filename}`)));

  const projectsStore = makeStore("projects.json");
  const releasesStore = makeStore("releases.json");
  const appsStore = makeStore("applications.json");
  const networkStore = makeStore("network.json");
  const multisigStore = makeStore("multisig.json");
  const operationsStore = makeStore("operations.json");
  const profileStore = new RuntimeProfileStore(
    resolvedDataDir ? path.join(resolvedDataDir, "profiles.json") : null,
  );

  const proposals = new ProposalRegistry({ now });
  const scheduler = new SemanticTaskScheduler();
  const operationsLog = new OperationsLog({
    store: operationsStore,
    scheduler,
    emitEvent: emitDomainEvent,
    now,
  });

  let toolchainState = {
    initialized: false,
    pearAvailable: false,
    pearPath: null,
    pearCanonicalPath: null,
    pearVersion: null,
    pearSource: null,
    pearInstallation: null,
    capabilities: [],
    capabilityState: "unavailable",
    capabilityReason: null,
    unknownSubcommands: [],
    barePath: null,
    bareVersion: null,
    companionTools: [],
    profile: null,
    envOverrides: {},
  };
  let toolchainProbePromise = null;

  async function probeToolchain({ force = false } = {}) {
    if (!force && toolchainState.initialized) return toolchainState;
    if (toolchainProbePromise) return toolchainProbePromise;

    toolchainProbePromise = (async () => {
      if (force) clearCapabilityCache();
      const profile = await profileStore.getActive();
      let installation = null;
      let pearSource = null;

      if (profile.pearPathOverride) {
        installation = await inspectPearInstallation(profile.pearPathOverride, {
          envOverrides: profile.envOverrides,
        });
        if (installation) pearSource = "custom";
      }

      if (!installation) {
        installation = await discoverPearInstallation({
          envOverrides: profile.envOverrides,
        });
        if (installation) pearSource = "system";
      }

      let capRecord = null;
      if (installation) {
        try {
          capRecord = await inspectPearCapabilities(installation.path, {
            envOverrides: profile.envOverrides,
            bypassCache: force,
          });
        } catch (err) {
          capRecord = {
            state: "error",
            supported: false,
            capabilities: [],
            unknownSubcommands: [],
            reason: err && err.message ? err.message : "Failed to inspect Pear capabilities",
          };
        }
      }

      const companionTools = await discoverCompanionTools({
        pearInstallation: installation ? { ...installation, source: pearSource } : null,
      });
      const bareInfo = companionTools.find((tool) => tool.id === "bare") || null;

      toolchainState = {
        initialized: true,
        pearAvailable: Boolean(installation),
        pearPath: installation ? installation.path : null,
        pearCanonicalPath: installation ? installation.canonicalPath : null,
        pearVersion: installation ? installation.version : null,
        pearSource,
        pearInstallation: installation ? { ...installation, source: pearSource } : null,
        capabilities: capRecord ? [...capRecord.capabilities] : [],
        capabilityState: capRecord ? capRecord.state : "unavailable",
        capabilityReason: capRecord ? capRecord.reason : "Pear CLI was not found on this machine",
        unknownSubcommands: capRecord ? [...(capRecord.unknownSubcommands || [])] : [],
        barePath: bareInfo && bareInfo.available ? bareInfo.path : null,
        bareVersion: bareInfo && bareInfo.available ? bareInfo.version : null,
        companionTools,
        profile,
        envOverrides: profile.envOverrides || {},
      };

      emitDomainEvent({ type: "runtime-changed", runtime: publicRuntimeSnapshot() });
      return toolchainState;
    })();

    try {
      return await toolchainProbePromise;
    } finally {
      toolchainProbePromise = null;
    }
  }

  function publicRuntimeSnapshot() {
    return {
      platform: process.platform,
      arch: process.arch,
      demo: false,
      pearAvailable: toolchainState.pearAvailable,
      pearPath: toolchainState.pearPath,
      pearVersion: toolchainState.pearVersion,
      pearSource: toolchainState.pearSource,
      capabilities: toolchainState.capabilities,
      capabilityState: toolchainState.capabilityState,
      capabilityReason: toolchainState.capabilityReason,
      unknownSubcommands: toolchainState.unknownSubcommands,
      barePath: toolchainState.barePath,
      bareVersion: toolchainState.bareVersion,
      companionTools: toolchainState.companionTools,
      profile: toolchainState.profile,
      busy: Boolean(processManager && processManager.isBusy()),
    };
  }

  async function ensurePearExecutable() {
    const state = await probeToolchain();
    if (!state.pearAvailable || !state.pearPath) {
      throw new Error("Pear CLI is unavailable. Install Pear or choose its executable in Runtime Settings.");
    }
    return state;
  }

  async function runPear({ argv, cwd = os.homedir(), signal = null, timeoutMs = 60_000 }) {
    if (typeof runPearImpl === "function") {
      return runPearImpl({ argv, cwd, signal, timeoutMs });
    }
    const state = await ensurePearExecutable();
    return runPearJson({
      executable: state.pearPath,
      argv,
      cwd,
      signal,
      timeoutMs,
      envOverrides: state.envOverrides,
    });
  }

  function startService({ argv, cwd = os.homedir(), onEvent, onStderr, onExit }) {
    if (typeof startServiceImpl === "function") {
      return startServiceImpl({ argv, cwd, onEvent, onStderr, onExit });
    }
    if (!toolchainState.pearAvailable || !toolchainState.pearPath) {
      throw new Error("Pear CLI is unavailable. Refresh Runtime Settings before starting background services.");
    }
    return startPearService({
      executable: toolchainState.pearPath,
      argv,
      cwd,
      envOverrides: toolchainState.envOverrides,
      onEvent,
      onStderr,
      onExit,
    });
  }

  const projects = createProjectsDomainService({
    store: projectsStore,
    proposals,
    dialog,
    getParentWindow,
    operationsLog,
    runPear,
    emitEvent: emitDomainEvent,
    now,
  });

  const releases = createReleasesDomainService({
    store: releasesStore,
    projectService: projects.projectService,
    proposals,
    operationsLog,
    runPear,
    emitEvent: emitDomainEvent,
    now,
  });

  const network = createNetworkDomainService({
    store: networkStore,
    startService,
    runPear,
    operationsLog,
    emitEvent: emitDomainEvent,
    now,
  });

  const applications = createApplicationsDomainService({
    store: appsStore,
    proposals,
    dialog,
    electronShell,
    getParentWindow,
    secureConfirm,
    operationsLog,
    runPear,
    emitEvent: emitDomainEvent,
    now,
  });

  const multisig = createMultisigDomainService({
    store: multisigStore,
    projectService: projects.projectService,
    releaseService: releases.releaseService,
    proposals,
    clipboard,
    dialog,
    getParentWindow,
    operationsLog,
    runPear,
    emitEvent: emitDomainEvent,
    now,
  });

  const diagnostics = createDiagnosticsDomainService({
    getRuntimeState: async () => {
      await probeToolchain();
      return publicRuntimeSnapshot();
    },
    runPear,
    operationsLog,
    networkService: network,
    pyrusDataDir: resolvedDataDir,
    dialog,
    getParentWindow,
    now,
  });

  const toolRunner = processManager
    ? createToolRunnerService({
        processManager,
        getToolchainState: () => probeToolchain(),
        projectService: projects.projectService,
        dialog,
        getParentWindow,
        secureConfirm,
      })
    : null;

  async function confirmProposal({ token }) {
    const peeked = proposals.peek(token);
    if (!peeked) throw new Error("Proposal token is invalid or has expired");

    switch (peeked.type) {
      case "project-edit":
        return projects.confirmProjectEdit(token);
      case "stage": {
        const binding = proposals.consume(token, "stage");
        return releases.confirmStage(binding);
      }
      case "provision": {
        const binding = proposals.consume(token, "provision");
        return releases.confirmProvision(binding);
      }
      case "install": {
        const binding = proposals.consume(token, "install");
        return applications.confirmInstall(binding);
      }
      case "multisig-commit": {
        const binding = proposals.consume(token, "multisig-commit");
        return multisig.confirmCommit(binding);
      }
      case "application-reset":
        return applications.confirmApplicationReset({ token });
      default:
        throw new Error(`Unsupported proposal type: ${peeked.type}`);
    }
  }

  async function rejectProposal({ token }) {
    const rejected = proposals.reject(token);
    return { rejected };
  }

  async function selectDirectory() {
    if (!dialog) throw new Error("Native directory picker is unavailable");
    const picked = await dialog.showOpenDialog(getParentWindow ? getParentWindow() : undefined, {
      title: "Select Directory",
      buttonLabel: "Select",
      properties: ["openDirectory", "createDirectory", "dontAddToRecent"],
    });
    if (picked.canceled || !picked.filePaths || picked.filePaths.length !== 1) return null;
    return { path: picked.filePaths[0] };
  }

  async function selectFile() {
    if (!dialog) throw new Error("Native file picker is unavailable");
    const picked = await dialog.showOpenDialog(getParentWindow ? getParentWindow() : undefined, {
      title: "Select File",
      buttonLabel: "Select",
      properties: ["openFile", "dontAddToRecent"],
    });
    if (picked.canceled || !picked.filePaths || picked.filePaths.length !== 1) return null;
    return { path: picked.filePaths[0] };
  }

  const handlers = {
    // Runtime, Toolchain & Terminal
    GET_RUNTIME: async () => {
      await probeToolchain();
      return publicRuntimeSnapshot();
    },
    REFRESH_TOOLCHAIN: async () => {
      await probeToolchain({ force: true });
      return publicRuntimeSnapshot();
    },
    SELECT_PEAR_EXECUTABLE: async () => {
      if (!dialog) throw new Error("Native file dialog is unavailable");
      const installation = await pickPearExecutable(dialog, getParentWindow ? getParentWindow() : undefined);
      if (!installation) return { canceled: true, runtime: publicRuntimeSnapshot() };
      await profileStore.setPearOverride(installation.path);
      await probeToolchain({ force: true });
      return { canceled: false, runtime: publicRuntimeSnapshot() };
    },
    RESET_PEAR_EXECUTABLE: async () => {
      await profileStore.setPearOverride(null);
      await probeToolchain({ force: true });
      return { reset: true, runtime: publicRuntimeSnapshot() };
    },
    GET_UPDATER_STATE: async () => {
      if (updater && typeof updater.getState === "function") return updater.getState();
      return {
        supported: false,
        enabled: false,
        status: "disabled",
        reason: "OTA self-updater is only active in the desktop shell.",
        currentVersion: null,
        upgradeLink: null,
        scheduledDelayMs: null,
        progress: null,
        error: null,
      };
    },
    APPLY_UPDATE: async () => {
      if (!updater || typeof updater.applyUpdate !== "function") {
        throw new Error("OTA updater is unavailable");
      }
      return updater.applyUpdate();
    },
    RELAUNCH_AFTER_UPDATE: async () => {
      if (!updater || typeof updater.relaunchAfterUpdate !== "function") {
        throw new Error("OTA updater is unavailable");
      }
      return updater.relaunchAfterUpdate();
    },
    OPEN_TERMINAL: async (request = {}) => {
      const state = await probeToolchain();
      let projectPath = null;
      if (request && request.projectId) {
        const project = await projects.projectService.get(request.projectId).catch(() => null);
        if (project) projectPath = project.canonicalPath;
      }
      const cwd =
        (request && typeof request.cwd === "string" && path.isAbsolute(request.cwd) && request.cwd)
        || projectPath
        || os.homedir();
      return openTerminalImpl({
        cwd,
        projectPath,
        pearPath: state.pearPath,
        pearVersion: state.pearVersion,
        barePath: state.barePath,
        hintCommand: request && typeof request.hintCommand === "string" ? request.hintCommand : "",
      });
    },
    CLIPBOARD_WRITE: async ({ text }) => {
      if (typeof text !== "string" || text.length > 128 * 1024) {
        throw new TypeError("Clipboard text must be a bounded string");
      }
      if (!clipboard || typeof clipboard.writeText !== "function") {
        throw new Error("Clipboard is unavailable");
      }
      clipboard.writeText(text);
      return { copied: true };
    },

    // Projects
    LIST_PROJECTS: () => projects.listProjects(),
    ADD_PROJECT: (req) => projects.addProject(req),
    REMOVE_PROJECT: (req) => projects.removeProject(req),
    REFRESH_PROJECT: (req) => projects.refreshProject(req),
    PREPARE_PROJECT_EDIT: (req) => projects.prepareProjectEdit(req),
    BUILD_PROJECT: (req) => projects.buildProject(req),
    MAKE_PROJECT: (req) => projects.makeProject(req),

    // Releases
    LIST_RELEASE_LINES: (req) => releases.listReleaseLines(req),
    CREATE_RELEASE_LINE: (req) => releases.createReleaseLine(req),
    UPDATE_RELEASE_LINE: (req) => releases.updateReleaseLine(req),
    REMOVE_RELEASE_LINE: (req) => releases.removeReleaseLine(req),
    PREPARE_STAGE: (req) => releases.prepareStage(req),
    PREPARE_PROVISION: (req) => releases.prepareProvision(req),

    // Proposals & Operations
    CONFIRM_PROPOSAL: (req) => confirmProposal(req),
    REJECT_PROPOSAL: (req) => rejectProposal(req),
    LIST_OPERATIONS: () => operationsLog.list(),
    CANCEL_OPERATION: async ({ id }) => ({ cancelled: await operationsLog.cancel(id), id }),

    // Network & Infra
    LIST_SEEDS: () => network.listSeeds(),
    START_SEED: async (req) => {
      if (!startServiceImpl) await ensurePearExecutable();
      return network.startSeed(req);
    },
    STOP_SEED: (req) => network.stopSeed(req),
    RESTORE_SEED: async (req) => {
      if (!startServiceImpl) await ensurePearExecutable();
      return network.restoreSeed(req);
    },
    LIST_INFRA_SERVICES: () => network.listInfraServices(),
    START_BLIND_PEER: async (req) => {
      if (!startServiceImpl) await ensurePearExecutable();
      return network.startBlindPeer(req);
    },
    REQUEST_BLIND_PEER: (req) => network.requestBlindPeer(req),
    START_BLIND_RELAY: async (req) => {
      if (!startServiceImpl) await ensurePearExecutable();
      return network.startBlindRelay(req);
    },
    STOP_INFRA_SERVICE: (req) => network.stopInfraService(req),
    GET_IDENTITIES: (req) => network.getIdentities(req || {}),

    // Links & Applications
    INSPECT_LINK: (req) => applications.inspectLink(req),
    LIST_CONTENT: (req) => applications.listContent(req),
    EXPORT_CONTENT: (req) => applications.exportContent(req),
    PREPARE_INSTALL: (req) => applications.prepareInstall(req),
    PREPARE_APPLICATION_RESET: (req) => applications.prepareApplicationReset(req),
    CONFIRM_APPLICATION_RESET: (req) => applications.confirmApplicationReset(req),
    LIST_APPLICATIONS: () => applications.listApplications(),
    REVEAL_APPLICATION: (req) => applications.revealApplication(req),
    OPEN_APPLICATION: (req) => applications.openApplication(req),

    // Multisig
    LIST_MULTISIG_REQUESTS: (req) => multisig.listRequests(req || {}),
    IMPORT_MULTISIG_REQUEST: (req) => multisig.importRequest(req),
    DELETE_MULTISIG_REQUEST: (req) => multisig.deleteRequest(req),
    DERIVE_MULTISIG_LINK: (req) => multisig.deriveLink(req),
    CREATE_MULTISIG_REQUEST: (req) => multisig.createRequest(req),
    COPY_MULTISIG_REQUEST: (req) => multisig.copyRequest(req),
    EXPORT_MULTISIG_REQUEST: (req) => multisig.exportRequest(req),
    COPY_MULTISIG_SIGN_COMMAND: (req) => multisig.copySignCommand(req),
    IMPORT_MULTISIG_RESPONSE: (req) => multisig.importResponse(req),
    PREPARE_MULTISIG_COMMIT: (req) => multisig.prepareCommit(req),

    // Diagnostics
    GET_DIAGNOSTICS: () => diagnostics.getDiagnostics(),
    EXPORT_DIAGNOSTICS: () => diagnostics.exportDiagnostics(),

    // Guided Ecosystem Tool Wizard
    LIST_TOOLS: (req) => (toolRunner ? toolRunner.listTools(req || {}) : []),
    SELECT_DIRECTORY: () => selectDirectory(),
    SELECT_FILE: () => selectFile(),
    RUN_TOOL: (req) => {
      if (!toolRunner) throw new Error("Tool runner is unavailable");
      return toolRunner.runTool(req);
    },
    CANCEL_TOOL: (req) => {
      if (!toolRunner) throw new Error("Tool runner is unavailable");
      return toolRunner.cancelTool(req);
    },

    // Lifecycle helpers
    isBusy: () => network.hasActiveServices() || scheduler.list().length > 0,
    shutdown: async () => {
      const [netClean, schedClean] = await Promise.all([
        network.shutdown(),
        scheduler.shutdown(),
      ]);
      await Promise.allSettled([
        projectsStore.flush(),
        releasesStore.flush(),
        appsStore.flush(),
        networkStore.flush(),
        multisigStore.flush(),
        operationsStore.flush(),
      ]);
      return Boolean(netClean && schedClean);
    },
  };

  return handlers;
}

module.exports = { createOperationsCenter };

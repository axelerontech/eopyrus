"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Sandboxed preload scripts cannot require local modules directly.
// Keep this frozen channel map strictly synchronized with src/shared/ipc-contracts.js.
const IPC = Object.freeze({
  // Runtime, Toolchain, OTA Updater & Terminal
  GET_RUNTIME: "pyrus:runtime:get",
  REFRESH_TOOLCHAIN: "pyrus:toolchain:refresh",
  SELECT_PEAR_EXECUTABLE: "pyrus:toolchain:pear:select",
  RESET_PEAR_EXECUTABLE: "pyrus:toolchain:pear:reset",
  GET_UPDATER_STATE: "pyrus:updater:state",
  APPLY_UPDATE: "pyrus:updater:apply",
  RELAUNCH_AFTER_UPDATE: "pyrus:updater:relaunch",
  OPEN_TERMINAL: "pyrus:terminal:open",
  CLIPBOARD_WRITE: "pyrus:clipboard:write",
  SMOKE_READY: "pyrus:smoke-ready",

  // Projects & Reviewed Edits
  LIST_PROJECTS: "pyrus:projects:list",
  ADD_PROJECT: "pyrus:projects:add",
  REMOVE_PROJECT: "pyrus:projects:remove",
  REFRESH_PROJECT: "pyrus:projects:refresh",
  PREPARE_PROJECT_EDIT: "pyrus:projects:edit:prepare",
  BUILD_PROJECT: "pyrus:projects:build",
  MAKE_PROJECT: "pyrus:projects:make",

  // Releases & Promotion
  LIST_RELEASE_LINES: "pyrus:releases:lines:list",
  CREATE_RELEASE_LINE: "pyrus:releases:lines:create",
  UPDATE_RELEASE_LINE: "pyrus:releases:lines:update",
  REMOVE_RELEASE_LINE: "pyrus:releases:lines:remove",
  PREPARE_STAGE: "pyrus:releases:stage:prepare",
  PREPARE_PROVISION: "pyrus:releases:provision:prepare",

  // Proposals & Operations
  CONFIRM_PROPOSAL: "pyrus:operations:proposal:confirm",
  REJECT_PROPOSAL: "pyrus:operations:proposal:reject",
  LIST_OPERATIONS: "pyrus:operations:list",
  CANCEL_OPERATION: "pyrus:operations:cancel",

  // Network & Infra Services
  LIST_SEEDS: "pyrus:seeds:list",
  START_SEED: "pyrus:seeds:start",
  STOP_SEED: "pyrus:seeds:stop",
  RESTORE_SEED: "pyrus:seeds:restore",
  LIST_INFRA_SERVICES: "pyrus:infra:services:list",
  START_BLIND_PEER: "pyrus:infra:blind-peer:start",
  REQUEST_BLIND_PEER: "pyrus:infra:blind-peer:request",
  START_BLIND_RELAY: "pyrus:infra:blind-relay:start",
  STOP_INFRA_SERVICE: "pyrus:infra:services:stop",
  GET_IDENTITIES: "pyrus:infra:identities:get",

  // Links, Content & Applications
  INSPECT_LINK: "pyrus:links:inspect",
  LIST_CONTENT: "pyrus:links:content",
  EXPORT_CONTENT: "pyrus:links:content:export",
  PREPARE_INSTALL: "pyrus:applications:install:prepare",
  PREPARE_APPLICATION_RESET: "pyrus:applications:data:reset:prepare",
  CONFIRM_APPLICATION_RESET: "pyrus:applications:data:reset:confirm",
  LIST_APPLICATIONS: "pyrus:applications:list",
  REVEAL_APPLICATION: "pyrus:applications:reveal",
  OPEN_APPLICATION: "pyrus:applications:open",

  // Multisig Coordination
  LIST_MULTISIG_REQUESTS: "pyrus:multisig:requests:list",
  IMPORT_MULTISIG_REQUEST: "pyrus:multisig:requests:import",
  DELETE_MULTISIG_REQUEST: "pyrus:multisig:requests:delete",
  DERIVE_MULTISIG_LINK: "pyrus:multisig:link:derive",
  CREATE_MULTISIG_REQUEST: "pyrus:multisig:requests:create",
  COPY_MULTISIG_REQUEST: "pyrus:multisig:requests:copy",
  EXPORT_MULTISIG_REQUEST: "pyrus:multisig:requests:export",
  COPY_MULTISIG_SIGN_COMMAND: "pyrus:multisig:requests:copy-command",
  IMPORT_MULTISIG_RESPONSE: "pyrus:multisig:responses:import",
  PREPARE_MULTISIG_COMMIT: "pyrus:multisig:commit:prepare",

  // Diagnostics
  GET_DIAGNOSTICS: "pyrus:diagnostics:get",
  EXPORT_DIAGNOSTICS: "pyrus:diagnostics:export",

  // Guided Ecosystem Tool Wizard
  LIST_TOOLS: "pyrus:tools:list",
  SELECT_DIRECTORY: "pyrus:directory:select",
  SELECT_FILE: "pyrus:file:select",
  RUN_TOOL: "pyrus:tools:run",
  CANCEL_TOOL: "pyrus:tools:cancel",

  // Push Event Streams
  PROCESS_EVENT: "pyrus:process:event",
  DOMAIN_EVENT: "pyrus:domain:event",
});

const api = Object.freeze({
  // Runtime, Toolchain, OTA Updater & Terminal
  getRuntime: () => ipcRenderer.invoke(IPC.GET_RUNTIME),
  refreshToolchain: () => ipcRenderer.invoke(IPC.REFRESH_TOOLCHAIN),
  selectPearExecutable: () => ipcRenderer.invoke(IPC.SELECT_PEAR_EXECUTABLE),
  resetPearExecutable: () => ipcRenderer.invoke(IPC.RESET_PEAR_EXECUTABLE),
  getUpdaterState: () => ipcRenderer.invoke(IPC.GET_UPDATER_STATE),
  applyUpdate: () => ipcRenderer.invoke(IPC.APPLY_UPDATE),
  relaunchAfterUpdate: () => ipcRenderer.invoke(IPC.RELAUNCH_AFTER_UPDATE),
  openTerminal: (request) => ipcRenderer.invoke(IPC.OPEN_TERMINAL, request),
  writeClipboard: (text) => ipcRenderer.invoke(IPC.CLIPBOARD_WRITE, { text }),
  smokeReady: () => ipcRenderer.invoke(IPC.SMOKE_READY),

  // Projects
  listProjects: () => ipcRenderer.invoke(IPC.LIST_PROJECTS),
  addProject: (request) => ipcRenderer.invoke(IPC.ADD_PROJECT, request),
  removeProject: (request) => ipcRenderer.invoke(IPC.REMOVE_PROJECT, request),
  refreshProject: (request) => ipcRenderer.invoke(IPC.REFRESH_PROJECT, request),
  prepareProjectEdit: (request) => ipcRenderer.invoke(IPC.PREPARE_PROJECT_EDIT, request),
  buildProject: (request) => ipcRenderer.invoke(IPC.BUILD_PROJECT, request),
  makeProject: (request) => ipcRenderer.invoke(IPC.MAKE_PROJECT, request),

  // Releases
  listReleaseLines: (request) => ipcRenderer.invoke(IPC.LIST_RELEASE_LINES, request),
  createReleaseLine: (request) => ipcRenderer.invoke(IPC.CREATE_RELEASE_LINE, request),
  updateReleaseLine: (request) => ipcRenderer.invoke(IPC.UPDATE_RELEASE_LINE, request),
  removeReleaseLine: (request) => ipcRenderer.invoke(IPC.REMOVE_RELEASE_LINE, request),
  prepareStage: (request) => ipcRenderer.invoke(IPC.PREPARE_STAGE, request),
  prepareProvision: (request) => ipcRenderer.invoke(IPC.PREPARE_PROVISION, request),

  // Proposals & Operations
  confirmProposal: (request) => ipcRenderer.invoke(IPC.CONFIRM_PROPOSAL, request),
  rejectProposal: (request) => ipcRenderer.invoke(IPC.REJECT_PROPOSAL, request),
  listOperations: () => ipcRenderer.invoke(IPC.LIST_OPERATIONS),
  cancelOperation: (request) => ipcRenderer.invoke(IPC.CANCEL_OPERATION, request),

  // Network & Infra
  listSeeds: () => ipcRenderer.invoke(IPC.LIST_SEEDS),
  startSeed: (request) => ipcRenderer.invoke(IPC.START_SEED, request),
  stopSeed: (request) => ipcRenderer.invoke(IPC.STOP_SEED, request),
  restoreSeed: (request) => ipcRenderer.invoke(IPC.RESTORE_SEED, request),
  listInfraServices: () => ipcRenderer.invoke(IPC.LIST_INFRA_SERVICES),
  startBlindPeer: (request) => ipcRenderer.invoke(IPC.START_BLIND_PEER, request),
  requestBlindPeer: (request) => ipcRenderer.invoke(IPC.REQUEST_BLIND_PEER, request),
  startBlindRelay: (request) => ipcRenderer.invoke(IPC.START_BLIND_RELAY, request),
  stopInfraService: (request) => ipcRenderer.invoke(IPC.STOP_INFRA_SERVICE, request),
  getIdentities: (request) => ipcRenderer.invoke(IPC.GET_IDENTITIES, request),

  // Links & Applications
  inspectLink: (request) => ipcRenderer.invoke(IPC.INSPECT_LINK, request),
  listContent: (request) => ipcRenderer.invoke(IPC.LIST_CONTENT, request),
  exportContent: (request) => ipcRenderer.invoke(IPC.EXPORT_CONTENT, request),
  prepareInstall: (request) => ipcRenderer.invoke(IPC.PREPARE_INSTALL, request),
  prepareApplicationReset: (request) => ipcRenderer.invoke(IPC.PREPARE_APPLICATION_RESET, request),
  confirmApplicationReset: (request) => ipcRenderer.invoke(IPC.CONFIRM_APPLICATION_RESET, request),
  listApplications: () => ipcRenderer.invoke(IPC.LIST_APPLICATIONS),
  revealApplication: (request) => ipcRenderer.invoke(IPC.REVEAL_APPLICATION, request),
  openApplication: (request) => ipcRenderer.invoke(IPC.OPEN_APPLICATION, request),

  // Multisig
  listMultisigRequests: (request) => ipcRenderer.invoke(IPC.LIST_MULTISIG_REQUESTS, request),
  importMultisigRequest: (request) => ipcRenderer.invoke(IPC.IMPORT_MULTISIG_REQUEST, request),
  deleteMultisigRequest: (request) => ipcRenderer.invoke(IPC.DELETE_MULTISIG_REQUEST, request),
  deriveMultisigLink: (request) => ipcRenderer.invoke(IPC.DERIVE_MULTISIG_LINK, request),
  createMultisigRequest: (request) => ipcRenderer.invoke(IPC.CREATE_MULTISIG_REQUEST, request),
  copyMultisigRequest: (request) => ipcRenderer.invoke(IPC.COPY_MULTISIG_REQUEST, request),
  exportMultisigRequest: (request) => ipcRenderer.invoke(IPC.EXPORT_MULTISIG_REQUEST, request),
  copyMultisigSignCommand: (request) => ipcRenderer.invoke(IPC.COPY_MULTISIG_SIGN_COMMAND, request),
  importMultisigResponse: (request) => ipcRenderer.invoke(IPC.IMPORT_MULTISIG_RESPONSE, request),
  prepareMultisigCommit: (request) => ipcRenderer.invoke(IPC.PREPARE_MULTISIG_COMMIT, request),

  // Diagnostics
  getDiagnostics: () => ipcRenderer.invoke(IPC.GET_DIAGNOSTICS),
  exportDiagnostics: () => ipcRenderer.invoke(IPC.EXPORT_DIAGNOSTICS),

  // Guided Ecosystem Tool Wizard
  listTools: (request) => ipcRenderer.invoke(IPC.LIST_TOOLS, request),
  selectDirectory: () => ipcRenderer.invoke(IPC.SELECT_DIRECTORY),
  selectFile: () => ipcRenderer.invoke(IPC.SELECT_FILE),
  runTool: (request) => ipcRenderer.invoke(IPC.RUN_TOOL, request),
  cancelTool: (request) => ipcRenderer.invoke(IPC.CANCEL_TOOL, request),

  // Push Streams
  onProcessEvent(listener) {
    if (typeof listener !== "function") {
      throw new TypeError("Process event listener must be a function");
    }
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on(IPC.PROCESS_EVENT, wrapped);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      ipcRenderer.removeListener(IPC.PROCESS_EVENT, wrapped);
    };
  },

  onDomainEvent(listener) {
    if (typeof listener !== "function") {
      throw new TypeError("Domain event listener must be a function");
    }
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on(IPC.DOMAIN_EVENT, wrapped);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      ipcRenderer.removeListener(IPC.DOMAIN_EVENT, wrapped);
    };
  },
});

contextBridge.exposeInMainWorld("pyrus", api);

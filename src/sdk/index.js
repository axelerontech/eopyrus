"use strict";

/**
 * Eopyrus (Eye of Pyrus) SDK — Electron-free, cross-platform programmatic SDK
 * for the Pear, Hyper, and Bare ecosystem (toolchain discovery, capability
 * probing, version-tolerant NDJSON transport, normalizers, terminal launcher,
 * and headless DevOps/network/inspection/multisig services).
 *
 * Designed so the Eopyrus Electron GUI, future CLIs, CI runners, and agents
 * share one rock-solid core with zero Electron runtime dependencies.
 */

const {
  CAPABILITIES,
  MIN_STRUCTURED_PEAR_VERSION,
  atLeast,
  compareSemver,
  parseSemver,
} = require("../shared/runtime-contracts");
const {
  ECOSYSTEM_TOOLS,
  buildToolArgv,
  getEcosystemTools,
  getTool,
  getToolCommand,
  isCommandDestructive,
  isCommandInteractive,
} = require("../shared/tool-manifests");
const {
  LINK_KINDS,
  RELEASE_LINE_KINDS,
  RISK_LEVELS,
  TRUST_MODES,
} = require("../shared/domain-contracts");
const locator = require("../main/toolchain/locator");
const capabilities = require("../main/toolchain/capabilities");
const { RuntimeProfileStore } = require("../main/toolchain/profiles");
const terminalLauncher = require("../main/toolchain/terminal-launcher");
const pearLink = require("../main/pear/link");
const ndjson = require("../main/pear/ndjson");
const normalizers = require("../main/pear/normalizers");
const runner = require("../main/pear/runner");
const { JsonStore } = require("../main/storage/json-store");
const { SemanticTaskScheduler } = require("../main/operations/task-scheduler");
const { createOperationsCenter } = require("../main/operations-center");
const { discoverProject, computeDirectoryFingerprint } = require("../main/projects/project-service");
const { discoverOsApplications, inspectAppResources } = require("../main/services/applications-service");

/**
 * Create a headless Pear* SDK client usable from plain Node scripts, CLIs,
 * or wrapped with native UI adapters inside Electron.
 */
function createPearClient(options = {}) {
  const ops = createOperationsCenter({
    dataDir: options.dataDir || null,
    dialog: options.dialog || null,
    electronShell: options.shell || null,
    clipboard: options.clipboard || null,
    secureConfirm: options.confirm || null,
    processManager: options.processManager || null,
    emitDomainEvent: options.onEvent || (() => {}),
    runPearImpl: options.runPearImpl || null,
    startServiceImpl: options.startServiceImpl || null,
    openTerminalImpl: options.openTerminalImpl || terminalLauncher.openPearTerminal,
    now: options.now || Date.now,
  });

  return Object.freeze({
    runtime: Object.freeze({
      get: () => ops.GET_RUNTIME(),
      refresh: () => ops.REFRESH_TOOLCHAIN(),
      openTerminal: (req) => ops.OPEN_TERMINAL(req),
    }),
    projects: Object.freeze({
      list: () => ops.LIST_PROJECTS(),
      add: (directory) => ops.ADD_PROJECT({ directory }),
      refresh: (projectId) => ops.REFRESH_PROJECT({ projectId }),
      remove: (projectId) => ops.REMOVE_PROJECT({ projectId }),
      prepareEdit: (req) => ops.PREPARE_PROJECT_EDIT(req),
      build: (req) => ops.BUILD_PROJECT(req),
      make: (req) => ops.MAKE_PROJECT(req),
    }),
    releases: Object.freeze({
      listLines: (projectId) => ops.LIST_RELEASE_LINES({ projectId }),
      createLine: (req) => ops.CREATE_RELEASE_LINE(req),
      updateLine: (id, patch) => ops.UPDATE_RELEASE_LINE({ id, patch }),
      removeLine: (id) => ops.REMOVE_RELEASE_LINE({ id }),
      prepareStage: (req) => ops.PREPARE_STAGE(req),
      prepareProvision: (req) => ops.PREPARE_PROVISION(req),
    }),
    proposals: Object.freeze({
      confirm: (token) => ops.CONFIRM_PROPOSAL({ token }),
      reject: (token) => ops.REJECT_PROPOSAL({ token }),
    }),
    network: Object.freeze({
      identities: (req) => ops.GET_IDENTITIES(req),
      listSeeds: () => ops.LIST_SEEDS(),
      startSeed: (req) => ops.START_SEED(req),
      stopSeed: (id) => ops.STOP_SEED({ id }),
      restoreSeed: (id) => ops.RESTORE_SEED({ id }),
      listInfra: () => ops.LIST_INFRA_SERVICES(),
      startBlindPeer: (req) => ops.START_BLIND_PEER(req),
      requestBlindPeer: (req) => ops.REQUEST_BLIND_PEER(req),
      startBlindRelay: (req) => ops.START_BLIND_RELAY(req),
      stopInfra: (id) => ops.STOP_INFRA_SERVICE({ id }),
    }),
    applications: Object.freeze({
      list: () => ops.LIST_APPLICATIONS(),
      inspectLink: (req) => ops.INSPECT_LINK(req),
      listContent: (req) => ops.LIST_CONTENT(req),
      exportContent: (req) => ops.EXPORT_CONTENT(req),
      prepareInstall: (req) => ops.PREPARE_INSTALL(req),
      prepareReset: (req) => ops.PREPARE_APPLICATION_RESET(req),
      confirmReset: (token) => ops.CONFIRM_APPLICATION_RESET({ token }),
    }),
    multisig: Object.freeze({
      list: (projectId) => ops.LIST_MULTISIG_REQUESTS({ projectId }),
      deriveLink: (req) => ops.DERIVE_MULTISIG_LINK(req),
      createRequest: (req) => ops.CREATE_MULTISIG_REQUEST(req),
      importRequest: (req) => ops.IMPORT_MULTISIG_REQUEST(req),
      deleteRequest: (id) => ops.DELETE_MULTISIG_REQUEST({ id }),
      importResponse: (requestId, response) => ops.IMPORT_MULTISIG_RESPONSE({ requestId, response }),
      prepareCommit: (requestId) => ops.PREPARE_MULTISIG_COMMIT({ requestId }),
    }),
    diagnostics: Object.freeze({
      collect: () => ops.GET_DIAGNOSTICS(),
    }),
    operations: Object.freeze({
      list: () => ops.LIST_OPERATIONS(),
      cancel: (id) => ops.CANCEL_OPERATION({ id }),
    }),
    isBusy: () => ops.isBusy(),
    shutdown: () => ops.shutdown(),
  });
}

module.exports = {
  // High-level headless client
  createPearClient,
  // Contracts & Manifests
  CAPABILITIES,
  ECOSYSTEM_TOOLS,
  LINK_KINDS,
  MIN_STRUCTURED_PEAR_VERSION,
  RELEASE_LINE_KINDS,
  RISK_LEVELS,
  TRUST_MODES,
  atLeast,
  buildToolArgv,
  compareSemver,
  getEcosystemTools,
  getTool,
  getToolCommand,
  isCommandDestructive,
  isCommandInteractive,
  parseSemver,
  // Toolchain & Profiles
  RuntimeProfileStore,
  capabilities,
  locator,
  terminalLauncher,
  // Protocol & Parsing
  ndjson,
  normalizers,
  pearLink,
  runner,
  // Discovery & Storage primitives
  JsonStore,
  SemanticTaskScheduler,
  computeDirectoryFingerprint,
  discoverOsApplications,
  discoverProject,
  inspectAppResources,
};

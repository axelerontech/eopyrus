"use strict";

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

  // Network & Infra Services (Seeds, Blind Peers, Blind Relays, Identities)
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

const REQUEST_CHANNELS = Object.freeze(
  Object.keys(IPC).filter((key) => !["PROCESS_EVENT", "DOMAIN_EVENT", "SMOKE_READY"].includes(key)),
);

module.exports = {
  IPC,
  OPERATIONS_IPC: IPC,
  REQUEST_CHANNELS,
};

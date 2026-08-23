"use strict";

const { IPC } = require("./ipc-contracts");

const LIMITS = Object.freeze({
  MAX_ARGUMENT_LENGTH: 4096,
  MAX_ARGUMENTS: 64,
  MAX_TOTAL_ARGUMENT_LENGTH: 32768,
  MAX_OUTPUT_BYTES: 64 * 1024 * 1024,
  MAX_CONCURRENT_RUNS: 1,
});

const PROCESS_EVENT_TYPES = Object.freeze([
  "started",
  "stdout",
  "stderr",
  "structured",
  "exited",
  "cancelled",
  "error",
]);

module.exports = { IPC, LIMITS, PROCESS_EVENT_TYPES };

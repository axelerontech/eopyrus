"use strict";

const OPERATION_CLASSES = Object.freeze(["query", "mutation", "background-seed"]);
const OPERATION_STATES = Object.freeze(["queued", "starting", "running", "awaiting-confirmation", "stopping", "succeeded", "failed", "cancelled", "interrupted", "unknown"]);
const TERMINAL_OPERATION_STATES = Object.freeze(["succeeded", "failed", "cancelled", "interrupted"]);
const OPERATION_EVENT_TYPES = Object.freeze(["state", "pear-event", "stdout", "stderr", "warning", "result"]);
const OPERATION_LIMITS = Object.freeze({
  MAX_QUERIES: 4,
  MAX_MUTATIONS: 1,
  MAX_SEEDS: 4,
  MAX_EVENT_BYTES: 64 * 1024,
  MAX_EVENTS_PER_OPERATION: 250_000,
  MAX_NDJSON_LINE_BYTES: 1024 * 1024,
  MAX_PROPOSAL_AGE_MS: 10 * 60 * 1000,
});

function canTransition(from, to) {
  const transitions = {
    queued: ["starting", "cancelled"],
    starting: ["running", "failed", "cancelled", "interrupted"],
    running: ["awaiting-confirmation", "stopping", "succeeded", "failed", "cancelled", "interrupted"],
    "awaiting-confirmation": ["running", "stopping", "cancelled", "failed"],
    stopping: ["cancelled", "failed", "interrupted"],
    unknown: ["interrupted"],
  };
  return Boolean(transitions[from] && transitions[from].includes(to));
}

module.exports = {
  OPERATION_CLASSES,
  OPERATION_EVENT_TYPES,
  OPERATION_LIMITS,
  OPERATION_STATES,
  TERMINAL_OPERATION_STATES,
  canTransition,
};

"use strict";

const { isCancelledError } = require("../operations/task-scheduler");

const MAX_RETAINED_OPERATIONS = 100;

class OperationsLog {
  constructor({ store, scheduler, emitEvent = () => {}, now = Date.now } = {}) {
    this.store = store;
    this.scheduler = scheduler;
    this.emitEvent = emitEvent;
    this.now = now;
    this.records = new Map();
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    this.initialized = true;
    if (!this.store) return;
    const saved = await this.store.list("op:");
    for (const item of saved) {
      if (!item || typeof item !== "object" || !item.id) continue;
      if (item.state === "running" || item.state === "starting" || item.state === "queued") {
        const interrupted = {
          ...item,
          state: "interrupted",
          endedAt: this.now(),
          error: item.error || "Interrupted when Eopyrus previously closed.",
        };
        this.records.set(interrupted.id, interrupted);
        await this.store.put(`op:${interrupted.id}`, interrupted);
      } else {
        this.records.set(item.id, item);
      }
    }
  }

  async #persist(record) {
    this.records.set(record.id, record);
    if (this.records.size > MAX_RETAINED_OPERATIONS) {
      const sorted = [...this.records.values()].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
      const overflow = sorted.slice(0, this.records.size - MAX_RETAINED_OPERATIONS);
      for (const old of overflow) {
        if (old.state === "running" || old.state === "queued") continue;
        this.records.delete(old.id);
        if (this.store) await this.store.remove(`op:${old.id}`).catch(() => {});
      }
    }
    if (this.store) {
      await this.store.put(`op:${record.id}`, record).catch(() => {});
    }
    this.emitEvent({ type: "operation", operation: record });
  }

  async run({ kind, label, operationClass = "query", target = null }, fn) {
    await this.init();
    const task = this.scheduler.schedule(kind, operationClass, async (signal, id) => {
      const startedAt = this.now();
      const runningRecord = {
        id,
        kind,
        label: label || kind,
        operationClass,
        target,
        state: "running",
        startedAt,
        endedAt: null,
        error: null,
        summary: null,
      };
      await this.#persist(runningRecord);

      try {
        const result = await fn({ signal, operationId: id });
        const finished = {
          ...runningRecord,
          state: "succeeded",
          endedAt: this.now(),
          summary: result && typeof result.summary === "string" ? result.summary : null,
        };
        await this.#persist(finished);
        return result;
      } catch (error) {
        const cancelled = signal.aborted || isCancelledError(error);
        const failed = {
          ...runningRecord,
          state: cancelled ? "cancelled" : "failed",
          endedAt: this.now(),
          error: cancelled ? "Cancelled by user" : String((error && error.message) || error || "Operation failed").slice(0, 1024),
        };
        await this.#persist(failed);
        throw error;
      }
    });

    return task.promise;
  }

  async list() {
    await this.init();
    return [...this.records.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  }

  async cancel(id) {
    if (typeof id !== "string" || !id) return false;
    return this.scheduler.cancel(id);
  }
}

module.exports = { MAX_RETAINED_OPERATIONS, OperationsLog };

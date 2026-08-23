"use strict";

const { randomUUID } = require("node:crypto");
const { OPERATION_LIMITS } = require("../../shared/operation-contracts");

const TASK_LANE_LIMITS = Object.freeze({
  query: OPERATION_LIMITS.MAX_QUERIES,
  mutation: OPERATION_LIMITS.MAX_MUTATIONS,
  "background-seed": OPERATION_LIMITS.MAX_SEEDS,
});

const DEFAULT_MAX_QUEUED = 64;

function createCancelledError(message = "Operation cancelled") {
  const error = new Error(message);
  error.name = "AbortError";
  error.code = "OPERATION_CANCELLED";
  return error;
}

function isCancelledError(error) {
  if (!error) return false;
  return (
    error.name === "AbortError"
    || error.code === "ABORT_ERR"
    || error.code === "OPERATION_CANCELLED"
  );
}

class SemanticTaskScheduler {
  constructor({ createId = randomUUID, limits = TASK_LANE_LIMITS, maxQueued = DEFAULT_MAX_QUEUED } = {}) {
    this.createId = createId;
    this.limits = { ...TASK_LANE_LIMITS, ...limits };
    this.maxQueued = maxQueued;
    this.active = new Map(Object.keys(this.limits).map((key) => [key, new Map()]));
    this.queue = [];
    this.closed = false;
  }

  schedule(kind, operationClass, execute) {
    if (this.closed) {
      throw new Error("Operation scheduler is shutting down");
    }
    if (!Object.hasOwn(this.limits, operationClass) || typeof execute !== "function") {
      throw new TypeError("Invalid semantic task");
    }
    if (this.queue.length >= this.maxQueued) {
      throw new RangeError("Too many queued operations; wait for active tasks to finish");
    }

    const id = this.createId();
    const controller = new AbortController();
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });

    this.queue.push({
      id,
      kind,
      operationClass,
      execute,
      controller,
      resolve,
      reject,
      promise,
      state: "queued",
      outcome: null,
    });
    this.#drain();
    return Object.freeze({ id, promise });
  }

  list() {
    const running = [...this.active.values()].flatMap((lane) => [...lane.values()]);
    return running.concat(this.queue).map(({ id, kind, operationClass, state }) => ({
      id,
      kind,
      operationClass,
      state,
    }));
  }

  async cancel(id) {
    const index = this.queue.findIndex((task) => task.id === id);
    if (index >= 0) {
      const [task] = this.queue.splice(index, 1);
      task.state = "cancelled";
      task.outcome = "cancelled";
      task.controller.abort(createCancelledError("Operation cancelled"));
      task.reject(createCancelledError("Operation cancelled"));
      try {
        await task.promise;
      } catch {
        // Expected cancellation rejection.
      }
      return true;
    }

    for (const lane of this.active.values()) {
      const task = lane.get(id);
      if (task) {
        task.state = "stopping";
        task.controller.abort(createCancelledError("Operation cancelled"));
        try {
          await task.promise;
        } catch {
          // Expected cancellation or error settlement.
        }
        return task.outcome === "cancelled";
      }
    }
    return false;
  }

  async shutdown() {
    this.closed = true;
    for (const task of this.queue.splice(0)) {
      const error = createCancelledError("Operation interrupted");
      task.state = "cancelled";
      task.outcome = "cancelled";
      task.controller.abort(error);
      task.reject(error);
    }
    for (const lane of this.active.values()) {
      for (const task of lane.values()) {
        task.controller.abort(createCancelledError("Operation interrupted"));
      }
    }
    await Promise.allSettled(
      [...this.active.values()].flatMap((lane) => [...lane.values()].map((task) => task.promise)),
    );
    return this.list().length === 0;
  }

  #drain() {
    for (let index = 0; index < this.queue.length;) {
      const task = this.queue[index];
      const lane = this.active.get(task.operationClass);
      if (lane.size >= this.limits[task.operationClass]) {
        index += 1;
        continue;
      }

      this.queue.splice(index, 1);
      lane.set(task.id, task);
      task.state = "running";

      Promise.resolve()
        .then(() => task.execute(task.controller.signal, task.id))
        .then(
          (value) => {
            task.outcome = task.controller.signal.aborted ? "completed-after-cancel" : "succeeded";
            task.resolve(value);
          },
          (error) => {
            task.outcome =
              task.controller.signal.aborted && (isCancelledError(error) || /cancel|abort/iu.test(String(error && error.message)))
                ? "cancelled"
                : "failed";
            task.reject(error);
          },
        )
        .finally(() => {
          task.state = "finished";
          lane.delete(task.id);
          this.#drain();
        });
    }
  }
}

module.exports = {
  SemanticTaskScheduler,
  TASK_LANE_LIMITS,
  createCancelledError,
  isCancelledError,
};

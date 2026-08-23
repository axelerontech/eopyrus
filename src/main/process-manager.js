"use strict";

const path = require("node:path");
const { randomUUID } = require("node:crypto");
const {
  containedSpawnFactory,
  hasExited,
  spawnTreeOptions,
  taskkillExecutable,
  terminateProcessTree,
  terminateWindowsProcessTree,
  waitForClose,
} = require("./contained-spawn");
const { LIMITS } = require("../shared/contracts");
const { sanitizedEnvironment } = require("./environment");
const { OutputSanitizer } = require("./output-sanitizer");
const { PearNDJSONParser } = require("./pear/ndjson");

const spawn = containedSpawnFactory();

class ProcessManager {
  constructor(sendEvent) {
    this.sendEvent = sendEvent;
    this.active = null;
  }

  isBusy() {
    return this.active !== null;
  }

  start(executable, argv, cwd, options = {}) {
    if (this.active) throw new Error("A tool command is already running");
    if (!path.isAbsolute(executable)) throw new Error("Executable path is unavailable");
    if (!path.isAbsolute(cwd)) throw new Error("A working directory is required");

    const runId = randomUUID();
    const parseJson = Boolean(options.parseJson);
    const env = sanitizedEnvironment(process.env, {
      overrides: options.envOverrides,
      prependPath: options.prependPath,
    });

    let child;
    try {
      child = spawn(
        executable,
        argv,
        spawnTreeOptions({
          cwd,
          env,
          stdio: ["ignore", "pipe", "pipe"],
        }),
      );
    } catch {
      throw new Error("Could not start the requested tool");
    }

    const run = {
      id: runId,
      child,
      outputBytes: 0,
      stdout: new OutputSanitizer(),
      stderr: new OutputSanitizer(),
      ndjson: parseJson ? new PearNDJSONParser() : null,
      cancelling: false,
      termination: null,
    };
    this.active = run;

    child.stdout.on("data", (chunk) => this.#output(run, "stdout", chunk));
    child.stderr.on("data", (chunk) => this.#output(run, "stderr", chunk));
    child.once("spawn", () => this.#emit(run, { type: "started" }));
    child.once("error", () => {
      this.#emit(run, { type: "error", message: "Process failed to run" });
    });
    child.once("close", (code, signal) => {
      const stdoutTail = run.stdout.end();
      const stderrTail = run.stderr.end();
      if (stdoutTail) this.#emit(run, { type: "stdout", data: stdoutTail });
      if (stderrTail) this.#emit(run, { type: "stderr", data: stderrTail });
      if (run.ndjson) {
        try {
          for (const event of run.ndjson.finish()) {
            this.#emit(run, { type: "structured", event });
          }
        } catch {
          // Non-JSON or partial JSON lines stay visible in raw stdout.
        }
      }
      this.#emit(run, {
        type: "exited",
        code: Number.isInteger(code) ? code : null,
        signal: typeof signal === "string" ? signal : null,
      });
      if (this.active === run) this.active = null;
    });

    return runId;
  }

  async cancel(runId) {
    const run = this.active;
    if (!run || run.id !== runId) return false;
    if (!run.cancelling) {
      run.cancelling = true;
      this.#emit(run, { type: "cancelled" });
    }
    return this.#terminate(run);
  }

  async shutdown() {
    if (!this.active) return true;
    return this.cancel(this.active.id);
  }

  #output(run, type, chunk) {
    if (this.active !== run || run.cancelling) return;
    const remaining = LIMITS.MAX_OUTPUT_BYTES - run.outputBytes;
    if (remaining <= 0) return;

    const accepted = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
    run.outputBytes += accepted.length;
    const clean = run[type].write(accepted);
    if (clean) this.#emit(run, { type, data: clean });

    if (type === "stdout" && run.ndjson) {
      try {
        for (const event of run.ndjson.feed(accepted)) {
          this.#emit(run, { type: "structured", event });
        }
      } catch {
        // Disable structured parsing if stdout is not NDJSON; keep raw text flowing.
        run.ndjson = null;
      }
    }

    if (chunk.length > remaining || run.outputBytes >= LIMITS.MAX_OUTPUT_BYTES) {
      this.#emit(run, { type: "error", message: "Process output exceeded the safety limit" });
      run.cancelling = true;
      void this.#terminate(run);
    }
  }

  #emit(run, event) {
    this.sendEvent(Object.freeze({ runId: run.id, ...event }));
  }

  #terminate(run) {
    if (run.termination) return run.termination;
    run.termination = terminateProcessTree(run.child);
    return run.termination;
  }
}

module.exports = {
  ProcessManager,
  hasExited,
  sanitizedEnvironment,
  taskkillExecutable,
  terminateWindowsProcessTree,
  waitForClose,
};

"use strict";

const os = require("node:os");
const path = require("node:path");
const { containedSpawnFactory, spawnTreeOptions, terminateProcessTree } = require("../contained-spawn");
const { sanitizedEnvironment } = require("../environment");
const { OutputSanitizer } = require("../output-sanitizer");
const { createCancelledError } = require("../operations/task-scheduler");
const { PearNDJSONParser } = require("./ndjson");
const { extractStructuredError } = require("./normalizers");

const spawn = containedSpawnFactory();

const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
const MAX_STDERR_TAIL = 32 * 1024;
const MAX_STDOUT_TAIL = 256 * 1024;
const MAX_EVENTS_PER_CALL = 100_000;

class PearCommandError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "PearCommandError";
    this.code = code;
    this.exitCode = details.exitCode ?? null;
    this.stderr = details.stderr || "";
    this.events = details.events || [];
  }
}

function appendRolling(current, chunk, maxLength) {
  const combined = current + chunk;
  return combined.length > maxLength ? combined.slice(-maxLength) : combined;
}

/**
 * Execute a one-shot Pear command expecting structured NDJSON on stdout.
 */
function runPearJson({
  executable,
  argv,
  cwd = os.homedir(),
  timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
  signal = null,
  envOverrides = null,
  prependPath = [],
  onEvent = null,
  allowNonZeroWithEvents = false,
  spawnImpl = spawn,
} = {}) {
  if (typeof executable !== "string" || !path.isAbsolute(executable)) {
    return Promise.reject(new PearCommandError("PEAR_UNAVAILABLE", "Pear executable is unavailable"));
  }
  if (signal && signal.aborted) {
    return Promise.reject(createCancelledError("Operation cancelled"));
  }

  return new Promise((resolve, reject) => {
    const parser = new PearNDJSONParser();
    const stderrSanitizer = new OutputSanitizer();
    const stdoutSanitizer = new OutputSanitizer();
    const events = [];
    let stderrTail = "";
    let stdoutTail = "";
    let parseError = null;
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let timer = null;

    let child;
    try {
      child = spawnImpl(
        executable,
        argv,
        spawnTreeOptions({
          cwd,
          env: sanitizedEnvironment(process.env, {
            overrides: envOverrides,
            prependPath,
          }),
          stdio: ["ignore", "pipe", "pipe"],
        }),
      );
    } catch (error) {
      reject(new PearCommandError("SPAWN_FAILED", `Failed to start Pear: ${error.message}`));
      return;
    }

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const finishReject = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const onAbort = () => {
      aborted = true;
      void terminateProcessTree(child).finally(() => {
        finishReject(createCancelledError("Operation cancelled"));
      });
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    if (Number.isSafeInteger(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        void terminateProcessTree(child).finally(() => {
          finishReject(
            new PearCommandError("COMMAND_TIMEOUT", `Pear command timed out after ${Math.round(timeoutMs / 1000)}s`, {
              stderr: stderrTail,
              events,
            }),
          );
        });
      }, timeoutMs);
      timer.unref();
    }

    child.stdout.on("data", (chunk) => {
      stdoutTail = appendRolling(stdoutTail, stdoutSanitizer.write(chunk), MAX_STDOUT_TAIL);
      if (parseError) return;
      try {
        const parsed = parser.feed(chunk);
        for (const event of parsed) {
          if (events.length < MAX_EVENTS_PER_CALL) events.push(event);
          if (onEvent) onEvent(event);
        }
      } catch (error) {
        parseError = error;
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrTail = appendRolling(stderrTail, stderrSanitizer.write(chunk), MAX_STDERR_TAIL);
    });

    child.once("error", (error) => {
      finishReject(
        new PearCommandError("PROCESS_ERROR", `Pear process error: ${error.message}`, {
          stderr: stderrTail,
          events,
        }),
      );
    });

    child.once("close", (code) => {
      stdoutTail = appendRolling(stdoutTail, stdoutSanitizer.end(), MAX_STDOUT_TAIL);
      stderrTail = appendRolling(stderrTail, stderrSanitizer.end(), MAX_STDERR_TAIL);

      if (aborted || timedOut) return;

      if (!parseError) {
        try {
          const tailEvents = parser.finish();
          for (const event of tailEvents) {
            if (events.length < MAX_EVENTS_PER_CALL) events.push(event);
            if (onEvent) onEvent(event);
          }
        } catch (error) {
          parseError = error;
        }
      }

      const structuredError = extractStructuredError(events);
      if (structuredError) {
        finishReject(
          new PearCommandError(structuredError.code, structuredError.message, {
            exitCode: code,
            stderr: stderrTail,
            events,
          }),
        );
        return;
      }

      if (code !== 0 && !(allowNonZeroWithEvents && events.length > 0)) {
        const detail = stderrTail.trim() || stdoutTail.trim() || `Pear exited with code ${code}`;
        finishReject(
          new PearCommandError("NON_ZERO_EXIT", detail.slice(0, 2048), {
            exitCode: code,
            stderr: stderrTail,
            events,
          }),
        );
        return;
      }

      if (parseError && events.length === 0) {
        finishReject(
          new PearCommandError(parseError.code || "NDJSON_PARSE_ERROR", parseError.message, {
            exitCode: code,
            stderr: stderrTail,
            events,
          }),
        );
        return;
      }

      finishResolve({
        exitCode: code,
        events,
        stdout: stdoutTail,
        stderr: stderrTail,
      });
    });
  });
}

/**
 * Start a long-running managed Pear background service (seed, blind-peer, blind-relay).
 * Uses rolling parser windows and bounded stderr so services can run for days safely.
 */
function startPearService({
  executable,
  argv,
  cwd = os.homedir(),
  envOverrides = null,
  prependPath = [],
  onEvent = null,
  onStderr = null,
  onExit = null,
  spawnImpl = spawn,
} = {}) {
  if (typeof executable !== "string" || !path.isAbsolute(executable)) {
    throw new PearCommandError("PEAR_UNAVAILABLE", "Pear executable is unavailable");
  }

  const parser = new PearNDJSONParser();
  const stderrSanitizer = new OutputSanitizer();
  const stdoutSanitizer = new OutputSanitizer();
  let stopping = false;
  let exited = false;
  let stopPromise = null;

  const child = spawnImpl(
    executable,
    argv,
    spawnTreeOptions({
      cwd,
      env: sanitizedEnvironment(process.env, {
        overrides: envOverrides,
        prependPath,
      }),
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );

  child.stdout.on("data", (chunk) => {
    let parsedAny = false;
    try {
      const events = parser.feed(chunk);
      for (const event of events) {
        parsedAny = true;
        if (onEvent) onEvent(event);
      }
      // Keep long-running daemon parser window bounded indefinitely.
      if (parser.eventCount > 10_000 || parser.totalBytes > 8 * 1024 * 1024) {
        parser.resetWindow();
      }
    } catch {
      // Fallback: emit plain line as a synthetic status event if daemon logs non-JSON text.
      const text = stdoutSanitizer.write(chunk).trim();
      if (text && onEvent && !parsedAny) {
        onEvent({ cmd: argv[0] || "service", tag: "status", data: { message: text }, known: true });
      }
    }
  });

  child.stderr.on("data", (chunk) => {
    const clean = stderrSanitizer.write(chunk);
    if (clean && onStderr) onStderr(clean);
  });

  child.once("error", (error) => {
    if (exited) return;
    exited = true;
    if (onExit) onExit({ code: null, signal: null, error: error.message, stopping });
  });

  child.once("close", (code, signal) => {
    if (exited) return;
    exited = true;
    const stderrTail = stderrSanitizer.end();
    if (stderrTail && onStderr) onStderr(stderrTail);
    if (onExit) {
      onExit({
        code: Number.isInteger(code) ? code : null,
        signal: typeof signal === "string" ? signal : null,
        error: null,
        stopping,
      });
    }
  });

  return {
    pid: child.pid || null,
    isRunning: () => !exited,
    stop: () => {
      if (stopPromise) return stopPromise;
      stopping = true;
      stopPromise = terminateProcessTree(child);
      return stopPromise;
    },
  };
}

module.exports = {
  DEFAULT_COMMAND_TIMEOUT_MS,
  PearCommandError,
  runPearJson,
  startPearService,
};

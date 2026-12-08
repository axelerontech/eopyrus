"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn: nodeSpawn } = require("node:child_process");
const { sanitizedEnvironment } = require("./environment");

const TERMINATION_GRACE_MS = 1_500;
const TASKKILL_TIMEOUT_MS = 5_000;

const uncleanProcessTrees = new Map();

function validPid(pid) {
  return Number.isSafeInteger(pid) && pid > 0;
}

function hasExited(child) {
  return (
    Number.isInteger(child && child.pyrusExitCode)
    || Number.isInteger(child && child.exitCode)
    || typeof (child && child.signalCode) === "string"
  );
}

function waitForClose(child, timeoutMs = TERMINATION_GRACE_MS) {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.removeListener("close", onClose);
      resolve(false);
    }, timeoutMs);
    timer.unref();
    const onClose = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once("close", onClose);
  });
}

function taskkillExecutable(environment = process.env) {
  const root =
    environment.SystemRoot
    || environment.SYSTEMROOT
    || environment.windir
    || environment.WINDIR;
  if (typeof root !== "string" || !path.win32.isAbsolute(root) || root.includes("\0")) {
    return null;
  }
  const executable = path.win32.resolve(root, "System32", "taskkill.exe");
  return path.win32.isAbsolute(executable) ? executable : null;
}

function terminateWindowsProcessTree(
  pid,
  environment = process.env,
  timeoutMs = TASKKILL_TIMEOUT_MS,
) {
  return new Promise((resolve) => {
    if (!validPid(pid)) {
      resolve(false);
      return;
    }
    const executable = taskkillExecutable(environment);
    if (!executable || !fs.existsSync(executable)) {
      resolve(false);
      return;
    }

    let killer;
    let settled = false;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    try {
      // Spawn taskkill directly (never via containedSpawn) so termination
      // cannot fail or recurse when Electron's utilityProcess is absent.
      killer = nodeSpawn(executable, ["/PID", String(pid), "/T", "/F"], {
        shell: false,
        windowsHide: true,
        stdio: "ignore",
        env: sanitizedEnvironment(environment),
      });
    } catch {
      finish(false);
      return;
    }

    killer.once("error", () => finish(false));
    killer.once("close", (code) => finish(code === 0));
    timer = setTimeout(() => {
      try {
        killer.kill();
      } catch {
        // Ignore cleanup kill errors.
      }
      finish(false);
    }, timeoutMs);
    timer.unref();
  });
}

function spawnTreeOptions(options = {}, platform = process.platform) {
  return {
    ...options,
    shell: false,
    windowsHide: true,
    detached: platform !== "win32",
  };
}

function supervisedWindowsSpawn(executable, argv, options) {
  let utilityProcess = null;
  try {
    ({ utilityProcess } = require("electron"));
  } catch {
    utilityProcess = null;
  }
  if (!utilityProcess || typeof utilityProcess.fork !== "function") {
    return null;
  }

  const child = utilityProcess.fork(path.join(__dirname, "windows-supervisor.js"), [], {
    serviceName: "Eopyrus process supervisor",
    stdio: "pipe",
  });

  let job = null;
  let assigned = false;
  let exitCode = null;
  let targetPid = null;
  let killedExplicitly = false;
  let closeEmitted = false;
  let stdoutEnded = !child.stdout;
  let stderrEnded = !child.stderr;
  let exited = false;
  const originalKill = child.kill.bind(child);

  const emitCloseWhenDrained = () => {
    if (closeEmitted || !exited || !stdoutEnded || !stderrEnded) return;
    closeEmitted = true;
    child.emit("close", exitCode, null);
  };

  if (child.stdout) {
    child.stdout.once("end", () => {
      stdoutEnded = true;
      emitCloseWhenDrained();
    });
  }
  if (child.stderr) {
    child.stderr.once("end", () => {
      stderrEnded = true;
      emitCloseWhenDrained();
    });
  }

  Object.defineProperties(child, {
    pyrusWindowsJob: { configurable: false, enumerable: false, get: () => job },
    pyrusExitCode: { configurable: false, enumerable: false, get: () => exitCode },
    pyrusTargetPid: { configurable: false, enumerable: false, get: () => targetPid },
  });

  child.on("message", (message) => {
    if (
      message
      && message.type === "target-started"
      && Number.isSafeInteger(message.pid)
      && message.pid > 0
    ) {
      targetPid = message.pid;
    }
  });

  child.kill = (signal) => {
    killedExplicitly = true;
    if (job && !job.closed) return job.close();
    return originalKill(signal);
  };

  child.once("spawn", () => {
    try {
      job = require("./windows-job").attachWindowsJob(child.pid);
      assigned = true;
      child.postMessage({
        executable,
        argv,
        options: { shell: false, cwd: options.cwd, env: options.env },
      });
    } catch (error) {
      originalKill();
      child.emit("error", error);
    }
  });

  child.once("exit", (code) => {
    exitCode = Number.isInteger(code) ? code : 1;
    exited = true;
    if (job && !job.closed) {
      if (!killedExplicitly && exitCode === 0 && typeof job.release === "function") {
        job.release();
      } else {
        job.close();
      }
    }
    // Wait briefly for piped stdout/stderr to finish draining before emitting close.
    const drainTimeout = setTimeout(() => {
      stdoutEnded = true;
      stderrEnded = true;
      emitCloseWhenDrained();
    }, 250);
    drainTimeout.unref();
    emitCloseWhenDrained();
  });

  child.once("error", () => {
    if (!assigned) originalKill();
  });

  return child;
}

function containedSpawn(
  executable,
  argv,
  options = {},
  { platform = process.platform, spawn = nodeSpawn, attachJob } = {},
) {
  if (!options || options.shell !== false) {
    throw new TypeError("Contained processes require shell: false");
  }

  if (
    platform === "win32"
    && process.platform === "win32"
    && spawn === nodeSpawn
    && typeof attachJob !== "function"
  ) {
    const supervised = supervisedWindowsSpawn(executable, argv, options);
    if (supervised) return supervised;
  }

  const child = spawn(executable, argv, { ...options, shell: false });
  if (platform !== "win32" || (process.platform !== "win32" && typeof attachJob !== "function")) {
    return child;
  }

  let job;
  let killedExplicitly = false;
  const originalKill = typeof child.kill === "function" ? child.kill.bind(child) : null;

  try {
    const attach = attachJob || require("./windows-job").attachWindowsJob;
    job = attach(child.pid);
    Object.defineProperty(child, "pyrusWindowsJob", {
      configurable: false,
      enumerable: false,
      writable: false,
      value: job,
    });
    if (originalKill) {
      child.kill = (signal) => {
        killedExplicitly = true;
        if (job && !job.closed) return job.close();
        return originalKill(signal);
      };
    }
    child.once("close", (code) => {
      if (!job || job.closed) return;
      if (!killedExplicitly && code === 0 && typeof job.release === "function") {
        job.release();
      } else {
        job.close();
      }
    });
  } catch (error) {
    try {
      if (originalKill) originalKill("SIGKILL");
    } catch {
      // Ignore fallback kill errors.
    }
    throw error;
  }

  return child;
}

function containedSpawnFactory(options = {}) {
  return (executable, argv, spawnOptions) =>
    containedSpawn(executable, argv, spawnOptions, options);
}

async function terminateProcessTree(child, options = {}) {
  const platform = options.platform || process.platform;
  const graceMs = options.graceMs ?? TERMINATION_GRACE_MS;
  const pid = child && child.pid;
  if (!validPid(pid)) return hasExited(child);

  if (platform === "win32") {
    if (hasExited(child)) return true;
    if (child.pyrusWindowsJob && !child.pyrusWindowsJob.closed) {
      const closed = child.pyrusWindowsJob.close();
      if (!closed) {
        uncleanProcessTrees.set(pid, { pid, platform });
        return false;
      }
      const exited = await waitForClose(child, graceMs);
      if (!exited) uncleanProcessTrees.set(pid, { pid, platform });
      return exited;
    }
    const terminated = await terminateWindowsProcessTree(pid, options.env);
    if (!terminated && !hasExited(child)) {
      try {
        child.kill("SIGKILL");
      } catch {
        uncleanProcessTrees.set(pid, { pid, platform });
        return false;
      }
    }
    const exited = await waitForClose(child, graceMs);
    if (!exited) uncleanProcessTrees.set(pid, { pid, platform });
    return exited;
  }

  const target = options.detached === false ? pid : -pid;
  try {
    process.kill(target, "SIGTERM");
  } catch (error) {
    if (error && error.code === "ESRCH") return true;
    return hasExited(child);
  }

  const leaderClosed = await waitForClose(child, graceMs);
  let groupAlive = false;
  try {
    process.kill(target, 0);
    groupAlive = true;
  } catch {
    groupAlive = false;
  }
  if (leaderClosed && !groupAlive) return true;

  try {
    process.kill(target, "SIGKILL");
  } catch (error) {
    if (error && error.code === "ESRCH") return true;
    return !groupAlive && hasExited(child);
  }

  await new Promise((resolve) => setTimeout(resolve, 60));
  try {
    process.kill(target, 0);
    uncleanProcessTrees.set(pid, { pid, target, platform });
    return false;
  } catch {
    return true;
  }
}

function hasUncleanProcessTrees() {
  return uncleanProcessTrees.size > 0;
}

async function retryUncleanProcessTrees() {
  for (const [pid, record] of [...uncleanProcessTrees.entries()]) {
    let cleaned = false;
    if (record.platform === "win32") {
      cleaned = await terminateWindowsProcessTree(pid);
    } else {
      try {
        process.kill(record.target, "SIGKILL");
      } catch (error) {
        if (error && error.code === "ESRCH") cleaned = true;
      }
      if (!cleaned) {
        try {
          process.kill(record.target, 0);
          cleaned = false;
        } catch {
          cleaned = true;
        }
      }
    }
    if (cleaned) uncleanProcessTrees.delete(pid);
  }
  return uncleanProcessTrees.size === 0;
}

async function smokeWindowsContainment() {
  if (process.platform !== "win32") return true;
  const root = process.env.SystemRoot || process.env.SYSTEMROOT || "C:\\Windows";
  const executable = path.win32.resolve(root, "System32", "ping.exe");
  const child = containedSpawn(executable, ["-t", "127.0.0.1"], {
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: sanitizedEnvironment(),
  });

  return new Promise((resolve) => {
    let finished = false;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Ignore timeout kill error.
      }
      finish(false);
    }, 10_000);

    const cancelWhenContained = () => {
      if (finished) return;
      if (child.pyrusWindowsJob && (child.pyrusTargetPid || child.pid)) {
        child.kill();
        return;
      }
      setTimeout(cancelWhenContained, 10);
    };
    cancelWhenContained();

    child.once("error", (error) => {
      console.error("Windows containment smoke spawn error:", error && error.message ? error.message : error);
      finish(false);
    });
    child.once("close", async () => {
      const targetPid = child.pyrusTargetPid || child.pid;
      if (!validPid(targetPid)) {
        console.error("Windows containment smoke failed: invalid target PID", targetPid);
        finish(false);
        return;
      }
      let targetStopped = false;
      const deadline = Date.now() + 5_000;
      while (!targetStopped && Date.now() < deadline) {
        try {
          process.kill(targetPid, 0);
          await new Promise((done) => setTimeout(done, 25));
        } catch {
          targetStopped = true;
        }
      }
      const ok = Boolean(child.pyrusWindowsJob && child.pyrusWindowsJob.closed && targetStopped);
      if (!ok) {
        console.error("Windows containment smoke assertion failed:", {
          hasJob: Boolean(child.pyrusWindowsJob),
          jobClosed: Boolean(child.pyrusWindowsJob && child.pyrusWindowsJob.closed),
          targetStopped,
          targetPid,
        });
      }
      finish(ok);
    });
  });
}

module.exports = {
  containedSpawn,
  containedSpawnFactory,
  hasExited,
  hasUncleanProcessTrees,
  retryUncleanProcessTrees,
  smokeWindowsContainment,
  spawnTreeOptions,
  taskkillExecutable,
  terminateProcessTree,
  terminateWindowsProcessTree,
  waitForClose,
};

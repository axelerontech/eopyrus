"use strict";

const { spawn } = require("node:child_process");

let started = false;

function flushAndExit(code) {
  const exitCode = Number.isInteger(code) ? code : 1;
  let pending = 2;
  const done = () => {
    pending -= 1;
    if (pending <= 0) process.exit(exitCode);
  };
  try {
    process.stdout.write("", done);
  } catch {
    done();
  }
  try {
    process.stderr.write("", done);
  } catch {
    done();
  }
  setTimeout(() => process.exit(exitCode), 100).unref();
}

function fail(message) {
  try {
    process.stderr.write(`${String(message).slice(0, 4096)}\n`);
  } catch {
    // Ignore stderr write errors while shutting down.
  }
  flushAndExit(1);
}

const port = process.parentPort;
if (!port || typeof port.once !== "function") {
  fail("Windows process supervisor has no trusted parent port");
}

port.once("message", (event) => {
  if (started) return;
  started = true;

  const request = event && event.data;
  if (
    !request
    || typeof request !== "object"
    || typeof request.executable !== "string"
    || !Array.isArray(request.argv)
    || request.argv.some((value) => typeof value !== "string")
    || !request.options
    || request.options.shell !== false
  ) {
    fail("Windows process supervisor received an invalid request");
    return;
  }

  let child;
  try {
    child = spawn(request.executable, request.argv, {
      shell: false,
      windowsHide: true,
      cwd: request.options.cwd,
      env: request.options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    fail(error.message);
    return;
  }

  port.postMessage({ type: "target-started", pid: child.pid });

  child.stdout.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.once("error", (error) => fail(error.message));
  child.once("close", (code) => flushAndExit(code));
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { buildArgv } = require("../src/shared/command-registry");
const { sanitizedEnvironment, sanitizedPath } = require("../src/main/environment");
const { OutputSanitizer } = require("../src/main/output-sanitizer");
const {
  canonicalExecutable,
  discoverPear,
  inspectExecutable,
  verifyExecutable,
} = require("../src/main/pear-locator");
const { ProcessManager, taskkillExecutable, waitForClose } = require("../src/main/process-manager");

test("argument values cannot smuggle additional Pear options", () => {
  assert.throws(
    () => buildArgv("stage", {
      positionals: { link: "--truncate", dir: "." },
      options: {},
    }),
    /must not look like an option/u,
  );
  assert.throws(
    () => buildArgv("stage", {
      positionals: { link: "pear://safe", dir: "." },
      options: { ignore: "--purge" },
    }),
    /must not look like an option/u,
  );
});

test("environment removes Node injection variables and unsafe PATH entries", () => {
  const safeRoot = path.parse(process.execPath).root;
  const source = {
    HOME: os.homedir(),
    PATH: [".", "relative", safeRoot].join(path.delimiter),
    NODE_OPTIONS: "--require=attacker.js",
    ELECTRON_RUN_AS_NODE: "1",
  };
  const environment = sanitizedEnvironment(source);
  assert.equal(environment.NODE_OPTIONS, undefined);
  assert.equal(environment.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(environment.PATH, sanitizedPath(source.PATH));
  assert.ok(!environment.PATH.split(path.delimiter).includes("."));
});

test("output sanitizer removes terminal controls and normalizes CRLF across chunks", () => {
  const sanitizer = new OutputSanitizer();
  const output = [
    sanitizer.write(Buffer.from("safe\r")),
    sanitizer.write(Buffer.from("\n\u001b]8;;https://evil.invalid")),
    sanitizer.write(Buffer.from("\u0007click\u001b]8;;\u0007\u202eevil")),
    sanitizer.end(),
  ].join("");
  assert.equal(output, "safe\nclickevil");
});

test("Pear verification rejects unrelated executables", async () => {
  assert.equal(await verifyExecutable(process.execPath, 2_000), false);
  assert.equal(await canonicalExecutable(os.tmpdir()), null);
});

test("Pear discovery returns only a verified absolute executable when installed", async (t) => {
  const executable = await discoverPear();
  if (!executable) {
    t.skip("Pear is not installed on this test host");
    return;
  }
  assert.equal(path.isAbsolute(executable), true);
  assert.equal(await verifyExecutable(executable), true);
  assert.match((await inspectExecutable(executable)).version, /^\d+\.\d+\.\d+/u);
});

test("Windows taskkill path construction rejects relative system roots", () => {
  assert.equal(taskkillExecutable({ SystemRoot: "relative\\Windows" }), null);
  assert.equal(
    taskkillExecutable({ SystemRoot: "C:\\Windows" }),
    "C:\\Windows\\System32\\taskkill.exe",
  );
});

test("waitForClose distinguishes running and exited Windows utility supervisors", async () => {
  const keepAlive = setTimeout(() => {}, 250);
  try {
    const running = new EventEmitter();
    assert.equal(await waitForClose(running, 5), false);
    const exited = new EventEmitter();
    exited.pyrusExitCode = 0;
    assert.equal(await waitForClose(exited, 10), true);
  } finally {
    clearTimeout(keepAlive);
  }
});

test("process manager preserves injection-shaped input as one argv token", async () => {
  const payload = "value; && $(echo owned) | %COMSPEC%";
  const events = [];
  let resolveExit;
  const exited = new Promise((resolve) => { resolveExit = resolve; });
  const manager = new ProcessManager((event) => {
    events.push(event);
    if (event.type === "exited") resolveExit();
  });

  const runId = manager.start(
    process.execPath,
    ["-e", "process.stdout.write(JSON.stringify(process.argv[1]))", payload],
    os.tmpdir(),
  );
  await exited;

  assert.ok(events.every((event) => event.runId === runId));
  assert.equal(
    events.filter((event) => event.type === "stdout").map((event) => event.data).join(""),
    JSON.stringify(payload),
  );
  assert.equal(events.find((event) => event.type === "exited").code, 0);
});

test("process manager cancellation waits for the child to close", async () => {
  const events = [];
  let resolveStarted;
  let resolveExited;
  const started = new Promise((resolve) => { resolveStarted = resolve; });
  const exited = new Promise((resolve) => { resolveExited = resolve; });
  const manager = new ProcessManager((event) => {
    events.push(event);
    if (event.type === "started") resolveStarted();
    if (event.type === "exited") resolveExited();
  });

  const runId = manager.start(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)"],
    os.tmpdir(),
  );
  await started;
  assert.equal(await manager.cancel(runId), true);
  await exited;
  assert.equal(manager.isBusy(), false);
  assert.ok(events.some((event) => event.type === "cancelled"));
});

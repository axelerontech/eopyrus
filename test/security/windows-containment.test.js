"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { containedSpawn } = require("../../src/main/contained-spawn");
const {
  JOB_OBJECT_LIMIT_BREAKAWAY_OK,
  JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
} = require("../../src/main/windows-job");

test("Windows Job Object flags include BREAKAWAY_OK alongside KILL_ON_JOB_CLOSE", () => {
  assert.equal(JOB_OBJECT_LIMIT_BREAKAWAY_OK, 0x00000800);
  assert.equal(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, 0x00002000);
});

test("containedSpawn releases Job Object without killing sidecar on exit 0, and closes on kill/non-zero", () => {
  const makeFakeSpawn = () => {
    const child = new EventEmitter();
    child.pid = 4242;
    child.kill = () => true;
    return { child, spawn: () => child };
  };

  // Normal exit code 0 -> calls release() rather than close()
  {
    const { child, spawn } = makeFakeSpawn();
    let released = false;
    let closed = false;
    const job = {
      closed: false,
      release() { this.closed = true; released = true; return true; },
      close() { this.closed = true; closed = true; return true; },
    };
    containedSpawn("pear.exe", ["-v"], { shell: false }, {
      platform: "win32",
      spawn,
      attachJob: () => job,
    });
    child.emit("close", 0);
    assert.equal(released, true);
    assert.equal(closed, false);
  }

  // Explicit kill -> calls close() to terminate process tree
  {
    const { child, spawn } = makeFakeSpawn();
    let released = false;
    let closed = false;
    const job = {
      closed: false,
      release() { this.closed = true; released = true; return true; },
      close() { this.closed = true; closed = true; return true; },
    };
    const wrapped = containedSpawn("pear.exe", ["seed"], { shell: false }, {
      platform: "win32",
      spawn,
      attachJob: () => job,
    });
    wrapped.kill();
    assert.equal(closed, true);
    assert.equal(released, false);
  }
});

test("containedSpawn enforces shell: false fail-closed", () => {
  assert.throws(
    () => containedSpawn("pear", ["-v"], { shell: true }),
    /shell: false/u,
  );
});

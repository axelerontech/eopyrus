"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { sanitizedEnvironment } = require("../../src/main/environment");

test("sanitizedEnvironment preserves proxy, desktop, Windows system, and safe PEAR_* vars while blocking injection & secrets", () => {
  const env = sanitizedEnvironment({
    HOME: "/Users/dev",
    PATH: "/usr/bin:/bin",
    HTTP_PROXY: "http://proxy.corp:8080",
    HTTPS_PROXY: "https://proxy.corp:8443",
    NO_PROXY: "localhost,127.0.0.1",
    NODE_EXTRA_CA_CERTS: "/etc/ssl/corp.pem",
    DISPLAY: ":0",
    WAYLAND_DISPLAY: "wayland-0",
    ProgramData: "C:\\ProgramData",
    PEAR_LOG_LEVEL: "2",
    PEAR_STORAGE: "/Users/dev/.pear",
    // Must be stripped:
    PEAR_SECRET_KEY: "do-not-pass",
    PEAR_AUTH_TOKEN: "do-not-pass",
    NODE_OPTIONS: "--require /tmp/evil.js",
    ELECTRON_RUN_AS_NODE: "1",
    LD_PRELOAD: "/tmp/evil.so",
    DYLD_INSERT_LIBRARIES: "/tmp/evil.dylib",
    AWS_SECRET_ACCESS_KEY: "do-not-pass",
  });

  assert.equal(env.HTTP_PROXY, "http://proxy.corp:8080");
  assert.equal(env.HTTPS_PROXY, "https://proxy.corp:8443");
  assert.equal(env.NODE_EXTRA_CA_CERTS, "/etc/ssl/corp.pem");
  assert.equal(env.DISPLAY, ":0");
  assert.equal(env.WAYLAND_DISPLAY, "wayland-0");
  assert.equal(env.ProgramData, "C:\\ProgramData");
  assert.equal(env.PEAR_LOG_LEVEL, "2");
  assert.equal(env.PEAR_STORAGE, "/Users/dev/.pear");

  assert.equal(env.PEAR_SECRET_KEY, undefined);
  assert.equal(env.PEAR_AUTH_TOKEN, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.LD_PRELOAD, undefined);
  assert.equal(env.DYLD_INSERT_LIBRARIES, undefined);
  assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
});

"use strict";
const { spawn } = require("node:child_process");
const electron = require("electron");
const child = spawn(electron, ["."], { shell: false, windowsHide: false, stdio: "inherit", env: { ...process.env, PYRUS_DEMO: "1" } });
let stopping = false;
function stop(signal = "SIGTERM") { if (stopping) return; stopping = true; try { child.kill(signal); } catch {} }
process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.once("close", (code) => { process.exitCode = Number.isInteger(code) ? code : 0; });

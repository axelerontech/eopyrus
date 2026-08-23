"use strict";
const { spawn } = require("node:child_process");
const electron = require("electron");
const child = spawn(electron, ["."], { shell: false, windowsHide: true, detached: false, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYRUS_SMOKE: "1", PYRUS_SMOKE_CONTAINMENT: process.platform === "win32" ? "1" : "0", ELECTRON_ENABLE_LOGGING: "1" } });
let output = ""; let ready = false; let stopping = false;
function terminate() { if (stopping) return; stopping = true; try { child.kill("SIGTERM"); } catch {} }
function receive(chunk){output+=chunk; if(output.length>256*1024)output=output.slice(-256*1024); if(output.includes("PYRUS_SMOKE_READY"))ready=true;}
child.stdout.on("data",receive);child.stderr.on("data",receive);
child.once("error",(error)=>{console.error(error.message);process.exit(1);});
child.once("close",()=>{if(!ready||/Unable to load preload|Uncaught|could not initialize/iu.test(output)){console.error(output||"Electron exited before renderer readiness");process.exit(1);}console.log("Electron renderer-ready smoke test passed");process.exit(0);});
setTimeout(()=>{terminate();},15000).unref();
setTimeout(()=>{console.error(output||"Electron smoke test exceeded hard shutdown deadline");process.exit(1);},25000);

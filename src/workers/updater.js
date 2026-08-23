"use strict";

/**
 * Bare sidecar worker for Eopyrus P2P OTA self-updates via `pear-runtime`.
 * Runs inside Bare (spawned by `PearRuntime.run`), communicating with Electron
 * main over JSON-framed messages on `Bare.IPC`.
 */

const PearRuntime = require("pear-runtime");
const Hyperswarm = require("hyperswarm");
const Corestore = require("corestore");
const goodbye = require("graceful-goodbye");
const FramedStream = require("framed-stream");
const path = require("bare-path");
const storageDir = require("bare-storage");
const { isBareKit } = require("which-runtime");

const argv = (index) => Bare.argv[index + (isBareKit ? 0 : 2)];

const config = {
  updates: argv(0) !== "false",
  version: argv(1) || "0.0.0",
  upgrade: argv(2) || "",
  name: argv(3) || "Eopyrus",
  dir: argv(4) || storageDir.persistent(),
  app: argv(5) || null,
};

const pipe = new FramedStream(Bare.IPC);

function emit(payload) {
  try {
    pipe.write(JSON.stringify(payload));
  } catch {
    // Pipe already closed during shutdown.
  }
}

const store = new Corestore(path.join(config.dir, "pear-runtime", "corestore"));
const swarm = new Hyperswarm();
const pear = new PearRuntime({ ...config, swarm, store });

pear.updater.on("error", (err) => {
  emit({ type: "updater-error", message: err && err.message ? err.message : String(err) });
});

if (config.updates !== false) {
  swarm.on("connection", (connection) => store.replicate(connection));
  if (pear.updater && pear.updater.drive && pear.updater.drive.core) {
    swarm.join(pear.updater.drive.core.discoveryKey, {
      client: true,
      server: false,
    });
  }
}

pear.updater.on("update-scheduled", (delayMs) => {
  emit({ type: "update-scheduled", delayMs: Number.isFinite(delayMs) ? delayMs : 0 });
});

pear.updater.on("updating", () => {
  emit({ type: "updating" });
});

pear.updater.on("updating-progress", (progress) => {
  emit({ type: "updating-progress", progress });
});

pear.updater.on("updated", () => {
  emit({ type: "updated" });
});

let applying = false;

pipe.on("data", async (raw) => {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    return;
  }

  if (!msg || msg.type !== "apply-update") return;
  if (applying) return;
  applying = true;

  try {
    await pear.ready();
    await pear.updater.applyUpdate();
    emit({ type: "update-applied" });
  } catch (err) {
    applying = false;
    emit({
      type: "update-failed",
      message: err && err.message ? err.message : "Failed to apply OTA update",
    });
  }
});

goodbye(async () => {
  await swarm.destroy();
  await pear.close();
  await store.close();
});

emit({
  type: "ready",
  version: config.version,
  upgrade: config.upgrade,
  updatesEnabled: config.updates !== false,
});

"use strict";

const os = require("node:os");
const path = require("node:path");
const { isPearLink } = require("./pear/link");

const APPLY_TIMEOUT_MS = 60_000;

function parseUpdateFlags(argv = process.argv) {
  let forceUpdates = null;
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === "--no-updates") forceUpdates = false;
    else if (argv[i] === "--updates") forceUpdates = true;
  }
  return forceUpdates;
}

function shouldEnableUpdates({
  isPackaged = false,
  platform = process.platform,
  env = process.env,
  mas = Boolean(process.mas),
  windowsStore = Boolean(process.windowsStore),
  forceUpdates = null,
  upgradeLink = null,
} = {}) {
  if (!upgradeLink || !isPearLink(upgradeLink)) {
    return {
      enabled: false,
      reason: "No valid pear:// upgrade link configured in package.json#upgrade.",
    };
  }
  if (forceUpdates === false) {
    return { enabled: false, reason: "Disabled via --no-updates flag." };
  }
  if (!isPackaged && forceUpdates !== true) {
    return { enabled: false, reason: "Disabled in local development (pass --updates to test)." };
  }
  if (platform === "darwin" && mas) {
    return { enabled: false, reason: "Managed by the Mac App Store." };
  }
  if (platform === "linux") {
    if (env.SNAP || env.SNAP_USER_COMMON) {
      return { enabled: false, reason: "Managed by Snap (read-only mount)." };
    }
    if (env.FLATPAK_ID) {
      return { enabled: false, reason: "Managed by Flatpak (read-only mount)." };
    }
    if (isPackaged && !env.APPIMAGE) {
      return { enabled: false, reason: "Linux OTA self-updates apply to AppImage builds." };
    }
  }
  if (platform === "win32" && !windowsStore && forceUpdates !== true) {
    return { enabled: false, reason: "Windows OTA self-updates require an MSIX installation." };
  }
  return { enabled: true, reason: null };
}

function resolveUnpackedWorkerPath(workerFilePath) {
  // Bare sidecar is spawned as an external process and cannot read inside app.asar.
  return String(workerFilePath).replace(/app\.asar([\\/])/u, "app.asar.unpacked$1");
}

function getAppBundlePath({ isPackaged, platform = process.platform, env = process.env, resourcesPath = process.resourcesPath, execPath = process.execPath } = {}) {
  if (!isPackaged) return null;
  if (platform === "linux" && env.APPIMAGE) return env.APPIMAGE;
  if (platform === "win32") return execPath;
  return path.join(resourcesPath, "..", "..");
}

function defaultUpdaterStorageDir({ appName, isPackaged, customStorageDir = null, platform = process.platform, env = process.env, homeDir = os.homedir() }) {
  if (customStorageDir) return customStorageDir;
  if (!isPackaged) return path.join(os.tmpdir(), "pear", appName);
  if (platform === "darwin") return path.join(homeDir, "Library", "Application Support", appName);
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local"), appName);
  return path.join(env.XDG_CONFIG_HOME || path.join(homeDir, ".config"), appName);
}

function createPearUpdater({
  app = null,
  pkg = null,
  customStorageDir = null,
  argv = process.argv,
  emitEvent = () => {},
} = {}) {
  const packageMeta = pkg || require("../../package.json");
  const appName = packageMeta.productName || packageMeta.name || "Eopyrus";
  const version = packageMeta.version || "0.0.0";
  const rawUpgrade =
    typeof packageMeta.upgrade === "string"
      ? packageMeta.upgrade
      : packageMeta.pear && typeof packageMeta.pear.upgrade === "string"
        ? packageMeta.pear.upgrade
        : null;
  const isPackaged = Boolean(app && app.isPackaged);
  const forceUpdates = parseUpdateFlags(argv);
  const policy = shouldEnableUpdates({
    isPackaged,
    platform: process.platform,
    env: process.env,
    forceUpdates,
    upgradeLink: rawUpgrade,
  });

  let state = {
    supported: Boolean(rawUpgrade && isPearLink(rawUpgrade)),
    enabled: policy.enabled,
    status: policy.enabled ? "idle" : "disabled",
    reason: policy.reason,
    currentVersion: version,
    upgradeLink: rawUpgrade && isPearLink(rawUpgrade) ? rawUpgrade : null,
    scheduledDelayMs: null,
    progress: null,
    error: null,
  };

  let worker = null;
  let pipe = null;
  let pendingApply = null;

  function setState(patch) {
    state = { ...state, ...patch };
    emitEvent({ type: "updater-state", updater: { ...state } });
  }

  function start() {
    if (!policy.enabled || worker) return getState();

    let PearRuntime;
    let FramedStream;
    try {
      PearRuntime = require("pear-runtime");
      FramedStream = require("framed-stream");
    } catch (error) {
      setState({
        enabled: false,
        status: "error",
        error: `pear-runtime unavailable: ${error.message}`,
      });
      return getState();
    }

    const extension = process.platform === "linux" ? ".AppImage" : process.platform === "darwin" ? ".app" : ".msix";
    const storageDir = defaultUpdaterStorageDir({ appName, isPackaged, customStorageDir });
    const appPath = getAppBundlePath({ isPackaged });
    // Strict hardcoded worker entrypoint — never accepts renderer-supplied specifiers.
    const entrypoint = resolveUnpackedWorkerPath(require.resolve("../workers/updater.js"));

    try {
      worker = PearRuntime.run(entrypoint, [
        "true",
        version,
        state.upgradeLink,
        `${appName}${extension}`,
        storageDir,
        appPath || "",
      ]);
      pipe = new FramedStream(worker);
    } catch (error) {
      setState({
        enabled: false,
        status: "error",
        error: `Failed to start OTA worker: ${error.message}`,
      });
      return getState();
    }

    pipe.on("data", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      switch (msg.type) {
        case "update-scheduled":
          setState({ status: "scheduled", scheduledDelayMs: msg.delayMs ?? 0, error: null });
          break;
        case "updating":
          setState({ status: "updating", scheduledDelayMs: null, error: null });
          break;
        case "updating-progress":
          setState({ status: "updating", progress: msg.progress ?? null });
          break;
        case "updated":
          setState({ status: "ready", progress: null, error: null });
          break;
        case "update-applied":
          setState({ status: "applied", error: null });
          if (pendingApply) {
            pendingApply.resolve({ applied: true });
            pendingApply = null;
          }
          break;
        case "update-failed":
          setState({ status: "error", error: msg.message || "Update apply failed" });
          if (pendingApply) {
            pendingApply.reject(new Error(msg.message || "Update apply failed"));
            pendingApply = null;
          }
          break;
        case "updater-error":
          setState({ status: "error", error: msg.message || "Updater error" });
          break;
        default:
          break;
      }
    });

    worker.once("exit", (code) => {
      worker = null;
      pipe = null;
      if (pendingApply) {
        pendingApply.reject(new Error(`OTA worker exited unexpectedly (${code})`));
        pendingApply = null;
      }
    });

    return getState();
  }

  function applyUpdate() {
    if (!pipe) {
      return Promise.reject(new Error("OTA updater worker is not active"));
    }
    if (state.status !== "ready") {
      return Promise.reject(new Error("No downloaded update is ready to apply yet"));
    }
    if (pendingApply) return pendingApply.promise;

    setState({ status: "applying", error: null });

    let resolve;
    let reject;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });

    const timer = setTimeout(() => {
      if (!pendingApply) return;
      const err = new Error("Timed out waiting for OTA update to apply");
      setState({ status: "error", error: err.message });
      pendingApply.reject(err);
      pendingApply = null;
    }, APPLY_TIMEOUT_MS);
    timer.unref();

    pendingApply = {
      promise,
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    };

    pipe.write(JSON.stringify({ type: "apply-update" }));
    return promise;
  }

  function relaunchAfterUpdate() {
    if (!app) return { relaunching: false };
    if (process.platform === "linux" && process.env.APPIMAGE) {
      app.relaunch({
        execPath: process.env.APPIMAGE,
        args: [
          "--appimage-extract-and-run",
          ...process.argv.slice(1).filter((arg) => arg !== "--appimage-extract-and-run"),
        ],
      });
    } else if (process.platform !== "win32") {
      app.relaunch();
    }
    app.quit();
    return { relaunching: true };
  }

  function getState() {
    return { ...state };
  }

  function shutdown() {
    try {
      if (pipe) pipe.destroy();
    } catch {
      // Ignore shutdown errors.
    }
    worker = null;
    pipe = null;
  }

  return {
    start,
    getState,
    applyUpdate,
    relaunchAfterUpdate,
    shutdown,
  };
}

module.exports = {
  createPearUpdater,
  defaultUpdaterStorageDir,
  getAppBundlePath,
  parseUpdateFlags,
  resolveUnpackedWorkerPath,
  shouldEnableUpdates,
};

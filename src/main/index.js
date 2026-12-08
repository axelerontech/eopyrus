"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, session, shell } = require("electron");
const { IPC } = require("../shared/ipc-contracts");
const { LIMITS } = require("../shared/contracts");
const { ProcessManager } = require("./process-manager");
const { createOperationsCenter } = require("./operations-center");
const { createDemoOperationsCenter } = require("./demo-center");
const { registerOperationsIpc, sendDomainEvent } = require("./ipc-router");
const { requestTypedConfirmation } = require("./secure-confirmation");
const { createPearUpdater } = require("./updater");

const demoMode = process.env.PYRUS_DEMO === "1";
const smokeMode = process.env.PYRUS_SMOKE === "1";
const allowDevTools = process.env.PYRUS_DEVTOOLS === "1";

const rendererFile = path.resolve(__dirname, "../../dist/renderer/index.html");
const rendererUrl = pathToFileURL(rendererFile);
const appIconCandidates = [
  path.resolve(__dirname, "../../build/icon.png"),
  process.resourcesPath ? path.join(process.resourcesPath, "icon.png") : null,
].filter(Boolean);
const appIconPath = appIconCandidates.find((candidate) => fs.existsSync(candidate)) || null;

app.setName("Eopyrus");

let mainWindow = null;
let cleanupStarted = false;
let cleanupFinished = false;
let closeWarningOpen = false;
let operationsShutdown = async () => true;
let operationsBusy = () => false;
let pearUpdater = null;

function parseStorageArg(argv = process.argv) {
  // Tolerant parser (never crashes on unknown Chromium/OS/deep-link flags).
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--storage" && typeof argv[i + 1] === "string" && path.isAbsolute(argv[i + 1])) {
      return argv[i + 1];
    }
    if (typeof token === "string" && token.startsWith("--storage=")) {
      const value = token.slice("--storage=".length);
      if (path.isAbsolute(value)) return value;
    }
  }
  return null;
}

const customStorageDir = parseStorageArg(process.argv);
if (smokeMode) {
  app.setPath("userData", path.join(os.tmpdir(), `pyrus-smoke-${process.pid}`));
} else if (customStorageDir) {
  app.setPath("userData", customStorageDir);
}

const hasSingleInstanceLock = smokeMode || Boolean(customStorageDir) || app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

app.on("second-instance", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

function isTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    return false;
  }

  try {
    const sender = new URL(event.senderFrame.url);
    return (
      sender.protocol === "file:"
      && sender.username === ""
      && sender.password === ""
      && sender.host === ""
      && sender.search === ""
      && decodeURIComponent(sender.pathname) === decodeURIComponent(rendererUrl.pathname)
    );
  } catch {
    return false;
  }
}

function assertTrustedSender(event) {
  if (!isTrustedSender(event)) throw new Error("IPC sender rejected");
}

function safeSendProcessEvent(processEvent) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(IPC.PROCESS_EVENT, processEvent);
}

const processes = new ProcessManager(safeSendProcessEvent);

function validateArgv(argv) {
  if (!Array.isArray(argv) || argv.length < 1 || argv.length > LIMITS.MAX_ARGUMENTS) {
    throw new TypeError("Invalid command arguments");
  }
  let total = 0;
  for (const argument of argv) {
    if (
      typeof argument !== "string"
      || argument.length === 0
      || argument.includes("\0")
      || argument.length > LIMITS.MAX_ARGUMENT_LENGTH
    ) {
      throw new TypeError("Invalid command arguments");
    }
    total += argument.length;
  }
  if (total > LIMITS.MAX_TOTAL_ARGUMENT_LENGTH) {
    throw new TypeError("Command arguments are too large");
  }
  return argv;
}

function denyRendererCapabilities(window) {
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-frame-navigate", (event) => event.preventDefault());
  window.webContents.on("will-redirect", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  const windowSession = window.webContents.session;
  windowSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  windowSession.setPermissionCheckHandler(() => false);
  if (typeof windowSession.setDevicePermissionHandler === "function") {
    windowSession.setDevicePermissionHandler(() => false);
  }
}

function installApplicationMenu() {
  // Keep macOS standard edit/window accelerators (Cmd+C/V/X/A/Z/Q/W) working!
  if (process.platform === "darwin") {
    const template = [
      { role: "appMenu" },
      { role: "editMenu" },
      { role: "windowMenu" },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else {
    Menu.setApplicationMenu(null);
  }
}

async function stopAllAndQuit() {
  if (cleanupStarted) return;
  cleanupStarted = true;
  try {
    if (pearUpdater) pearUpdater.shutdown();
    const [toolClean, opsClean] = await Promise.all([processes.shutdown(), operationsShutdown()]);
    if (toolClean === false || opsClean === false) {
      cleanupStarted = false;
      dialog.showErrorBox(
        "Eopyrus could not close safely",
        "A Pear process tree is still running. Stop it before quitting Eopyrus.",
      );
      return;
    }
    cleanupFinished = true;
    app.quit();
  } catch (error) {
    cleanupStarted = false;
    console.error("Eopyrus cleanup error:", error);
    dialog.showErrorBox("Eopyrus could not close safely", "Process cleanup failed. Eopyrus will remain open.");
  }
}

function createWindow() {
  const window = new BrowserWindow({
    title: demoMode ? "Eopyrus · Eye of Pyrus (Demo)" : "Eopyrus · Eye of Pyrus",
    icon: appIconPath || undefined,
    width: 1240,
    height: 820,
    minWidth: 880,
    minHeight: 580,
    show: false,
    backgroundColor: "#0d1117",
    webPreferences: {
      preload: path.resolve(__dirname, "../preload/index.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      devTools: allowDevTools,
      navigateOnDragDrop: false,
      spellcheck: false,
    },
  });

  denyRendererCapabilities(window);
  window.once("ready-to-show", () => {
    if (!smokeMode) window.show();
  });

  window.on("close", (event) => {
    if (cleanupStarted || (!processes.isBusy() && !operationsBusy())) return;
    event.preventDefault();
    if (closeWarningOpen) return;
    closeWarningOpen = true;
    void dialog
      .showMessageBox(window, {
        type: "warning",
        title: "Active Pear services are running",
        message: "Stop running Pear services and quit Eopyrus?",
        detail: "Closing now will cleanly stop all active seeds, blind peers, relays, and tool commands managed by Eopyrus.",
        buttons: ["Keep Window Open", "Stop Services & Quit"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then((choice) => {
        if (choice.response === 1) {
          void stopAllAndQuit();
        }
      })
      .finally(() => {
        closeWarningOpen = false;
      });
  });

  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });

  if (!fs.existsSync(rendererFile)) {
    const message = `Built renderer bundle not found at ${rendererFile}. Run "npm run build:renderer" first.`;
    console.error(message);
    if (smokeMode) {
      app.exit(1);
    } else {
      dialog.showErrorBox("Eopyrus renderer not built", message);
    }
    return window;
  }

  void window.loadFile(rendererFile).catch((error) => {
    console.error("Failed to load Eopyrus UI:", error);
    if (smokeMode) {
      app.exit(1);
    } else {
      dialog.showErrorBox("Eopyrus could not start", "The application interface could not be loaded.");
    }
  });
  return window;
}

if (hasSingleInstanceLock) {
  app
    .whenReady()
    .then(async () => {
      if (
        process.env.PYRUS_SMOKE_CONTAINMENT === "1"
        && process.platform === "win32"
        && !(await require("./contained-spawn").smokeWindowsContainment())
      ) {
        throw new Error("Windows process containment smoke test failed");
      }

      session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
      session.defaultSession.setPermissionCheckHandler(() => false);
      if (typeof session.defaultSession.setDevicePermissionHandler === "function") {
        session.defaultSession.setDevicePermissionHandler(() => false);
      }

      ipcMain.handle(IPC.SMOKE_READY, async (event) => {
        assertTrustedSender(event);
        if (!smokeMode) return false;
        console.log("PYRUS_SMOKE_READY");
        setTimeout(() => app.quit(), 100);
        return true;
      });

      if (!demoMode && !smokeMode) {
        pearUpdater = createPearUpdater({
          app,
          customStorageDir,
          emitEvent: (payload) => sendDomainEvent(mainWindow, payload),
        });
        pearUpdater.start();
      }

      const operationsCenter = demoMode
        ? createDemoOperationsCenter({
            platform: process.platform,
            clipboard,
            emitDomainEvent: (payload) => sendDomainEvent(mainWindow, payload),
          })
        : createOperationsCenter({
            app,
            dialog,
            electronShell: shell,
            clipboard,
            getParentWindow: () => mainWindow,
            secureConfirm: (request) =>
              requestTypedConfirmation({ BrowserWindow, ipcMain, parent: mainWindow, ...request }),
            processManager: processes,
            updater: pearUpdater,
            emitDomainEvent: (payload) => sendDomainEvent(mainWindow, payload),
          });

      operationsShutdown = operationsCenter.shutdown;
      operationsBusy = operationsCenter.isBusy;

      registerOperationsIpc({
        ipcMain,
        assertTrustedSender,
        handlers: operationsCenter,
      });

      installApplicationMenu();
      if (process.platform === "darwin" && app.dock && appIconPath) {
        const dockIcon = nativeImage.createFromPath(appIconPath);
        if (!dockIcon.isEmpty()) app.dock.setIcon(dockIcon);
      }
      mainWindow = createWindow();

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
      });
    })
    .catch((error) => {
      console.error("Eopyrus initialization failed:", error);
      if (smokeMode) {
        app.exit(1);
      } else {
        dialog.showErrorBox("Eopyrus could not start", `The runtime could not be initialized: ${error.message}`);
        app.quit();
      }
    });
}

app.on("before-quit", (event) => {
  if (cleanupFinished) return;
  event.preventDefault();
  void stopAllAndQuit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

module.exports = {
  isTrustedSender,
  validateArgv,
};

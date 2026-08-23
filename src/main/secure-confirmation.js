"use strict";

const path = require("node:path");

const CONFIRM_INIT_CHANNEL = "pyrus:confirm:init";
const CONFIRM_SUBMIT_CHANNEL = "pyrus:confirm:submit";

const activeSessions = new Map(); // webContents.id -> { window, title, scope, phrase, finish }
let handlersRegistered = false;

function ensureConfirmHandlers(ipcMain) {
  if (handlersRegistered) return;
  handlersRegistered = true;

  ipcMain.handle(CONFIRM_INIT_CHANNEL, (event) => {
    const session = activeSessions.get(event.sender.id);
    if (!session || event.sender !== session.window.webContents || event.senderFrame !== session.window.webContents.mainFrame) {
      throw new Error("Untrusted confirmation sender");
    }
    return {
      title: session.title,
      scope: session.scope,
      phrase: session.phrase,
    };
  });

  ipcMain.handle(CONFIRM_SUBMIT_CHANNEL, (event, submitted) => {
    const session = activeSessions.get(event.sender.id);
    if (!session || event.sender !== session.window.webContents || event.senderFrame !== session.window.webContents.mainFrame) {
      throw new Error("Untrusted confirmation sender");
    }
    if (submitted === null) {
      session.finish(false);
      return false;
    }
    if (typeof submitted !== "string" || submitted.length > 64) {
      throw new TypeError("Invalid confirmation phrase");
    }
    const accepted = submitted === session.phrase;
    if (accepted) session.finish(true);
    return accepted;
  });
}

function requestTypedConfirmation({ BrowserWindow, ipcMain, parent, title, scope, phrase }) {
  if (!BrowserWindow || !ipcMain || typeof phrase !== "string" || phrase.length < 4 || phrase.length > 64) {
    throw new TypeError("Invalid secure confirmation request");
  }
  ensureConfirmHandlers(ipcMain);

  return new Promise((resolve) => {
    const safeTitle = String(title || "Confirm destructive action").slice(0, 200);
    const safeScope = String(scope || "").slice(0, 8000);
    const window = new BrowserWindow({
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      modal: Boolean(parent && !parent.isDestroyed()),
      width: 560,
      height: 440,
      resizable: false,
      show: false,
      backgroundColor: "#0e1116",
      title: safeTitle,
      webPreferences: {
        preload: path.join(__dirname, "../confirmation/preload.js"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        devTools: false,
      },
    });

    const senderId = window.webContents.id;
    let settled = false;
    const finish = (accepted) => {
      if (settled) return;
      settled = true;
      activeSessions.delete(senderId);
      resolve(Boolean(accepted));
      if (!window.isDestroyed()) window.destroy();
    };

    activeSessions.set(senderId, {
      window,
      title: safeTitle,
      scope: safeScope,
      phrase,
      finish,
    });

    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.once("closed", () => finish(false));
    window.once("ready-to-show", () => window.show());
    void window.loadFile(path.join(__dirname, "../confirmation/index.html")).catch(() => finish(false));
  });
}

module.exports = {
  CONFIRM_INIT_CHANNEL,
  CONFIRM_SUBMIT_CHANNEL,
  requestTypedConfirmation,
};

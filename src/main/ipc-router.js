"use strict";

const { IPC, REQUEST_CHANNELS } = require("../shared/ipc-contracts");

function registerOperationsIpc({ ipcMain, assertTrustedSender, handlers }) {
  if (!ipcMain || typeof ipcMain.handle !== "function") {
    throw new TypeError("ipcMain is required");
  }
  if (typeof assertTrustedSender !== "function") {
    throw new TypeError("assertTrustedSender is required");
  }
  if (!handlers || typeof handlers !== "object") {
    throw new TypeError("handlers are required");
  }

  const registered = [];
  for (const name of REQUEST_CHANNELS) {
    const channel = IPC[name];
    const handler = handlers[name];
    if (typeof handler !== "function") continue;
    ipcMain.handle(channel, async (event, request) => {
      assertTrustedSender(event);
      return handler(request, event);
    });
    registered.push(channel);
  }

  return () => {
    for (const channel of registered) {
      ipcMain.removeHandler(channel);
    }
  };
}

function sendDomainEvent(window, payload) {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return false;
  window.webContents.send(IPC.DOMAIN_EVENT, payload);
  return true;
}

module.exports = {
  REQUEST_CHANNELS,
  registerOperationsIpc,
  sendDomainEvent,
};

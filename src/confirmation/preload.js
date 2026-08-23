"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const CONFIRM_INIT_CHANNEL = "pyrus:confirm:init";
const CONFIRM_SUBMIT_CHANNEL = "pyrus:confirm:submit";

contextBridge.exposeInMainWorld(
  "secureConfirmation",
  Object.freeze({
    load: () => ipcRenderer.invoke(CONFIRM_INIT_CHANNEL),
    submit: (phrase) => ipcRenderer.invoke(CONFIRM_SUBMIT_CHANNEL, phrase),
    cancel: () => ipcRenderer.invoke(CONFIRM_SUBMIT_CHANNEL, null),
  }),
);

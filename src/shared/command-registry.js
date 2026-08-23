"use strict";

const {
  PEAR_COMMANDS,
  buildToolArgv,
  getToolCommand,
} = require("./tool-manifests");

function getPublicCommands() {
  return PEAR_COMMANDS;
}

function getCommand(id) {
  return getToolCommand("pear", id).command;
}

function buildArgv(commandId, values = {}) {
  return buildToolArgv("pear", commandId, values);
}

module.exports = {
  COMMANDS: PEAR_COMMANDS,
  buildArgv,
  getCommand,
  getPublicCommands,
};

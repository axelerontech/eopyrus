"use strict";

const os = require("node:os");
const path = require("node:path");
const {
  ECOSYSTEM_TOOLS,
  buildToolArgv,
  getToolCommand,
  isCommandDestructive,
  isCommandInteractive,
} = require("../../shared/tool-manifests");
const { atLeast } = require("../../shared/runtime-contracts");
const { discoverCompanionTools } = require("../toolchain/locator");

function formatHintCommand(binary, argv) {
  const quote = (token) => (/^[a-zA-Z0-9._/:@=-]+$/u.test(token) ? token : `'${token.replaceAll("'", "'\\''")}'`);
  return [binary, ...argv].map(quote).join(" ");
}

function createToolRunnerService({
  processManager,
  getToolchainState,
  projectService,
  dialog,
  getParentWindow,
  secureConfirm,
}) {
  async function resolveProjectPath(projectId) {
    if (!projectId || !projectService) return null;
    try {
      const project = await projectService.get(projectId);
      return project ? project.canonicalPath : null;
    } catch {
      return null;
    }
  }

  async function listTools({ projectId = null } = {}) {
    const projectPath = await resolveProjectPath(projectId);
    const toolchain = await getToolchainState();
    const discovered = await discoverCompanionTools({
      pearInstallation: toolchain.pearInstallation,
      projectPath,
    });
    const byId = new Map(discovered.map((entry) => [entry.id, entry]));
    const pearVersion = toolchain.pearVersion || null;
    const capabilitySet = new Set(toolchain.capabilities || []);

    return ECOSYSTEM_TOOLS.map((tool) => {
      const info = byId.get(tool.id) || {
        available: false,
        path: null,
        version: null,
        source: null,
      };
      return {
        ...tool,
        available: info.available,
        executablePath: info.path,
        version: info.version,
        source: info.source,
        commands: tool.commands.map((cmd) => {
          let supported = info.available;
          let unsupportedReason = info.available ? null : `${tool.binary} was not found in PATH or project node_modules/.bin`;
          if (tool.id === "pear" && info.available) {
            if (cmd.minVersion && pearVersion && !atLeast(pearVersion, cmd.minVersion)) {
              supported = false;
              unsupportedReason = `Requires Pear v${cmd.minVersion}+ (installed v${pearVersion})`;
            } else if (capabilitySet.size > 0 && !capabilitySet.has(cmd.id)) {
              supported = false;
              unsupportedReason = `Not reported by installed Pear v${pearVersion || "unknown"}`;
            }
          }
          return {
            ...cmd,
            supported,
            unsupportedReason,
          };
        }),
      };
    });
  }

  async function runTool({
    toolId,
    commandId,
    mode = "run",
    values = {},
    projectId = null,
    cwd = null,
  }) {
    if (mode !== "run" && mode !== "help") {
      throw new TypeError("mode must be 'run' or 'help'");
    }
    if (processManager.isBusy()) {
      throw new Error("A tool command is already running");
    }

    const { tool, command } = getToolCommand(toolId, commandId);
    const projectPath = await resolveProjectPath(projectId);
    const workingDir =
      (typeof cwd === "string" && path.isAbsolute(cwd) && cwd)
      || projectPath
      || os.homedir();

    const tools = await listTools({ projectId });
    const liveTool = tools.find((entry) => entry.id === toolId);
    if (!liveTool || !liveTool.available || !liveTool.executablePath) {
      throw new Error(`${tool.name} (${tool.binary}) is not installed or could not be found`);
    }

    let argv;
    if (mode === "help") {
      argv = command.omitCommandId || command.bareDefaultEntry || command.bareVersionFlag
        ? ["--help"]
        : [command.id, "--help"];
    } else {
      argv = buildToolArgv(toolId, commandId, values);
    }

    const hintCommand = formatHintCommand(tool.binary, argv);

    // Interactive TTY commands (pear sidecar, pear multisig sign/keys) hand off to Pear Terminal!
    if (mode === "run" && isCommandInteractive(toolId, commandId, values)) {
      return {
        accepted: false,
        reason: "interactive-required",
        hintCommand,
        cwd: workingDir,
        message: `"${hintCommand}" requires an interactive terminal (TTY). Launch it in Pear Terminal instead.`,
      };
    }

    const subcommand = values && values.positionals && values.positionals.command;
    const isMultisigCommit = toolId === "pear" && commandId === "multisig" && subcommand === "commit";
    const isMultisigRequest = toolId === "pear" && commandId === "multisig" && subcommand === "request";
    const destructive = mode === "run" && (isCommandDestructive(toolId, commandId, values) || isMultisigCommit);
    const isDryRun =
      mode === "run"
      && !destructive
      && values
      && values.options
      && values.options["dry-run"] === true;
    const needsConfirm =
      mode === "run"
      && !isDryRun
      && (command.risk === "write" || command.risk === "network" || isMultisigRequest || destructive);

    if (destructive) {
      if (typeof secureConfirm === "function") {
        const approved = await secureConfirm({
          title: `Confirm destructive command: ${tool.binary} ${command.id}`,
          scope: `Command:\n  ${hintCommand}\n\nDirectory:\n  ${workingDir}\n\nThis command can permanently modify, commit, or delete data.`,
          phrase: "RUN DESTRUCTIVE",
        });
        if (!approved) return { accepted: false, reason: "cancelled" };
      } else if (dialog) {
        const parent = getParentWindow ? getParentWindow() : undefined;
        const choice = await dialog.showMessageBox(parent, {
          type: "warning",
          title: `Confirm destructive ${tool.name} command`,
          message: `Run "${hintCommand}"?`,
          detail: `Working directory: ${workingDir}\nThis action may permanently modify or delete data.`,
          buttons: ["Cancel", "Run Destructive Command"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (choice.response !== 1) return { accepted: false, reason: "cancelled" };
      }
    } else if (needsConfirm && dialog) {
      const parent = getParentWindow ? getParentWindow() : undefined;
      const choice = await dialog.showMessageBox(parent, {
        type: "question",
        title: `Run ${tool.name}`,
        message: `Run "${hintCommand}"?`,
        detail: `Working directory: ${workingDir}\nRisk level: ${command.risk}`,
        buttons: ["Cancel", "Run Command"],
        defaultId: 1,
        cancelId: 0,
        noLink: true,
      });
      if (choice.response !== 1) {
        return { accepted: false, reason: "cancelled" };
      }
    }

    if (processManager.isBusy()) {
      throw new Error("A tool command is already running");
    }

    const toolchain = await getToolchainState();
    const prependPath = [];
    if (projectPath) prependPath.push(path.join(projectPath, "node_modules", ".bin"));
    if (toolchain.pearPath) prependPath.push(path.dirname(toolchain.pearPath));

    const parseJson = Boolean(
      mode === "run"
      && tool.supportsJson
      && values
      && values.options
      && values.options.json === true,
    );

    const runId = processManager.start(liveTool.executablePath, argv, workingDir, {
      parseJson,
      envOverrides: toolchain.envOverrides || null,
      prependPath,
    });

    return {
      accepted: true,
      runId,
      toolId,
      commandId,
      argv,
      hintCommand,
      cwd: workingDir,
    };
  }

  async function cancelTool({ runId }) {
    if (typeof runId !== "string" || !runId) throw new TypeError("runId is required");
    const cancelled = await processManager.cancel(runId);
    return { cancelled, runId };
  }

  return {
    listTools,
    runTool,
    cancelTool,
  };
}

module.exports = { createToolRunnerService, formatHintCommand };

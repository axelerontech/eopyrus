"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { spawn: nodeSpawn } = require("node:child_process");
const { sanitizedEnvironment, sanitizedPath } = require("../environment");

const CONTROL_CHARS = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/u;

function posixSingleQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function cleanText(value, maxLength = 2048) {
  if (typeof value !== "string") return "";
  if (CONTROL_CHARS.test(value)) {
    throw new TypeError("Terminal text contains invalid control characters");
  }
  return value.trim().slice(0, maxLength);
}

function buildPrependPaths({ pearPath = null, barePath = null, projectPath = null, extraDirs = [] }) {
  const dirs = [];
  if (projectPath && path.isAbsolute(projectPath)) {
    dirs.push(path.join(projectPath, "node_modules", ".bin"));
  }
  if (pearPath && path.isAbsolute(pearPath)) {
    dirs.push(path.dirname(pearPath));
  }
  if (barePath && path.isAbsolute(barePath)) {
    dirs.push(path.dirname(barePath));
  }
  for (const dir of extraDirs) {
    if (typeof dir === "string" && path.isAbsolute(dir)) dirs.push(dir);
  }
  return dirs;
}

function formatBanner({ cwd, pearPath, pearVersion, hintCommand }) {
  const lines = [
    "Eopyrus — Pear / Hyper / Bare Ecosystem Terminal",
    pearPath
      ? `Pear: ${pearPath}${pearVersion ? ` (v${pearVersion})` : ""}`
      : "Pear: not found in PATH (check Runtime Settings in Eopyrus)",
    `Directory: ${cwd}`,
  ];
  if (hintCommand) {
    lines.push("", "Suggested command (review before running):", `  ${hintCommand}`);
  }
  lines.push("");
  return lines.join("\n");
}

function findFirstExecutable(candidates, pathValue, platform) {
  const delimiter = platform === "win32" ? ";" : ":";
  const pathDirs = typeof pathValue === "string" ? pathValue.split(delimiter).filter(Boolean) : [];
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate)) {
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // Continue probing.
      }
      continue;
    }
    for (const dir of pathDirs) {
      const full = path.join(dir, candidate);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {
        // Continue probing.
      }
    }
  }
  return null;
}

function buildMacScript({ cwd, pathValue, banner }) {
  const lines = [
    "#!/bin/sh",
    "rm -f -- \"$0\"",
    `export PATH=${posixSingleQuote(pathValue)}`,
    `cd ${posixSingleQuote(cwd)} || exit 1`,
    `printf '%s\\n' ${posixSingleQuote(banner)}`,
    'TARGET_SHELL="${SHELL:-/bin/zsh}"',
    'if [ ! -x "$TARGET_SHELL" ]; then TARGET_SHELL="/bin/sh"; fi',
    'exec "$TARGET_SHELL" -i',
    "",
  ];
  return lines.join("\n");
}

function buildTerminalLaunchPlan({
  platform = process.platform,
  cwd,
  pearPath = null,
  pearVersion = null,
  barePath = null,
  projectPath = null,
  hintCommand = "",
  env = process.env,
  findExecutable = findFirstExecutable,
} = {}) {
  const safeCwd = typeof cwd === "string" && path.isAbsolute(cwd) ? cwd : os.homedir();
  const safeHint = cleanText(hintCommand, 2048);
  const prependDirs = buildPrependPaths({ pearPath, barePath, projectPath });
  const banner = formatBanner({ cwd: safeCwd, pearPath, pearVersion, hintCommand: safeHint });
  const mergedEnv = sanitizedEnvironment(env, {
    platform,
    prependPath: prependDirs,
    overrides: {
      PYRUS_TERMINAL_BANNER: banner,
      ...(safeHint ? { PYRUS_HINT_COMMAND: safeHint } : {}),
    },
  });
  const effectivePath = mergedEnv.PATH || sanitizedPath(env.PATH || "", platform, prependDirs);

  if (platform === "darwin") {
    return Object.freeze({
      platform,
      kind: "macos-command-script",
      executable: "/usr/bin/open",
      cwd: safeCwd,
      env: mergedEnv,
      banner,
      hintCommand: safeHint,
      scriptContent: buildMacScript({ cwd: safeCwd, pathValue: effectivePath, banner }),
    });
  }

  if (platform === "win32") {
    const sysRoot = env.SystemRoot || env.SYSTEMROOT || "C:\\Windows";
    const wt = findExecutable(["wt.exe"], env.PATH || "", "win32");
    const powershell = findExecutable(
      ["pwsh.exe", path.win32.join(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")],
      env.PATH || "",
      "win32",
    );
    const cmd = findExecutable(
      [path.win32.join(sysRoot, "System32", "cmd.exe")],
      env.PATH || "",
      "win32",
    );

    // Static PowerShell snippet reads banner safely from env without shell interpolation.
    const psSnippet = "Write-Host $env:PYRUS_TERMINAL_BANNER";
    if (wt && powershell) {
      return Object.freeze({
        platform,
        kind: "windows-terminal",
        executable: wt,
        argv: ["-d", safeCwd, powershell, "-NoLogo", "-NoExit", "-Command", psSnippet],
        cwd: safeCwd,
        env: mergedEnv,
        banner,
        hintCommand: safeHint,
      });
    }
    if (powershell) {
      return Object.freeze({
        platform,
        kind: "windows-powershell",
        executable: powershell,
        argv: ["-NoLogo", "-NoExit", "-Command", psSnippet],
        cwd: safeCwd,
        env: mergedEnv,
        banner,
        hintCommand: safeHint,
      });
    }
    if (cmd) {
      return Object.freeze({
        platform,
        kind: "windows-cmd",
        executable: cmd,
        argv: ["/K", "echo Eopyrus Pear Terminal ready."],
        cwd: safeCwd,
        env: mergedEnv,
        banner,
        hintCommand: safeHint,
      });
    }
    throw new Error("No Windows terminal executable (wt.exe, powershell.exe, or cmd.exe) was found");
  }

  // Linux / BSD desktop terminals
  const shellPath =
    typeof env.SHELL === "string" && path.isAbsolute(env.SHELL) ? env.SHELL : "/bin/sh";
  const staticInit = 'printf "%s\\n" "$PYRUS_TERMINAL_BANNER"; exec "$0" -i';
  const linuxCandidates = [
    { bin: "x-terminal-emulator", args: (e) => ["-e", shellPath, "-c", staticInit, shellPath] },
    { bin: "gnome-terminal", args: () => ["--", shellPath, "-c", staticInit, shellPath] },
    { bin: "konsole", args: () => ["-e", shellPath, "-c", staticInit, shellPath] },
    { bin: "xfce4-terminal", args: () => ["-x", shellPath, "-c", staticInit, shellPath] },
    { bin: "alacritty", args: () => ["-e", shellPath, "-c", staticInit, shellPath] },
    { bin: "kitty", args: () => [shellPath, "-c", staticInit, shellPath] },
    { bin: "wezterm", args: () => ["start", "--", shellPath, "-c", staticInit, shellPath] },
    { bin: "xterm", args: () => ["-e", shellPath, "-c", staticInit, shellPath] },
  ];

  for (const candidate of linuxCandidates) {
    const resolved = findExecutable([candidate.bin], env.PATH || "", platform);
    if (resolved) {
      return Object.freeze({
        platform,
        kind: `linux-${candidate.bin}`,
        executable: resolved,
        argv: candidate.args(resolved),
        cwd: safeCwd,
        env: mergedEnv,
        banner,
        hintCommand: safeHint,
      });
    }
  }

  throw new Error(
    "No supported desktop terminal emulator was found (tried x-terminal-emulator, gnome-terminal, konsole, xfce4-terminal, alacritty, kitty, wezterm, xterm)",
  );
}

async function openPearTerminal(options = {}) {
  const requestedCwd = options.cwd || options.projectPath || os.homedir();
  let canonicalCwd = os.homedir();
  if (typeof requestedCwd === "string" && path.isAbsolute(requestedCwd)) {
    try {
      const real = await fsp.realpath(requestedCwd);
      if ((await fsp.stat(real)).isDirectory()) canonicalCwd = real;
    } catch {
      canonicalCwd = os.homedir();
    }
  }

  const plan = buildTerminalLaunchPlan({
    ...options,
    cwd: canonicalCwd,
  });

  if (plan.kind === "macos-command-script") {
    const uid = typeof process.getuid === "function" ? process.getuid() : "user";
    const tempDir = path.join(os.tmpdir(), `pyrus-terminal-${uid}`);
    await fsp.mkdir(tempDir, { recursive: true, mode: 0o700 });
    await fsp.chmod(tempDir, 0o700).catch(() => {});
    const scriptPath = path.join(tempDir, `pear-shell-${randomBytes(8).toString("hex")}.command`);
    await fsp.writeFile(scriptPath, plan.scriptContent, { mode: 0o700, flag: "wx" });

    const child = nodeSpawn(plan.executable, ["-a", "Terminal", scriptPath], {
      shell: false,
      detached: true,
      stdio: "ignore",
      cwd: canonicalCwd,
      env: plan.env,
    });
    child.unref();

    return Object.freeze({
      opened: true,
      kind: plan.kind,
      cwd: canonicalCwd,
      hintCommand: plan.hintCommand || null,
    });
  }

  const child = nodeSpawn(plan.executable, plan.argv, {
    shell: false,
    detached: true,
    windowsHide: false,
    stdio: "ignore",
    cwd: canonicalCwd,
    env: plan.env,
  });
  child.unref();

  return Object.freeze({
    opened: true,
    kind: plan.kind,
    cwd: canonicalCwd,
    hintCommand: plan.hintCommand || null,
  });
}

module.exports = {
  buildMacScript,
  buildTerminalLaunchPlan,
  openPearTerminal,
  posixSingleQuote,
};

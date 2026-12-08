"use strict";

/**
 * Multi-platform Pear deployment builder for Eopyrus (Eye of Pyrus).
 *
 * Builds unsigned desktop bundles with `electron-builder` (never touching OS
 * signing credentials) and assembles a self-contained, gitignored Pear
 * deployment folder (`.pear-deployment/v<version>`) ready for `npm run pear:stage`
 * and `npm run pear:seed`.
 *
 * Usage:
 *   node scripts/pear-build.js
 *     -> macOS: builds darwin-arm64 + darwin-x64
 *     -> Linux: builds linux-x64 + linux-arm64 (AppImage)
 *     -> Windows: builds current arch MSIX (if supported)
 *
 *   node scripts/pear-build.js --targets=darwin-arm64,darwin-x64
 *   node scripts/pear-build.js --docker-linux   (on macOS with Docker Desktop running: adds linux-x64 + linux-arm64)
 *   node scripts/pear-build.js --stage-only --targets=linux-x64,linux-arm64 --stage-dir=pear-stage
 *   node scripts/pear-build.js --assemble=pear-stage [--target=/abs/out/dir]
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { discoverPearInstallation } = require("../src/main/toolchain/locator");

const ROOT = path.resolve(__dirname, "..");
const pkg = require("../package.json");
const APP_NAME = pkg.productName || pkg.name;

const TARGETS = Object.freeze({
  "darwin-arm64": {
    flag: "--darwin-arm64-app",
    builderArgs: ["--mac", "--arm64", "--dir"],
    findOutput: () => path.join(ROOT, "out", "mac-arm64", `${APP_NAME}.app`),
    stageName: `${APP_NAME}.app`,
  },
  "darwin-x64": {
    flag: "--darwin-x64-app",
    builderArgs: ["--mac", "--x64", "--dir"],
    findOutput: () => path.join(ROOT, "out", "mac", `${APP_NAME}.app`),
    stageName: `${APP_NAME}.app`,
  },
  "linux-x64": {
    flag: "--linux-x64-app",
    builderArgs: ["--linux", "AppImage", "--x64"],
    findOutput: () => findFileByExt(path.join(ROOT, "out"), ".AppImage"),
    stageName: `${APP_NAME}.AppImage`,
  },
  "linux-arm64": {
    flag: "--linux-arm64-app",
    builderArgs: ["--linux", "AppImage", "--arm64"],
    findOutput: () => findFileByExt(path.join(ROOT, "out"), ".AppImage"),
    stageName: `${APP_NAME}.AppImage`,
  },
  "win32-x64": {
    flag: "--win32-x64-app",
    builderArgs: ["--win", "msix", "--x64"],
    findOutput: () => findFileByExt(path.join(ROOT, "out"), ".msix"),
    stageName: `${APP_NAME}.msix`,
  },
  "win32-arm64": {
    flag: "--win32-arm64-app",
    builderArgs: ["--win", "msix", "--arm64"],
    findOutput: () => findFileByExt(path.join(ROOT, "out"), ".msix"),
    stageName: `${APP_NAME}.msix`,
  },
});

function findFileByExt(dir, ext) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const match = entries.find((entry) => entry.isFile() && entry.name.endsWith(ext));
  return match ? path.join(dir, match.name) : null;
}

function parseCliArgs(argv) {
  const opts = {
    targets: null,
    stageOnly: false,
    stageDir: null,
    assembleDir: null,
    targetDir: null,
    dockerLinux: false,
    skipRenderer: false,
  };
  for (const arg of argv) {
    if (arg.startsWith("--targets=")) {
      opts.targets = arg
        .slice("--targets=".length)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--stage-only") {
      opts.stageOnly = true;
    } else if (arg.startsWith("--stage-dir=")) {
      opts.stageDir = path.resolve(arg.slice("--stage-dir=".length));
    } else if (arg.startsWith("--assemble=")) {
      opts.assembleDir = path.resolve(arg.slice("--assemble=".length));
    } else if (arg.startsWith("--target=")) {
      opts.targetDir = path.resolve(arg.slice("--target=".length));
    } else if (arg === "--docker-linux") {
      opts.dockerLinux = true;
    } else if (arg === "--skip-renderer") {
      opts.skipRenderer = true;
    }
  }
  return opts;
}

function defaultTargetsForHost() {
  if (process.platform === "darwin") return ["darwin-arm64", "darwin-x64"];
  if (process.platform === "linux") return ["linux-x64", "linux-arm64"];
  const host = `${process.platform}-${process.arch}`;
  return TARGETS[host] ? [host] : [];
}

function runOrFail(command, args, options = {}) {
  const res = spawnSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
    shell: false,
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" },
    ...options,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

function copyArtifact(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.rmSync(dst, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  fs.cpSync(src, dst, { recursive: true, verbatimSymlinks: true });
}

function buildLocalTarget(host, stageDir) {
  const spec = TARGETS[host];
  if (!spec) {
    throw new Error(`Unsupported target host: ${host}`);
  }
  console.log(`\n[pear:build] Packaging unsigned ${APP_NAME} for ${host}…`);
  runOrFail(process.execPath, [path.join(ROOT, "scripts", "package.js"), ...spec.builderArgs]);

  const builtPath = spec.findOutput();
  if (!builtPath || !fs.existsSync(builtPath)) {
    throw new Error(`Expected built artifact for ${host} was not found in out/.`);
  }

  const destPath = path.join(stageDir, host, spec.stageName);
  copyArtifact(builtPath, destPath);
  if (spec.stageName.endsWith(".AppImage")) {
    fs.chmodSync(destPath, 0o755);
  }
  console.log(`[pear:build] Staged ${host} -> ${destPath}`);
  return destPath;
}

function buildLinuxTargetsInDocker(hosts, stageDir) {
  const dockerCheck = spawnSync("docker", ["info"], { stdio: "ignore", shell: false });
  if (dockerCheck.status !== 0) {
    throw new Error(
      "Docker daemon is not running. Start Colima (`colima start`) or Docker Desktop to use --docker-linux.",
    );
  }

  const targetArg = hosts.join(",");
  const containerStageDir = "/project/.pear-stage-docker";
  const hostStageDir = path.join(ROOT, ".pear-stage-docker");
  fs.rmSync(hostStageDir, { recursive: true, force: true });

  try {
    console.log(`\n[pear:build] Building Linux AppImages (${targetArg}) in Docker (native container arch)…`);
    runOrFail("docker", [
      "run",
      "--rm",
      "-v",
      `${ROOT}:/project`,
      "-v",
      "eopyrus-electron-cache:/root/.cache/electron",
      "-v",
      "eopyrus-eb-cache:/root/.cache/electron-builder",
      "-w",
      "/project",
      "node:22-bookworm-slim",
      "node",
      "scripts/pear-build.js",
      "--stage-only",
      "--skip-renderer",
      `--targets=${targetArg}`,
      `--stage-dir=${containerStageDir}`,
    ]);

    for (const host of hosts) {
      const spec = TARGETS[host];
      const src = path.join(hostStageDir, host, spec.stageName);
      if (!fs.existsSync(src)) {
        throw new Error(`Docker build did not produce ${src}`);
      }
      copyArtifact(src, path.join(stageDir, host, spec.stageName));
      fs.chmodSync(path.join(stageDir, host, spec.stageName), 0o755);
    }
  } finally {
    fs.rmSync(hostStageDir, { recursive: true, force: true });
  }
}

function discoverStagedTargets(stageDir) {
  const found = [];
  for (const [host, spec] of Object.entries(TARGETS)) {
    const candidate = path.join(stageDir, host, spec.stageName);
    if (fs.existsSync(candidate)) {
      found.push({ host, flag: spec.flag, artifactPath: candidate, stageName: spec.stageName });
    }
  }
  return found;
}

async function assembleDeployment(stageDir, targetDir) {
  const staged = discoverStagedTargets(stageDir);
  if (staged.length === 0) {
    throw new Error(`No staged platform artifacts found under ${stageDir}`);
  }

  fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  const pear = await discoverPearInstallation();

  if (pear) {
    console.log(`\n[pear:build] Running pear build (${staged.map((s) => s.host).join(", ")}) -> ${targetDir}`);
    const buildArgs = [
      "build",
      "--package",
      path.join(ROOT, "package.json"),
      "--target",
      targetDir,
    ];
    for (const item of staged) {
      buildArgs.push(item.flag, item.artifactPath);
    }
    runOrFail(pear.path, buildArgs, { cwd: path.dirname(targetDir) });
  } else {
    console.log(`\n[pear:build] Pear CLI not present — assembling by-arch layout directly -> ${targetDir}`);
    fs.mkdirSync(path.join(targetDir, "by-arch"), { recursive: true });
    fs.copyFileSync(path.join(ROOT, "package.json"), path.join(targetDir, "package.json"));
    for (const item of staged) {
      const dst = path.join(targetDir, "by-arch", item.host, "app", item.stageName);
      copyArtifact(item.artifactPath, dst);
      if (item.stageName.endsWith(".AppImage")) {
        fs.chmodSync(dst, 0o755);
      }
    }
  }

  const changelogSrc = path.join(ROOT, "CHANGELOG.md");
  if (fs.existsSync(changelogSrc)) {
    fs.copyFileSync(changelogSrc, path.join(targetDir, "CHANGELOG.md"));
  }

  console.log("");
  console.log(`[pear:build] Deployment folder ready at: ${targetDir}`);
  console.log(`[pear:build] Included targets: ${staged.map((s) => s.host).join(", ")}`);
  console.log("Next steps to publish over pear://:");
  console.log("  npm run pear:stage -- --dry-run   # preview changes");
  console.log("  npm run pear:stage                # stage onto package.json#upgrade");
  console.log("  npm run pear:seed                 # seed over Hyperswarm");
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  // Self-contained inside gitignored `.pear-deployment/` (excluded from build.files & security scan).
  const targetDir = opts.targetDir || path.join(ROOT, ".pear-deployment", `v${pkg.version}`);

  if (opts.assembleDir) {
    await assembleDeployment(opts.assembleDir, targetDir);
    return;
  }

  const requestedTargets = opts.targets && opts.targets.length > 0 ? opts.targets : defaultTargetsForHost();
  if (requestedTargets.length === 0) {
    throw new Error(`No default build targets for host ${process.platform}-${process.arch}`);
  }

  if (!opts.skipRenderer) {
    console.log(`[pear:build] Building renderer once for ${APP_NAME} v${pkg.version}…`);
    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
    runOrFail(npmCmd, ["run", "build:renderer"]);
  }

  const ownedTempStage = !opts.stageDir;
  const stageDir = opts.stageDir || fs.mkdtempSync(path.join(os.tmpdir(), `${pkg.name}-pear-stage-`));
  fs.mkdirSync(stageDir, { recursive: true });

  try {
    for (const host of requestedTargets) {
      buildLocalTarget(host, stageDir);
    }

    if (opts.dockerLinux && process.platform === "darwin") {
      const linuxHosts = ["linux-x64", "linux-arm64"].filter((h) => !requestedTargets.includes(h));
      if (linuxHosts.length > 0) {
        buildLinuxTargetsInDocker(linuxHosts, stageDir);
      }
    }

    if (opts.stageOnly) {
      console.log(`[pear:build] Stage-only complete: ${stageDir}`);
      return;
    }

    await assembleDeployment(stageDir, targetDir);
  } finally {
    fs.rmSync(path.join(ROOT, "out"), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    if (ownedTempStage) {
      fs.rmSync(stageDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}

main().catch((error) => {
  console.error("[pear:build]", error && error.message ? error.message : error);
  process.exit(1);
});

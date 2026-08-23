"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { flipFuses, FuseVersion, FuseV1Options } = require("@electron/fuses");

const ARCH_NAMES = Object.freeze({
  0: "ia32",
  1: "x64",
  2: "armv7l",
  3: "arm64",
  4: "universal",
});

function electronBinaryPath(context) {
  const productName = context.packager.appInfo.productFilename;

  if (context.electronPlatformName === "darwin") {
    return path.join(
      context.appOutDir,
      `${productName}.app`,
      "Contents",
      "MacOS",
      productName,
    );
  }

  const executableName = context.packager.executableName || productName;
  return path.join(
    context.appOutDir,
    `${executableName}${context.electronPlatformName === "win32" ? ".exe" : ""}`,
  );
}

function unpackedNodeModulesPath(context) {
  const productName = context.packager.appInfo.productFilename;
  if (context.electronPlatformName === "darwin") {
    return path.join(
      context.appOutDir,
      `${productName}.app`,
      "Contents",
      "Resources",
      "app.asar.unpacked",
      "node_modules",
    );
  }
  return path.join(
    context.appOutDir,
    "resources",
    "app.asar.unpacked",
    "node_modules",
  );
}

function allowedTargetHosts(platform, arch) {
  const archName = typeof arch === "string" ? arch : ARCH_NAMES[arch] || null;
  if (!platform || !archName) return null;
  if (platform === "darwin" && archName === "universal") {
    return new Set(["darwin-arm64", "darwin-x64"]);
  }
  return new Set([`${platform}-${archName}`]);
}

function prunePrebuildsInDir(rootDir, allowedHosts) {
  if (!allowedHosts || !fs.existsSync(rootDir)) return 0;
  let removed = 0;
  const stack = [rootDir];

  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(dir, entry.name);

      if (entry.name === "prebuilds") {
        let targets;
        try {
          targets = fs.readdirSync(fullPath, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const target of targets) {
          if (!target.isDirectory()) continue;
          if (!/^(?:darwin|linux|win32|android|ios|freebsd|openbsd)-[a-z0-9-]+$/u.test(target.name)) {
            continue;
          }
          if (!allowedHosts.has(target.name)) {
            fs.rmSync(path.join(fullPath, target.name), { recursive: true, force: true });
            removed += 1;
          }
        }
        continue;
      }

      const koffiMatch = entry.name.match(/^koffi-((?:darwin|linux|win32|freebsd|openbsd)-[a-z0-9]+)$/u);
      if (koffiMatch && !allowedHosts.has(koffiMatch[1])) {
        fs.rmSync(fullPath, { recursive: true, force: true });
        removed += 1;
        continue;
      }

      stack.push(fullPath);
    }
  }
  return removed;
}

module.exports = async function hardenElectron(context) {
  const allowedHosts = allowedTargetHosts(context.electronPlatformName, context.arch);
  const unpackedModules = unpackedNodeModulesPath(context);
  prunePrebuildsInDir(unpackedModules, allowedHosts);

  // Changing fuse bits invalidates Electron's existing macOS code signature.
  // macOS arm64 then refuses to launch the binary unless it is signed again,
  // which this project explicitly forbids. Runtime hardening remains enabled.
  if (context.electronPlatformName === "darwin") return;

  await flipFuses(electronBinaryPath(context), {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
};

module.exports.electronBinaryPath = electronBinaryPath;
module.exports.prunePrebuildsInDir = prunePrebuildsInDir;
module.exports.allowedTargetHosts = allowedTargetHosts;

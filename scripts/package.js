"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const fileSystem = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const CREDENTIAL_VARIABLES = Object.freeze([
  "APPLE_API_ISSUER",
  "APPLE_API_KEY",
  "APPLE_API_KEY_ID",
  "APPLE_APP_SPECIFIC_PASSWORD",
  "APPLE_ID",
  "APPLE_TEAM_ID",
  "CSC_KEY_PASSWORD",
  "CSC_LINK",
  "CSC_NAME",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "WIN_CSC_KEY_PASSWORD",
  "WIN_CSC_LINK",
]);

const environment = { ...process.env };
for (const name of CREDENTIAL_VARIABLES) delete environment[name];
environment.CSC_IDENTITY_AUTO_DISCOVERY = "false";

// Clean stale packaged bundles first so electron-builder never hits macOS ENOTEMPTY on re-runs.
fileSystem.rmSync(path.resolve("out"), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });

const builderCli = require.resolve("electron-builder/cli.js");
const builderArgs = process.argv.slice(2);
if (!builderArgs.includes("--publish") && !builderArgs.includes("-p")) {
  builderArgs.push("--publish", "never");
}
const child = spawn(process.execPath, [builderCli, ...builderArgs], {
  env: environment,
  shell: false,
  stdio: "inherit",
  windowsHide: true,
});

child.once("error", (error) => {
  console.error(`Unable to start the packager: ${error.message}`);
  process.exitCode = 1;
});

async function writeChecksums() {
  const root = path.resolve("out");
  const extensions = new Set([".dmg", ".zip", ".exe", ".AppImage", ".deb", ".rpm", ".blockmap", ".yml"]);
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  const files = entries.filter((entry) => entry.isFile() && extensions.has(path.extname(entry.name)) && (path.extname(entry.name) !== ".yml" || /^latest(?:-.+)?\.yml$/u.test(entry.name))).map((entry) => path.join(root, entry.name));
  const lines = [];
  async function hashFile(filename) { return new Promise((resolve, reject) => { const hash = createHash("sha256"); const stream = fileSystem.createReadStream(filename); stream.on("data", (chunk) => hash.update(chunk)); stream.once("error", reject); stream.once("end", () => resolve(hash.digest("hex"))); }); }
  for (const filename of files.sort()) { const hash = await hashFile(filename); lines.push(`${hash}  ${path.relative(root, filename).replaceAll(path.sep, "/")}`); }
  if (lines.length) await fs.writeFile(path.join(root, "SHA256SUMS"), `${lines.join("\n")}\n`, { mode: 0o600 });
}

child.once("close", async (code, signal) => {
  if (signal) {
    console.error(`Packager stopped by signal ${signal}`);
    process.exitCode = 1;
    return;
  }
  if (code === 0) {
    try { await writeChecksums(); } catch (error) { console.error(`Unable to write artifact checksums: ${error.message}`); process.exitCode = 1; return; }
  }
  process.exitCode = code === 0 ? 0 : 1;
});

"use strict";

/**
 * Seeds Eopyrus's configured `package.json#upgrade` Pear link over Hyperswarm.
 *
 * Usage:
 *   npm run pear:seed
 *   npm run pear:seed -- --link=pear://<key>
 */

const { spawn } = require("node:child_process");
const { discoverPearInstallation } = require("../src/main/toolchain/locator");
const { isPearLink } = require("../src/main/pear/link");

const pkg = require("../package.json");

function parseArgs(argv) {
  const opts = {
    link: typeof pkg.upgrade === "string" ? pkg.upgrade.trim() : "",
  };
  for (const arg of argv) {
    if (arg.startsWith("--link=")) {
      opts.link = arg.slice("--link=".length).trim();
    } else {
      throw new Error(`Unsupported option: ${arg}`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.link || !isPearLink(opts.link)) {
    throw new Error(
      `A valid pear:// link is required (set package.json#upgrade or pass --link=pear://<key>).`,
    );
  }

  const pear = await discoverPearInstallation();
  if (!pear) {
    throw new Error("Pear CLI executable was not found in PATH or standard install locations.");
  }

  console.log(`[pear:seed] Seeding ${opts.link} (Ctrl+C to stop)…`);
  const child = spawn(pear.path, ["seed", opts.link], {
    stdio: "inherit",
    shell: false,
  });

  const forwardSignal = (signal) => {
    try {
      child.kill(signal);
    } catch {
      // Child already exited.
    }
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.once("error", (error) => {
    console.error("[pear:seed]", error.message);
    process.exit(1);
  });
  child.once("close", (code) => {
    process.exit(code ?? 0);
  });
}

main().catch((error) => {
  console.error("[pear:seed]", error && error.message ? error.message : error);
  process.exit(1);
});

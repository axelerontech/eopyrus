"use strict";

const { spawn } = require("child_process");

const runCommand = ([command, subcommand = ""], flags = []) => {
  const args = [command];

  if (subcommand) {
    args.push(subcommand);
  }

  args.push(...flags);
  console.log("pear", ...args);

  return new Promise((resolve, reject) => {
    const child = spawn("pear", args, { stdio: "inherit" });

    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }

      const reason = signal ? `signal ${signal}` : `exit code ${code}`;
      reject(new Error(`pear ${args.join(" ")} failed with ${reason}`));
    });
  });
};

const main = async (commands) => {
  for (const command of commands) {
    await runCommand([command]);
  }
};

const commandsList = [
  "touch",
  "stage",
  "build",
  "seed",
  "provision",
  "multisig",
  "info",
  "dump",
  "install",
  "data",
  "changelog",
  "sidecar",
  "gc",
  "cores",
  "versions",
]

main(commandsList).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});


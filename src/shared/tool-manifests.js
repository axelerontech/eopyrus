"use strict";

const { LIMITS } = require("./contracts");

const {
  MAX_ARGUMENT_LENGTH,
  MAX_ARGUMENTS,
  MAX_TOTAL_ARGUMENT_LENGTH,
} = LIMITS;

const RISKS = new Set(["read", "write", "network", "destructive", "tty"]);
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

const ARCH_TARGET_CHOICES = Object.freeze([
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
  "win32-x64",
  "win32-arm64",
  "ios-arm64",
  "ios-arm64-simulator",
  "ios-x64-simulator",
  "android-arm64",
]);

function positional(id, label, description, required = false, extra = {}) {
  return { id, label, description, type: "string", required, ...extra };
}

function option(id, label, description, type, extra = {}) {
  return { id, label, description, flag: `--${id}`, type, ...extra };
}

function jsonOption(extra = {}) {
  return option("json", "JSON output", "Emit structured newline-delimited JSON output", "boolean", extra);
}

function helpOption() {
  return option("help", "Show help", "Display command help", "boolean", { aliases: ["-h"] });
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const PEAR_COMMANDS = [
  {
    id: "touch",
    label: "Touch",
    group: "ship",
    description: "Generate a new writable Pear project link",
    risk: "write",
    minVersion: "3.2.0",
    guidedWorkspace: "projects",
    positionals: [],
    options: [
      jsonOption(),
      option("vanity", "Vanity prefix", "Generate a link starting with this z32 prefix", "string"),
      helpOption(),
    ],
  },
  {
    id: "stage",
    label: "Stage",
    group: "ship",
    description: "Sync local deployment directory changes into a Pear link",
    risk: "write",
    minVersion: "3.2.0",
    guidedWorkspace: "projects",
    positionals: [
      positional("link", "Pear link", "Target Pear link to stage into", true, { inputKind: "pear-link" }),
      positional("dir", "Directory", "Project or deployment directory to stage from", false, { default: ".", inputKind: "directory" }),
    ],
    options: [
      option("dry-run", "Dry run", "Preview changes without writing to the drive", "boolean", { aliases: ["-d"], default: true }),
      option("ignore", "Ignore paths", "Comma-separated paths to exclude from staging", "string"),
      option("purge", "Purge ignored", "Delete already-staged files that now match ignore rules", "boolean", { destructive: true }),
      option("only", "Only paths", "Only stage these comma-separated paths", "string"),
      option("skip-package-json", "Skip package.json", "Stage a directory without requiring package.json", "boolean", { minVersion: "3.8.0" }),
      option(
        "truncate",
        "Truncate version",
        "Destructive: truncate drive to this version length (later history is dropped)",
        "integer",
        { minimum: 0, destructive: true },
      ),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "build",
    label: "Build",
    group: "ship",
    description: "Assemble a multi-platform Pear deployment folder",
    risk: "write",
    minVersion: "3.2.0",
    guidedWorkspace: "projects",
    positionals: [],
    options: [
      option("package", "package.json path", "Path to project package.json", "string", { valueOptional: true, inputKind: "file" }),
      option("target", "Target directory", "Output deployment directory", "string", { valueOptional: true, inputKind: "directory" }),
      option("config", "pear.json path", "Path to project pear.json (required for mobile)", "string", { valueOptional: true, inputKind: "file", minVersion: "3.8.0" }),
      option("darwin-arm64-app", "macOS ARM64 app", "Path to macOS ARM64 .app bundle", "string", { valueOptional: true, inputKind: "directory" }),
      option("darwin-x64-app", "macOS x64 app", "Path to macOS x64 .app bundle", "string", { valueOptional: true, inputKind: "directory" }),
      option("linux-arm64-app", "Linux ARM64 app", "Path to Linux ARM64 app", "string", { valueOptional: true, inputKind: "file" }),
      option("linux-x64-app", "Linux x64 app", "Path to Linux x64 app", "string", { valueOptional: true, inputKind: "file" }),
      option("win32-x64-app", "Windows x64 app", "Path to Windows x64 app", "string", { valueOptional: true, inputKind: "directory" }),
      option("win32-arm64-app", "Windows ARM64 app", "Path to Windows ARM64 app", "string", { valueOptional: true, inputKind: "directory" }),
      option("ios-arm64", "iOS ARM64", "Path to iOS ARM64 OTA bundle folder", "string", { valueOptional: true, inputKind: "directory" }),
      option("ios-arm64-simulator", "iOS ARM64 simulator", "Path to iOS ARM64 simulator folder", "string", { valueOptional: true, inputKind: "directory" }),
      option("ios-x64-simulator", "iOS x64 simulator", "Path to iOS x64 simulator folder", "string", { valueOptional: true, inputKind: "directory" }),
      option("android-arm64", "Android ARM64", "Path to Android ARM64 OTA bundle folder", "string", { valueOptional: true, inputKind: "directory" }),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "make",
    label: "Make (CLI app)",
    group: "ship",
    description: "Build a standalone Bare/Pear CLI executable",
    risk: "write",
    minVersion: "3.7.0",
    guidedWorkspace: "projects",
    positionals: [
      positional("entry", "Entry point", "Optional entry file for the CLI app", false, { inputKind: "file" }),
    ],
    options: [
      option("host", "Target host", "Target platform-arch host", "enum", { choices: ARCH_TARGET_CHOICES }),
      option("path", "Output directory", "Directory to place the compiled binary", "string", { inputKind: "directory" }),
      option("name", "Output file name", "Executable file name", "string"),
      option("no-install", "Skip CLI install", "Skip pear-make CLI installation", "boolean"),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "provision",
    label: "Provision",
    group: "ship",
    description: "Block-sync a versioned source release against production onto a staging target",
    risk: "network",
    minVersion: "3.2.0",
    guidedWorkspace: "projects",
    positionals: [
      positional("source-verlink", "Source versioned link", "Versioned source link (pear://<fork>.<len>.<key>)", true, { inputKind: "pear-link" }),
      positional("target-link", "Target link", "Writable target link from pear touch", true, { inputKind: "pear-link" }),
      positional("production-verlink", "Production versioned link", "Versioned production link to diff against", true, { inputKind: "pear-link" }),
    ],
    options: [
      option("dry-run", "Dry run", "Execute provision into a disposable target", "boolean", { aliases: ["-d"], default: true }),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "seed",
    label: "Seed",
    group: "network",
    description: "Announce a Pear link on Hyperswarm and serve blocks to peers",
    risk: "network",
    minVersion: "3.2.0",
    guidedWorkspace: "network",
    positionals: [
      positional("link", "Pear link", "Pear link to seed", true, { inputKind: "pear-link" }),
    ],
    options: [
      option("no-tty", "Plain output", "Print plain log lines instead of live terminal UI", "boolean", { default: true }),
      option("until-sync", "Wait for peer keys", "Exit once every listed peer key has synced", "string", { repeatable: true, inputKind: "peer-key" }),
      option("blind-peer", "Blind peer key", "Request this blind peer key to seed the drive", "string", { inputKind: "peer-key", minVersion: "3.8.0" }),
      option("stats-interval", "Stats interval (ms)", "Stats refresh interval in milliseconds", "integer", { minimum: 0 }),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "blind-peer",
    label: "Blind Peer",
    group: "network",
    description: "Start a blind peer server or request a blind peer to mirror a drive",
    risk: "network",
    minVersion: "3.8.0",
    guidedWorkspace: "network",
    positionals: [
      positional("command", "Action", "Blind peer subcommand", true, {
        type: "enum",
        choices: ["start", "request"],
      }),
      positional("key", "Drive key (for request)", "Pear link or key to request seeding for", false, { inputKind: "pear-link" }),
    ],
    options: [
      jsonOption({ beforePositionals: true }),
      option("trusted-peer", "Trusted peer key (for start)", "Peer key allowed to submit requests", "string", { inputKind: "peer-key" }),
      option("peer", "Blind peer key (for request)", "Remote blind peer key to request from", "string", { inputKind: "peer-key" }),
      option("core-only", "Core only", "Request only the db core without blobs", "boolean"),
      helpOption(),
    ],
  },
  {
    id: "blind-relay",
    label: "Blind Relay",
    group: "network",
    description: "Run a blind relay for peers that cannot hole-punch",
    risk: "network",
    minVersion: "3.8.0",
    guidedWorkspace: "network",
    positionals: [
      positional("command", "Action", "Relay subcommand", true, {
        type: "enum",
        choices: ["start"],
        default: "start",
      }),
    ],
    options: [
      option("no-tty", "Plain output", "Print plain log lines instead of live terminal UI", "boolean", { default: true }),
      option("stats-interval", "Stats interval (ms)", "Stats refresh interval in milliseconds", "integer", { minimum: 0 }),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "identity",
    label: "Identity",
    group: "network",
    description: "Display local network public keys (seed, blind-relay, blind-peer)",
    risk: "read",
    minVersion: "3.8.0",
    guidedWorkspace: "network",
    positionals: [
      positional("command", "Key type", "Specific local network key to print", true, {
        type: "enum",
        choices: ["seed", "blind-relay", "blind-peer", "blind-peer-client"],
        default: "seed",
      }),
    ],
    options: [jsonOption({ beforePositionals: true }), helpOption()],
  },
  {
    id: "multisig",
    label: "Multisig",
    group: "ship",
    description: "Quorum-based cryptographic cosigning for production releases",
    risk: "tty",
    minVersion: "3.2.0",
    guidedWorkspace: "projects",
    interactiveCommands: ["keys", "sign"],
    positionals: [
      positional("command", "Command", "Multisig operation", false, {
        type: "enum",
        choices: ["keys", "link", "request", "sign", "verify", "commit"],
      }),
    ],
    options: [
      option("config", "pear.json path", "Path to project pear.json", "string", { inputKind: "file" }),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "info",
    label: "Info",
    group: "inspect",
    description: "Inspect project metadata, manifest, targets, and multisig policy",
    risk: "read",
    minVersion: "3.2.0",
    guidedWorkspace: "applications",
    positionals: [
      positional("link", "Pear link", "Optional Pear link to inspect (omit for platform info)", false, { inputKind: "pear-link" }),
      positional("dir", "Directory", "Optional local project directory", false, { inputKind: "directory" }),
    ],
    options: [
      option("metadata", "Metadata", "Print project metadata", "boolean"),
      option("manifest", "Manifest", "Print app manifest", "boolean"),
      option("multisig", "Multisig", "Print multisig quorum and signing keys", "boolean"),
      option("key", "View key", "Print the view key", "boolean"),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "dump",
    label: "Dump",
    group: "inspect",
    description: "List or export files from a Pear link into a local directory",
    risk: "write",
    minVersion: "3.2.0",
    guidedWorkspace: "applications",
    positionals: [
      positional("link", "Source link", "Pear link, file: URL, or directory to dump from", true, { inputKind: "pear-link" }),
      positional("dir", "Destination", "Target directory (or - for stdout listing)", false, { allowLeadingDash: true, inputKind: "directory" }),
    ],
    options: [
      option("list", "List only", "List paths inside the drive without writing files", "boolean"),
      option("dry-run", "Dry run", "Preview without writing files", "boolean", { aliases: ["-d"] }),
      option("checkout", "Checkout length", "Dump the drive at this version length", "integer", { minimum: 0 }),
      option("only", "Only paths", "Only dump these comma-separated paths", "string"),
      option("force", "Force overwrite", "Overwrite existing files at destination", "boolean", { aliases: ["-f"], destructive: true }),
      option("no-prune", "Keep extra files", "Do not delete destination files missing from source", "boolean"),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "install",
    label: "Install",
    group: "inspect",
    description: "Install a native Pear application from peers",
    risk: "network",
    minVersion: "3.2.0",
    guidedWorkspace: "applications",
    positionals: [
      positional("link", "Pear link", "Pear application link to install", true, { inputKind: "pear-link" }),
    ],
    options: [
      option("arch", "Target architecture", "Override target platform-arch", "enum", { choices: ARCH_TARGET_CHOICES, minVersion: "3.8.0" }),
      option("only", "Only paths", "Filter by app filenames", "string"),
      option("timeout", "Timeout (seconds)", "Override network timeout (default 30s)", "integer", { minimum: 0 }),
      option("to", "Target directory", "Override install target directory", "string", { inputKind: "directory" }),
      option("dht-bootstrap", "DHT bootstrap", "Custom DHT bootstrap nodes", "string"),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "changelog",
    label: "Changelog",
    group: "inspect",
    description: "View published changelog entries for a Pear link",
    risk: "read",
    minVersion: "3.2.0",
    guidedWorkspace: "applications",
    positionals: [
      positional("link", "Pear link", "Optional Pear link (omit for platform changelog)", false, { inputKind: "pear-link" }),
    ],
    options: [
      option("max", "Maximum entries", "Maximum entries to display", "integer", { aliases: ["-m"], default: 10, minimum: 0 }),
      option("of", "SemVer range", "Show entries matching this SemVer range", "string", { default: "^*" }),
      option("full", "Full changelog", "Show the entire changelog", "boolean"),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "cores",
    label: "Cores",
    group: "platform",
    description: "List platform corestore Hypercores and byte usage",
    risk: "read",
    minVersion: "3.2.0",
    guidedWorkspace: "diagnostics",
    positionals: [],
    options: [
      option("all-cores", "Include empty cores", "List all cores, including empty ones", "boolean"),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "data",
    label: "Data",
    group: "platform",
    description: "Inspect local platform HyperDB caches (DHT & multisig)",
    risk: "read",
    minVersion: "3.2.0",
    guidedWorkspace: "diagnostics",
    positionals: [
      positional("command", "Database area", "Database section to inspect", false, {
        type: "enum",
        choices: ["dht", "multisig"],
      }),
    ],
    options: [jsonOption({ beforePositionals: true }), helpOption()],
  },
  {
    id: "versions",
    label: "Versions",
    group: "platform",
    description: "Display Pear platform, Bare runtime, native library, and module versions",
    risk: "read",
    minVersion: "3.2.0",
    guidedWorkspace: "diagnostics",
    positionals: [],
    options: [
      option("modules", "Include modules", "Include bundled module versions", "boolean", { aliases: ["-m"] }),
      jsonOption(),
      helpOption(),
    ],
  },
  {
    id: "gc",
    label: "Garbage Collection",
    group: "platform",
    description: "Clear local Corestore cores for a link or app name",
    risk: "destructive",
    minVersion: "3.2.0",
    guidedWorkspace: "applications",
    positionals: [
      positional("command", "Resource type", "Resource type to clear", true, {
        type: "enum",
        choices: ["cores"],
        default: "cores",
      }),
      positional("target", "Link or app name", "Pear link or app name whose local cores should be cleared", true, { inputKind: "pear-link" }),
    ],
    options: [
      jsonOption({ beforePositionals: true }),
      option("force", "Force writable", "Clear writable cores without confirmation", "boolean", { aliases: ["-f"], destructive: true }),
      helpOption(),
    ],
  },
  {
    id: "sidecar",
    label: "Sidecar",
    group: "platform",
    description: "Run the Pear sidecar in a terminal or shut down the running daemon",
    risk: "tty",
    minVersion: "3.2.0",
    guidedWorkspace: "diagnostics",
    interactiveOnly: true,
    positionals: [
      positional("command", "Action", "Sidecar action", false, {
        type: "enum",
        choices: ["shutdown"],
      }),
    ],
    options: [
      option("log-level", "Log level", "Verbosity level (0=off, 1=error, 2=info, 3=trace)", "enum", {
        choices: ["0", "1", "2", "3"],
      }),
      helpOption(),
    ],
  },
];

const ECOSYSTEM_TOOLS = deepFreeze([
  {
    id: "pear",
    name: "Pear CLI",
    binary: "pear",
    category: "platform",
    description: "Core Pear v3 release, P2P networking, installation, and platform CLI",
    supportsJson: true,
    commands: PEAR_COMMANDS,
  },
  {
    id: "bare",
    name: "Bare Runtime",
    binary: "bare",
    category: "runtime",
    description: "Holepunch modular JavaScript runtime for desktop, mobile, and P2P workers",
    supportsJson: false,
    commands: [
      {
        id: "run",
        bareDefaultEntry: true,
        label: "Run Bare Script",
        group: "runtime",
        description: "Execute a local JavaScript entrypoint using the Bare runtime",
        risk: "write",
        positionals: [
          positional("entry", "Entry file", "JavaScript entrypoint to run with Bare", true, { inputKind: "file" }),
        ],
        options: [helpOption()],
      },
      {
        id: "version",
        bareVersionFlag: true,
        label: "Bare Version",
        group: "runtime",
        description: "Print the installed Bare runtime version",
        risk: "read",
        positionals: [],
        options: [],
      },
    ],
  },
  {
    id: "bare-build",
    name: "bare-build",
    binary: "bare-build",
    category: "build",
    description: "Compile a Bare application into native desktop/mobile bundles or standalone executables",
    supportsJson: false,
    commands: [
      {
        id: "build",
        omitCommandId: true,
        label: "Compile Bare App",
        group: "ship",
        description: "Run bare-build against a project entry or configuration",
        risk: "write",
        positionals: [
          positional("entry", "Entry file", "Optional application entrypoint", false, { inputKind: "file" }),
        ],
        options: [
          option("standalone", "Standalone binary", "Bundle Bare runtime into a single standalone executable", "boolean", { default: true }),
          option("host", "Target host", "Target platform-arch host", "enum", { choices: ARCH_TARGET_CHOICES }),
          option("out", "Output directory", "Build output directory", "string", { inputKind: "directory" }),
          option("name", "App name", "Output application name", "string"),
          option("identifier", "Bundle ID", "Application bundle identifier", "string"),
          helpOption(),
        ],
      },
    ],
  },
  {
    id: "bare-pack",
    name: "bare-pack",
    binary: "bare-pack",
    category: "build",
    description: "Bundle a Bare JavaScript module graph and addons into a single bundle artifact",
    supportsJson: false,
    commands: [
      {
        id: "pack",
        omitCommandId: true,
        label: "Pack Bare Bundle",
        group: "ship",
        description: "Pre-resolve imports and emit a bare-bundle file",
        risk: "write",
        positionals: [
          positional("entry", "Entry file", "Entrypoint module to bundle", true, { inputKind: "file" }),
        ],
        options: [
          option("out", "Output file", "Destination bundle file path", "string", { inputKind: "file" }),
          option("host", "Target host", "Target platform-arch for native addons", "enum", { choices: ARCH_TARGET_CHOICES }),
          option("linked", "Linked bundle", "Emit a linked bundle", "boolean"),
          helpOption(),
        ],
      },
    ],
  },
  {
    id: "pear-ci",
    name: "pear-ci",
    binary: "pear-ci",
    category: "ci",
    description: "Stateless Hyperdrive staging utility for CI/CD pipelines",
    supportsJson: false,
    commands: [
      {
        id: "run",
        omitCommandId: true,
        label: "Run pear-ci",
        group: "ship",
        description: "Inspect or execute pear-ci against a local directory",
        risk: "network",
        positionals: [],
        options: [
          option("dir", "Directory", "Directory to stage", "string", { inputKind: "directory" }),
          helpOption(),
        ],
      },
    ],
  },
  {
    id: "pear-make",
    name: "pear-make",
    binary: "pear-make",
    category: "build",
    description: "Standalone Bare CLI executable compiler used by pear make",
    supportsJson: false,
    commands: [
      {
        id: "make",
        omitCommandId: true,
        label: "Build CLI Executable",
        group: "ship",
        description: "Compile a Bare CLI entrypoint into a standalone executable",
        risk: "write",
        positionals: [
          positional("entry", "Entry point", "CLI entrypoint script", false, { inputKind: "file" }),
        ],
        options: [
          option("host", "Target host", "Target platform-arch host", "enum", { choices: ARCH_TARGET_CHOICES }),
          option("path", "Output directory", "Output directory", "string", { inputKind: "directory" }),
          option("name", "Output name", "Output executable name", "string"),
          helpOption(),
        ],
      },
    ],
  },
  {
    id: "pear-build",
    name: "pear-build",
    binary: "pear-build",
    category: "build",
    description: "Standalone Pear desktop/mobile deployment bundler",
    supportsJson: false,
    commands: [
      {
        id: "build",
        omitCommandId: true,
        label: "Build Deployment Folder",
        group: "ship",
        description: "Run pear-build directly to assemble a deployment directory",
        risk: "write",
        positionals: [],
        options: [
          option("package", "package.json", "Path to package.json", "string", { inputKind: "file" }),
          option("target", "Target directory", "Output deployment directory", "string", { inputKind: "directory" }),
          option("config", "pear.json", "Path to pear.json", "string", { inputKind: "file" }),
          helpOption(),
        ],
      },
    ],
  },
]);

const TOOL_BY_ID = new Map(ECOSYSTEM_TOOLS.map((tool) => [tool.id, tool]));

function assertPlainObject(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${name} must be a plain object`);
  }
}

function assertKnownFields(value, allowed, name) {
  for (const field of Reflect.ownKeys(value)) {
    if (!allowed.has(field)) throw new TypeError(`Unknown ${name} field: ${String(field)}`);
  }
}

function assertString(value, name) {
  if (typeof value !== "string") throw new TypeError(`${name} must be a string`);
  if (CONTROL_CHARACTERS.test(value)) throw new TypeError(`${name} contains a control character`);
  if (value.length > MAX_ARGUMENT_LENGTH) {
    throw new RangeError(`${name} exceeds ${MAX_ARGUMENT_LENGTH} characters`);
  }
  return value;
}

function serializeValue(field, value, name) {
  if (field.type === "string") {
    const serialized = assertString(value, name);
    if (serialized.length === 0) throw new TypeError(`${name} must not be empty`);
    if (serialized.startsWith("-") && !(field.allowLeadingDash === true && serialized === "-")) {
      throw new TypeError(`${name} must not look like an option`);
    }
    return serialized;
  }

  if (field.type === "integer") {
    if (!Number.isSafeInteger(value)) throw new TypeError(`${name} must be a safe integer`);
    if (field.minimum !== undefined && value < field.minimum) {
      throw new RangeError(`${name} must be at least ${field.minimum}`);
    }
    return String(value);
  }

  if (field.type === "enum") {
    assertString(value, name);
    if (value.startsWith("-")) throw new TypeError(`${name} must not look like an option`);
    if (!field.choices.includes(value)) {
      throw new RangeError(`${name} must be one of: ${field.choices.join(", ")}`);
    }
    return value;
  }

  throw new TypeError(`Unsupported field type: ${field.type}`);
}

function getEcosystemTools() {
  return ECOSYSTEM_TOOLS;
}

function getTool(toolId) {
  assertString(toolId, "tool id");
  const tool = TOOL_BY_ID.get(toolId);
  if (!tool) throw new RangeError(`Unknown tool: ${toolId}`);
  return tool;
}

function getToolCommand(toolId, commandId) {
  const tool = getTool(toolId);
  assertString(commandId, "command id");
  const command = tool.commands.find((entry) => entry.id === commandId);
  if (!command) throw new RangeError(`Unknown command "${commandId}" for tool "${toolId}"`);
  return { tool, command };
}

function isCommandInteractive(toolId, commandId, values = {}) {
  const { command } = getToolCommand(toolId, commandId);
  if (command.interactiveOnly) return true;
  if (Array.isArray(command.interactiveCommands)) {
    const subcommand = values && values.positionals && values.positionals.command;
    if (subcommand && command.interactiveCommands.includes(subcommand)) return true;
  }
  return false;
}

function isCommandDestructive(toolId, commandId, values = {}) {
  const { command } = getToolCommand(toolId, commandId);
  if (command.risk === "destructive") return true;
  const opts = (values && values.options) || {};
  for (const field of command.options) {
    if (field.destructive && opts[field.id] !== undefined && opts[field.id] !== false) {
      return true;
    }
  }
  return false;
}

function buildToolArgv(toolId, commandId, values = {}) {
  const { command } = getToolCommand(toolId, commandId);
  assertPlainObject(values, "values");
  assertKnownFields(values, new Set(["positionals", "options"]), "values");

  const positionalValues = values.positionals === undefined ? {} : values.positionals;
  const optionValues = values.options === undefined ? {} : values.options;
  assertPlainObject(positionalValues, "values.positionals");
  assertPlainObject(optionValues, "values.options");

  const positionalById = new Map(command.positionals.map((field) => [field.id, field]));
  const optionById = new Map(command.options.map((field) => [field.id, field]));
  assertKnownFields(positionalValues, new Set(positionalById.keys()), "positional");
  assertKnownFields(optionValues, new Set(optionById.keys()), "option");

  const argv = [];
  let totalLength = 0;
  let omittedPositional = false;

  function append(...items) {
    if (argv.length + items.length > MAX_ARGUMENTS) {
      throw new RangeError(`Command exceeds ${MAX_ARGUMENTS} arguments`);
    }
    const addedLength = items.reduce((sum, item) => sum + item.length, 0);
    if (totalLength + addedLength > MAX_TOTAL_ARGUMENT_LENGTH) {
      throw new RangeError(`Command exceeds ${MAX_TOTAL_ARGUMENT_LENGTH} total characters`);
    }
    argv.push(...items);
    totalLength += addedLength;
  }

  if (command.bareVersionFlag) {
    append("--version");
    return argv;
  }

  if (!command.omitCommandId && !command.bareDefaultEntry) {
    append(command.id);
  }

  function appendOption(field) {
    if (!Object.hasOwn(optionValues, field.id) || optionValues[field.id] === undefined) return;
    const value = optionValues[field.id];

    if (field.type === "boolean") {
      if (typeof value !== "boolean") throw new TypeError(`option ${field.id} must be a boolean`);
      if (value) append(field.flag);
      return;
    }

    if (field.valueOptional && typeof value === "boolean") {
      if (value) append(field.flag);
      return;
    }

    if (field.repeatable) {
      if (!Array.isArray(value)) throw new TypeError(`option ${field.id} must be an array`);
      for (let index = 0; index < value.length; index += 1) {
        append(field.flag, serializeValue(field, value[index], `option ${field.id}[${index}]`));
      }
      return;
    }

    append(field.flag, serializeValue(field, value, `option ${field.id}`));
  }

  // Emit parent-level options (e.g. `pear identity --json seed`, `pear gc --json cores`) before subcommand positionals.
  for (const field of command.options) {
    if (field.beforePositionals) appendOption(field);
  }

  for (const field of command.positionals) {
    if (!Object.hasOwn(positionalValues, field.id) || positionalValues[field.id] === undefined) {
      if (field.required) throw new TypeError(`Missing required positional: ${field.id}`);
      omittedPositional = true;
      continue;
    }
    if (omittedPositional) {
      throw new TypeError(`Positional ${field.id} cannot follow an omitted positional`);
    }
    append(serializeValue(field, positionalValues[field.id], `positional ${field.id}`));
  }

  for (const field of command.options) {
    if (!field.beforePositionals) appendOption(field);
  }

  return argv;
}

for (const tool of ECOSYSTEM_TOOLS) {
  for (const command of tool.commands) {
    if (!RISKS.has(command.risk)) {
      throw new TypeError(`Invalid risk "${command.risk}" for ${tool.id}:${command.id}`);
    }
  }
}

module.exports = {
  ARCH_TARGET_CHOICES,
  ECOSYSTEM_TOOLS,
  PEAR_COMMANDS: TOOL_BY_ID.get("pear").commands,
  buildToolArgv,
  getEcosystemTools,
  getTool,
  getToolCommand,
  isCommandDestructive,
  isCommandInteractive,
};

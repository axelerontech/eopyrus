<p align="center">
  <img src="build/icon.png" alt="Eopyrus icon" width="96" height="96" />
</p>

<h1 align="center">Eopyrus</h1>

<p align="center">
  <strong>Eye of Pyrus</strong> — a local-first desktop seer &amp; operations studio for the <strong>Pear, Hyper, and Bare</strong> ecosystem.
</p>

---

## Install

Install Eopyrus directly over P2P using the Pear CLI:

```sh
pear install pear://5fr3hdtyws4okpz5n9kizawumfzikuzzbr4fbrgwjyuitu7fk3ay
```

### Supported platforms

| Platform | Architectures | Package | Self-updates (`pear-runtime`) |
| --- | --- | --- | --- |
| **macOS** | `arm64`, `x64` | `Eopyrus.app` via `pear install` | Yes (P2P OTA) |
| **Linux** | `x64`, `arm64` | Static FUSE3 `Eopyrus.AppImage` via `pear install` (no `libfuse2` required) | Yes (P2P OTA) |
| **Windows** | `x64` | Unsigned NSIS `.exe` installer from GitHub Actions / Releases *(temporary workaround until signed `.msix` is configured for `pear install`)* | Disabled on non-MSIX |

> **Preview note:** Early builds are currently unsigned. On macOS, `pear install` places `Eopyrus.app` locally without browser quarantine flags; on Windows, SmartScreen may warn on the temporary unsigned `.exe` installer.

### Prerequisites

- **Pear CLI v3.8.0+** installed on your machine (Eopyrus auto-detects Pear from your `PATH` and standard OS install folders, or you can pick a custom executable in **Runtime Settings**).
- Optional companion tools (`bare`, `bare-build`, `bare-pack`, `pear-make`, `pear-ci`, `pear-build`) are detected automatically when installed.

---

## What You Can Do

Eopyrus gives you one clear cockpit across six workspaces:

- **Home (`Cmd/Ctrl+1`)** — Live toolchain health, detected companion tools, quick actions, and recent operations.
- **Projects (`Cmd/Ctrl+2`)** — Register local Pear, Bare, or Electron projects; inspect hygiene warnings (secrets, placeholder `upgrade` links, stale `by-arch/` builds); apply reviewed `package.json` edits; stage, provision, and manage release lines and multisig governance (`hypercore-signing-request`).
- **Network & Infra (`Cmd/Ctrl+3`)** — Start, monitor, and stop `pear seed`, `blind-peer`, and `blind-relay` sessions with live peer counts, upload totals, and symmetric NAT warnings.
- **Apps & Links (`Cmd/Ctrl+4`)** — Discover every `pear://` application on your machine (installed desktop bundles like Keet as well as local Corestore drives) and inspect any `pear://` link with lazy Manifest & Changelog tabs.
- **Tool Wizard (`Cmd/Ctrl+5`)** — Schema-driven guided runner for all Pear v3.8+ commands and companion Bare/Holepunch tools, plus an **Open Pear Terminal** handoff into your native OS terminal.
- **Diagnostics (`Cmd/Ctrl+6`)** — Inspect local Corestore drives, operation history, runtime versions, and Eopyrus metadata.

### Useful shortcuts & launch flags

- **Keyboard shortcuts:** `Cmd/Ctrl+1..6` switch workspaces · `Cmd/Ctrl+,` opens Runtime Settings · `Esc` closes modals.
- **`--storage <dir>`** — Use a custom directory for Eopyrus data and `pear-runtime` updater storage.
- **`--no-updates`** — Launch without background P2P OTA update checks.
- **Updates:** When a newer release is available on `pear://`, Eopyrus downloads it in the background and shows an **Apply & Restart** banner (nothing restarts unexpectedly).

---

## Security & Privacy

- **100% local-first:** No cloud backend, no telemetry, no remote renderer network access (`default-src 'none'` CSP, sandboxed preload, `contextIsolation: true`, `nodeIntegration: false`).
- **Uses your installed Pear CLI:** Never bundles a stale or conflicting Pear runtime.
- **Guarded destructive actions:** Destructive commands require explicit typed confirmation passed over IPC (never via CLI arguments).
- **Cryptographic P2P updates:** Self-updates are verified against the Hypercore key in `package.json#upgrade` and never touch host OS signing credentials.

---

## Headless SDK

Eopyrus's core (toolchain discovery, capability probing, NDJSON transport, normalizers, project/release/multisig/network services) lives in [`src/sdk/index.js`](src/sdk/index.js) with **zero Electron dependencies**, so CLIs, CI scripts, and agents can reuse the same logic directly in Node.

---

## Contributing & Local Development

Requires **Node.js 22+**.

```sh
npm install
npm start        # Build renderer and launch Eopyrus locally
npm run demo     # Launch in safe simulated Demo Mode (no real Pear commands)
```

### Verification

```sh
npm test         # Run unit, SDK, security, and updater tests
npm run check    # Run static security scanner
npm run smoke    # Headless Electron renderer-ready smoke test
```

### Building, staging, and seeding Pear deployment bundles

```sh
npm run pear:build               # Host platforms (macOS: darwin-arm64 + darwin-x64; Linux: linux-x64 + linux-arm64)
npm run pear:build:all           # On macOS with Colima or Docker Desktop running: builds all 4 macOS + Linux targets
npm run pear:stage -- --dry-run  # Preview staging diff before publishing
npm run pear:stage               # Stage .pear-deployment/v<version> onto package.json#upgrade
npm run pear:seed                # Seed package.json#upgrade over Hyperswarm
```

Deployment bundles are written to the gitignored `.pear-deployment/v<version>` directory (excluded from Electron ASAR packaging and project scans so staging never self-inflates). Multi-platform releases are also automated on `v*` tags via **Pear Multi-Platform Release** (`.github/workflows/pear-release.yml`).

### PR guidelines

- Sign off commits (`git commit -s`).
- Keep `npm test`, `npm run check`, and `npm run smoke` passing.
- Keep local packaging strictly unsigned (`CSC_IDENTITY_AUTO_DISCOVERY=false`; never reference host Keychain or signing secrets in local scripts).

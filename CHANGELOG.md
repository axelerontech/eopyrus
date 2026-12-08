# Changelog

## 0.1.2

- Fixed Eopyrus app icon to a true transparent-corner 1024×1024 macOS HIG squircle PNG (removing opaque black edges on Dock and Linux launchers).
- Added user-focused `README.md` with Pear P2P install, platform matrix, workspace guide, and security overview.
- Automated multi-platform GitHub Release publishing (`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, temporary Windows NSIS `.exe`, Pear deployment bundle, and `SHA256SUMS`) on `v*` tag pushes.

## 0.1.1

- Renamed Pyrus to **Eopyrus** (Eye of Pyrus) with custom 512×512 app icon across Dock, window, macOS `.icns`, and Linux hicolor launchers.
- Enabled P2P OTA self-updates via `pear-runtime` (`pear://5fr3hdtyws4okpz5n9kizawumfzikuzzbr4fbrgwjyuitu7fk3ay`) with live update banner, Runtime Settings status card, and ASAR-unpacked Bare updater worker.
- Added multi-platform `pear:build` (`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`), Linux `Eopyrus.desktop` `pear install` support, foreign native prebuild pruning, and multi-platform GitHub Actions release workflow.
- Added global keyboard shortcuts (`Cmd/Ctrl+1..6`, `Cmd/Ctrl+,`, `Esc`).

## 0.1.0

- Initial Eopyrus (Eye of Pyrus) desktop seer & Electron-free SDK (`src/sdk/`) for the Pear, Hyper, and Bare ecosystem.
- Full Pear v3.8.0+ support (`touch`, `build`, `make`, `stage`, `provision`, `seed`, `blind-peer`, `blind-relay`, `identity`, `multisig`, `info`, `dump`, `install`, `changelog`, `cores`, `data`, `versions`, `gc`, `sidecar`) plus companion Holepunch tools (`bare`, `bare-build`, `bare-pack`, `pear-ci`, `pear-make`, `pear-build`).
- OS-native Pear Terminal handoff and schema-driven Guided Ecosystem Tool Wizard.
- Runtime-agnostic `pear://` application discovery (desktop bundles + local Corestore drives).

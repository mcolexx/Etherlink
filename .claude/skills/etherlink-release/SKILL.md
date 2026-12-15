---

name: etherlink-release
description: Use for Phase 7 release work: installer, firewall rule, code signing, auto-update, SmartScreen, and the download website. Not needed before v1.0 is feature-complete.
---

# EtherLink release engineering

## Installer (electron-builder, NSIS)

- `perMachine` install: one UAC prompt, which adds the firewall rule and
  nothing else. The app itself always runs as a normal user.
- Rule `EtherLink`: inbound, program-scoped to the app executable, all
  profiles, remote address `LocalSubnet` and `fe80::/10`:
  - TCP 47800 (transfer)
  - UDP 47801 (discovery)
- The uninstaller removes the rule and all app data it created. Verify no
  leftovers in Program Files, `%APPDATA%`, `%LOCALAPPDATA%`, and the firewall.
- Tray, launch-at-login, and notifications are configured from Settings; no
  background service in v1.0.

## Code signing

- Required before any public download link. An unsigned installer triggers
  SmartScreen, which kills trust for a networking tool.
- Choose one route and record it in an ADR: traditional OV/EV certificate or
  Azure Trusted Signing. Sign the installer and the app executable.
- Auto-update: `electron-updater` with a signed feed over HTTPS. The update
  feed must be signed with the same identity that signs builds.

## Electron hardening before release

- Strict CSP, Electron fuses (runAsNode off, onlyLoadAppFromAsar, cookie
  encryption, etc.), no remote content, navigation and window-open guards,
  context isolation, sandboxed renderer, Zod-validated IPC.
- Local log file plus "Export diagnostics" (logs, adapter list, link state,
  app/protocol version). Crash reporting is opt-in only. No telemetry by
  default.

## Release check

- [ ] Clean Windows 10/11 machine: install → run → update → uninstall.
- [ ] No SmartScreen warning.
- [ ] Firewall rule present after install, gone after uninstall.
- [ ] No admin prompt when running the app after install.
- [ ] No `ipconfig /all` change after a transfer.
- [ ] Diagnostics export works and contains no file contents.
- [ ] Download website built to the project design standard, linking to the
      signed installer.

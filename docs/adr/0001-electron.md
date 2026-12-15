# ADR-001: Electron as the desktop shell

- Status: Accepted (Phase 1)
- Date: 2026-12-15

## Context

EtherLink needs a Windows desktop GUI, a CLI that shares the same engine, and a
transfer engine written once for Windows now and macOS/Linux later.

## Decision

Use Electron for the desktop shell: TypeScript everywhere, Node in the main
process, React 18 + Zustand + Tailwind CSS v4 + Framer Motion in the renderer.

- The engine (`packages/engine`) stays platform-agnostic TypeScript on Node and
  is reused directly by Electron main and by the CLI.
- Revisit Tauri only if installer size becomes a real problem (it would need
  the engine as a sidecar process, which adds an IPC boundary and packaging
  complexity for little gain today).
- Renderer hardening is mandatory from the first UI commit: sandbox, context
  isolation, strict CSP, typed preload bridge, Zod validation of every IPC
  payload in main, no remote content, navigation and window-open guards.

## Consequences

- Installer size is larger than a native shell (electron-builder NSIS).
- The renderer is a pure view plus a state machine: no Node, fs, or sockets.
- Main owns window, tray, notifications, sleep inhibition, and IPC validation —
  not transfer logic.

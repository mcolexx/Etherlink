# ADR-006: Desktop app (Electron + React)

- Status: Implemented (Phase 6); manual UI review and two-laptop desktop test pending
- Date: 2026-12-19

## Context

Phases 0–5 proved discovery, TLS 1.3 pairing, trusted reconnection, and
cable-pull resume from the CLI on two laptops. ADR-001 chose Electron with
React 18, Zustand, Tailwind CSS v4, and Framer Motion. The build plan
(section 9) defines one state machine, calm screens, a drop zone, pairing code,
offer review, incoming prompt, transfer progress, completion, settings, and
clear problem states.

## Decision

1. **Layout.** `apps/desktop` has four layers:
   - `src/main`: Electron main process, IPC handlers, dialogs, notifications,
     sleep inhibition, settings, and `AppController` engine orchestration.
   - `src/preload`: typed `window.etherlink` bridge through
     `contextBridge`. No Node APIs are exposed to the renderer.
   - `src/renderer`: React UI, Zustand UI store, Tailwind v4 design tokens,
     Framer Motion transitions, and screens driven only by state snapshots.
   - `src/shared`: TypeScript view types, Zod IPC payload schemas, formatting,
     and error-to-problem copy.
     Main and preload are bundled to CJS with esbuild. The renderer is built by
     Vite to `dist/renderer`.
2. **Renderer hardening.** `sandbox: true`, `contextIsolation: true`,
   `nodeIntegration: false`, `webSecurity: true`, a strict CSP meta tag, no
   remote content, denied window-open and webview attachment, navigation
   guard, denied permission requests, and devtools disabled in packaged mode.
   Every IPC request checks the sender window and is parsed with a Zod schema
   in main before use. The renderer never receives file system or socket
   access; main shows native file/folder/save dialogs and only returns chosen
   paths or summaries.
3. **Engine orchestration.** `AppController` starts a `Receiver` on all
   interfaces (default TCP 47800) and a `UdpDiscoveryService` with the same
   identity, trust store, and device name as the CLI. It maps discovered peers
   to view data, auto-selects the preferred peer, holds pending send plans in
   memory by `planId`, waits on pairing/offer prompts, forwards progress and
   summaries, checks firewall rule presence read-only, and writes diagnostics
   JSON on request. Changing device name or receive folder stops and restarts
   the receiver and discovery only while idle. Adapter changes detected by a
   5-second read-only refresh restart discovery so cable plug/unplug works.
   `onState` pushes typed snapshots to the renderer.
4. **Screens and state machine.** One phase drives the content: `searching`,
   `found`, `pairing`, `connected`, `offered`, `transferring`, `reconnecting`,
   `complete`, `failed`. Screens are Home/connected (two-device visual,
   animated connection line, peer details behind Show details, whole-window
   drag-and-drop, Send files/folder), Pairing (large six-digit code),
   send review (scan summary and skipped/renamed list), incoming offer
   (accept, decline, always accept, destination, free space), Transfer
   (progress, speed against link speed, ETA, current file, reconnect banner,
   cancel), Complete (verified summary and Show in folder), Problem (cause and
   one clear fix), and Settings (device name, receive folder, launch at sign
   in, rename invalid names, paired laptops with per-device always accept,
   diagnostics export).
5. **Engine additions (protocol v4 unchanged).**
   - `TrustStore.listTrusted()` returns trusted device records for Settings.
   - `Receiver.cancelActive()` and `Receiver.hasActiveSession()` let the
     receiving user cancel an active session. It sends the existing `cancel`
     control message, clears the resumable state, clears the journal, keeps
     completed files, and removes the partial file. It briefly waits for the
     sender to read `cancel` before ending the socket. No message, field, or
     frame changed, so `PROTOCOL_VERSION` stays 4.
   - The existing sender already handled a receiver `cancel` control message;
     engine tests now cover both directions.
6. **Sleep inhibition.** Main supplies `electronSleepInhibitor`, which starts
   `powerSaveBlocker.start("prevent-app-suspension")` and stops it through a
   release function. Both sender and receiver receive it through the engine's
   `SleepInhibitor` interface, so the engine has no Electron import.
7. **Settings and data.** Device identity, device name, trusted devices, and
   auto-accept stay in the shared engine data folder (`identity.json` and
   `settings.json`), so trust carries between CLI and desktop. Desktop-only
   settings live in `<dataDir>/desktop-settings.json`: receive folder (default
   `Downloads/EtherLink`), launch at sign-in (off), and rename invalid names
   (off). A corrupt desktop settings file falls back to defaults with a
   warning and is replaced only when the user changes a setting.
   `ETHERLINK_DATA_DIR`, `ETHERLINK_RECEIVE_DIR`, and `ETHERLINK_PORT` override
   paths/port for development and tests. `ETHERLINK_SMOKE_TEST=1` runs a hidden
   boot check.
8. **Window and lifecycle.** A single-instance lock focuses the existing
   window (skipped in smoke mode). A minimal Edit menu keeps copy/paste
   shortcuts. Notifications are best effort and only when the window is not
   focused. Quit aborts active sends, declines pending offers/pairings, closes
   receiver/discovery, and releases sleep blockers.
9. **Out of scope for this phase.** Installer, firewall rule install, signing,
   auto-update, and website are Phase 7. Pause is not implemented because the
   engine has no pause/resume-offset mechanism; Cancel works in both
   directions. Send-by-manual-address is not exposed; sending uses discovery.
10. **Compact flyout shell (2026-12-20).** The window is a fixed 400 x 600
    flyout. All tunable numbers live in `src/shared/window.ts`. It uses
    `titleBarStyle: "hidden"` with `titleBarOverlay` for native minimize and
    close controls, and `resizable`, `maximizable`, and `fullscreenable` are
    off. Overlay colors come from `WINDOW_THEME_TOKENS` in `src/shared/theme.ts`;
    the renderer sends its theme over validated IPC, and main calls
    `win.setTitleBarOverlay` so the title bar matches light, dark, and glass
    themes. Content keeps Windows 11 native window rounding and uses
    `--el-chrome` for the title bar background.
    A tray icon uses a zero-dependency PNG in `assets/`. Left click toggles
    the flyout. The pure `placeFlyout` helper anchors it near the tray inside
    the display work area for taskbars on any edge, for multiple monitors, and
    for DPI-scaled displays. The tray menu has Open EtherLink, Receive folder,
    Settings, and Quit. Close hides to the tray and shows a one-time
    notification; Quit only comes from the tray. Launch at sign-in passes
    `--hidden`, so the app starts in the tray. A second launch shows and
    focuses the existing window. Hide-on-blur is a setting, on by default, and
    skips active transfers, pairing prompts, incoming offers, and open native
    dialogs.
    The React content layout still targets the old wide window. At 400 x 600
    the screens wrap and scroll inside the window; Phase 2 should retune the
    content layout for the flyout size.

## Consequences

- Desktop and CLI share identity, trust, and the default data folder.
- The renderer is replaceable and testable without Node; main validation
  rejects malformed or spoofed IPC payloads before they reach the engine.
- Only one desktop instance runs per machine under normal use, so a full
  desktop-to-desktop loopback check needs two laptops. A single-laptop check
  can use the desktop app as receiver with the CLI as sender via
  `--host 127.0.0.1 --port 47800`.
- Tamper in transit fails at once with `tls_error` in the desktop UI through
  the same problem mapping.
- Pause and offset-based resume for a single huge file stay future work.
- The compact flyout keeps the wide-content layout for now. Screens scroll
  or wrap at 400 x 600. Phase 2 must replace the two-column home layout and
  reduce screen paddings for the flyout.
- The UI has not been visually reviewed by a person yet; automated checks and
  the hidden Electron smoke test only prove it builds, loads, and receives
  state through the preload bridge.

## Verification

- Workspace checks: `pnpm build`, `pnpm typecheck`, `pnpm test`, and
  `pnpm lint` pass. Tests: 197 total (150 engine, 18 protocol, 7
  platform-win, 22 desktop).
- Desktop tests (`apps/desktop/test`): 22 pass, covering IPC Zod schemas
  (valid, malformed, extra keys, size limits, error paths, theme), formatting
  and problem copy, idle phase derivation, desktop settings persistence,
  old-file migration, tray-hint persistence, corrupt-file fallback, flyout
  placement for taskbars on every edge, multiple monitors, clamped corners,
  tiny work areas, the idle-only blur-hide rule, and an `AppController` idle
  test (starts with no adapter,
  maps `no_adapter`, scans a folder, blocks settings changes during review,
  clears the review, updates device name/receive folder/settings, restarts
  listener, and excludes private keys from diagnostics).
- Engine tests: `listTrusted()` persistence and auto-accept updates; receiver
  cancel during an active transfer keeps the completed file, removes the
  partial file, clears the journal, and ends both sides with `cancelled`.
- Compact flyout check on Windows (Electron 45.3.2): a built run measured
  `innerWidth`/`innerHeight` 400 x 600, no horizontal page overflow, a
  309 x 46 Window Controls Overlay with 91 px reserved in the header, and no
  thick frame or maximize box while minimize stays enabled. Light and dark
  native title bars matched their header colors. `WM_CLOSE` hid the window to
  the tray while the process stayed alive, and a second launch restored it.
  A `--hidden` launch created no visible window.
- Hidden Electron smoke on Windows (Electron 45.3.2):
  `ETHERLINK_SMOKE_TEST=1 ETHERLINK_DATA_DIR=<temp> ETHERLINK_RECEIVE_DIR=<temp>
  ETHERLINK_PORT=47900 pnpm --filter @etherlink/desktop exec electron .`
  printed `ETHERLINK_SMOKE {"ok":true,"title":"EtherLink","api":"object",
  "phase":"searching",...}` and exited 0. Temporary data was removed.
- Not yet verified by a person: visual layout and contrast, drag-and-drop,
  real pairing/offer/transfer screens on two laptops, cable-pull reconnecting
  UI, Settings and diagnostics dialogs, and launch at sign-in toggle. These
  need a manual desktop run before Phase 7.

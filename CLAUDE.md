# EtherLink — working agreements

EtherLink is a direct laptop-to-laptop file and folder transfer app for Windows.
Plug in an Ethernet cable, open the app on both laptops, drop files.
The source of truth for what we build and in what order is the project brief
(Phases 0–8). **One phase per session. Do not start the next phase.**

## Current status

- Phase 0 (Spikes): Spike A discovery acceptance met on two laptops (2026-12-17); Spike B throughput pending. See `docs/spike-results.md`.
- Phase 1 (Foundation): done. Protocol package, path safety, engine interfaces, ADRs, project skills.
- Phase 2 (Engine core on loopback): done. Scanner, preflight, streaming transfer with SHA-256, temp file + fsync + atomic commit, collision auto-rename, resume journal, CLI, fault-injection proxy, tests.
- Phase 3 (real cable: discovery and transport): done, protocol v2. UDP multicast discovery on `ff02::1` (port 47801), IPv6 link-local TCP with zone suffix, CLI discovery (`--peer`, `--discover-ms`), slow-link warning. Two-laptop retest (2026-12-17, commit `64572f9`) passed: automatic discovery found the receiver 5/5 within the 5 s timeout, selected the wired path, and each transfer verified all files; see evidence in `docs/spike-results.md`.
- Phase 4 (trust): implemented, protocol v4. TLS 1.3 with per-device self-signed certificates and pinned SHA-256 fingerprints. First connection pairs with a six-digit code derived from TLS exporter material and both fingerprints; later connections verify silently. Accept prompt has accept, decline, and always-accept-per-device; identity, trusted devices, and settings persist in the data dir. Loopback tests pass. A two-laptop retest on 2026-12-19 confirmed matching code `644048`, a verified 20 B transfer, and a second connection without pairing. The receiver's before/after network snapshots were captured in different link/DHCP states and need a controlled repeat. See `docs/adr/0004-trust.md` and `docs/spike-results.md`.
- Phase 5 (reliability): implemented, protocol stays v4 (no wire change). Sender reconnects and resumes with the same session ID after a dropped connection; receiver auto-accepts its own interrupted session and reuses its journal. Engine `SleepInhibitor` interface is held per send/session (Phase 6 wires Electron `powerSaveBlocker`), with sender read-ahead, receiver adaptive write pacing, NFC path normalization, Windows long-path support, and source-change skip. Loopback fault-injection and a two-laptop cable pull at 62–63% of a 61.6 GB transfer passed; the planned 80 GB cable-pull target remains pending. See `docs/adr/0005-reliability.md` and `docs/spike-results.md`.
- Pending: Spike B throughput measurements; a controlled receiver `ipconfig /all` before/after repeat with the same cable and Wi-Fi state (the 2026-12-17 receiver snapshots are also not in the repo); and the full 80 GB Phase 5 cable-pull target. Phase 6 (desktop app: Electron + React UI) is next in the plan but has not started; complete remaining Phase 5 acceptance first and begin it in a new session.

## Repository layout

```
packages/protocol/     wire types, framing, Zod schemas, version constants. Only place wire formats live.
packages/engine/       discovery (Phase 3), TLS/pairing/trust (Phase 4), transfer, hashing, resume. No Electron, no OS calls.
packages/platform-win/ adapter enumeration, link speed, firewall check. Read-only where possible.
apps/cli/              first client of the engine: `etherlink send/receive`.
apps/desktop/          Electron shell + React UI (Phase 6, not created yet).
docs/adr/              architecture decision records.
docs/spike-results.md  evidence from Phase 0.
scripts/               throwaway spike scripts (not production code).
```

## Architecture layers and boundary rules

1. `packages/engine` must NOT import `electron`, `child_process`, or anything Windows-specific. OS facts come in through interfaces (`packages/engine/src/interfaces.ts`).
2. The renderer never gets Node, `fs`, or sockets. Every privileged call goes through the typed preload bridge and is Zod-validated in the main process.
3. `packages/protocol` is the only place wire formats are defined. Any change bumps `PROTOCOL_VERSION` and updates `COMPATIBILITY_NOTES`.
4. The CLI is the first client of the engine. Prove engine changes from the CLI before touching the GUI.

## Hard rules (every session)

- Never change the user's network configuration at runtime. No `netsh`, no static IPs, no DHCP changes, no runtime firewall edits (except the explicit opt-in fallback in section 6 of the brief).
- No string-built shell commands. Use `execFile` or `spawn` with an argument array.
- "Never change settings" also means no admin after install. One elevation at install time for the firewall rule only.
- Every IPC payload is validated with Zod in the main process.
- Any change to `packages/protocol` bumps the protocol version and updates the compatibility notes.
- Never overwrite an existing user file. Collisions become `name (1).ext`.
- A file is only "complete" after its hash is verified and it is atomically renamed.
- On cancel or error, delete incomplete `.etherlink-part` temp files but keep files that already completed.
- One active incoming transfer at a time; queue on the sender.
- Unknown message types are rejected safely and never crash the receiver.
- One phase per session. Each phase ends with tests passing and a commit.
- When unsure about a network behavior, write a small experiment first instead of assuming.

## Commands

```bash
pnpm install          # install workspace
pnpm build            # turbo build (tsc project references via workspace deps)
pnpm typecheck        # tsc --noEmit in every package
pnpm test             # vitest in every package
pnpm lint             # biome check
pnpm format           # biome format --write
```

CLI over a cable (two laptops, two terminals). On the first connection both laptops show the same six-digit code; confirm it on both. `receive` then asks to accept, decline, or always accept. `--auto-accept` skips the offer prompt for paired devices but does not skip pairing:

```bash
node apps/cli/dist/index.js receive --port 47800 --dir D:/EtherLink
node apps/cli/dist/index.js send "D:/FolderToSend"
```

CLI on loopback (one machine, two terminals; use separate data dirs so the two processes do not share one identity/settings file):

```bash
node apps/cli/dist/index.js receive --host 127.0.0.1 --port 47800 --dir D:/EtherLink --data-dir D:/EtherLinkData/receiver --auto-accept
node apps/cli/dist/index.js send "D:/FolderToSend" --host 127.0.0.1 --port 47800 --data-dir D:/EtherLinkData/sender
```

## Engine notes

- Wire frame: `[u8 kind][u32be length][payload]`. Kind 1 = JSON control message, kind 2 = raw data chunk. Caps: control 1 MiB, data 256 KiB, chunk 64 KiB.
- Discovery announcement (protocol v4): unframed UTF-8 JSON sent to UDP multicast `ff02::1` port 47801, one per usable adapter. Schema and parser live in `packages/protocol/src/discovery.ts` (magic `etherlink-discovery`, device ID, device name, protocol version, transfer port, 4 KiB cap). Virtual adapters are ignored; wired adapters come first.
- Trust flow (protocol v4): TLS 1.3 handshake with client certificates → HELLO (each side sets `pairingRequired` from its trust store) → if either side needs pairing, both show the six-digit code derived from TLS exporter material and the two certificate fingerprints, then exchange `pair_result` → OFFER → MANIFEST_CHUNK* → ACCEPT/DECLINE → RESUME_STATE → (FILE_START → data* → FILE_END → FILE_ACK)* → FILE_SKIP for files that changed or became unreadable.
- Transfer flow after pairing: OFFER → MANIFEST_CHUNK* → ACCEPT/DECLINE → RESUME_STATE → (FILE_START → data* → FILE_END → FILE_ACK)* → FILE_SKIP for files that changed or became unreadable.
- Receiver writes to `<final>.etherlink-part`, hashes SHA-256 while writing, fsyncs, then commits with hard link (no overwrite) or rename fallback. Timestamps are preserved.
- A dropped connection keeps the resume journal (`.etherlink-journal-<session>.json`); an explicit CANCEL clears it. Reconnect logic is Phase 5.
- Pairing/TLS (Phase 4): TLS 1.3 only. Each device has an ECDSA P-256 self-signed certificate in `<dataDir>/identity.json`. Trusted devices and settings (device name, per-device always-accept) live in `<dataDir>/settings.json`. Default data dir: `%LOCALAPPDATA%\EtherLink` on Windows, `~/.etherlink` elsewhere; override with `--data-dir`. Trust is checked by certificate fingerprint; an unpaired device stops before OFFER, and tampering in transit breaks TLS.
- Reliability (Phase 5): after OFFER, retryable connection loss reconnects with the same session ID (500 ms..5 s backoff, 120 s default budget, 0 disables); resume skips journaled completed files and restarts the in-flight file. Receiver auto-accepts a reconnect that matches its last accepted interrupted session (same session ID, peer fingerprint, offer) and clears that state on cancel, decline, protocol error, tamper error, completion, or restart. TLS integrity errors are not retried, and the receiver reports a prior TLS integrity failure to the same peer's next connection with control `error { code: "tls_error" }` so tamper fails fast under default reconnect settings. `SleepInhibitor` is held per send/receive session; sender uses `readChunksAhead`; receiver uses `WritePacer` (default target 10 ms, max delay 100 ms); wire paths and root names are normalized to NFC in `buildPlan`; Windows paths >= 260 chars use the `\\?\` prefix via `fsPath`/`diskPath`.

## Testing

- `packages/protocol/test`: framing round-trips, malformed and fuzzed frames, message validation, discovery announcement validation, v4 HELLO (`pairingRequired`) and `pair_result`.
- `packages/engine/test`: path-safety table, collision naming, speed meter, preflight planning and NFC normalization, sender read-ahead, receiver write pacing, scanner, journal, discovery helpers, device identity / pairing code / trust store (`test/trust.test.ts`), and loopback transfer tests over TLS 1.3 through `src/testing/fault-proxy.ts` (first-connection pairing, silent pinned verification, pairing decline, changed certificate, always-accept, tampered byte, dropped connection, reconnect and resume at 62%, sleep inhibitor release, source-change skip, long path, cancel, decline).
- Two-machine manual matrix lives in the `etherlink-test-matrix` skill.

## Project skills (.claude/skills)

- `etherlink-protocol` — wire format, message types, versioning rules.
- `etherlink-network-safety` — network hard rules and the before/after `ipconfig /all` check.
- `etherlink-phase-runner` — the one-phase-per-session workflow.
- `etherlink-test-matrix` — manual two-machine checklist and loopback fault-injection harness.
- `etherlink-release` — signing, installer firewall rule, auto-update, SmartScreen.

# EtherLink — working agreements

EtherLink is a direct laptop-to-laptop file and folder transfer app for Windows.
Plug in an Ethernet cable, open the app on both laptops, drop files.
The source of truth for what we build and in what order is the project brief
(Phases 0–8). **One phase per session. Do not start the next phase.**

## Current status

- Phase 0 (Spikes): scripts written, results **pending** on two physical laptops. See `docs/spike-results.md`.
- Phase 1 (Foundation): done. Protocol package, path safety, engine interfaces, ADRs, project skills.
- Phase 2 (Engine core on loopback): done. Scanner, preflight, streaming transfer with SHA-256, temp file + fsync + atomic commit, collision auto-rename, resume journal, CLI, fault-injection proxy, tests.
- Next: Phase 3 (real cable: discovery and transport) — only after Spike A passes or a fallback is chosen.

## Repository layout

```
packages/protocol/     wire types, framing, Zod schemas, version constants. Only place wire formats live.
packages/engine/       discovery (Phase 3), pairing (Phase 4), transfer, hashing, resume. No Electron, no OS calls.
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

CLI on loopback (two terminals):

```bash
node apps/cli/dist/index.js receive --port 47800 --dir D:/EtherLink --auto-accept
node apps/cli/dist/index.js send "D:/FolderToSend" --port 47800
```

## Engine notes

- Wire frame: `[u8 kind][u32be length][payload]`. Kind 1 = JSON control message, kind 2 = raw data chunk. Caps: control 1 MiB, data 256 KiB, chunk 64 KiB.
- Transfer flow: HELLO → OFFER → MANIFEST_CHUNK* → ACCEPT/DECLINE → RESUME_STATE → (FILE_START → data* → FILE_END → FILE_ACK)* → FILE_SKIP for files that changed or became unreadable.
- Receiver writes to `<final>.etherlink-part`, hashes SHA-256 while writing, fsyncs, then commits with hard link (no overwrite) or rename fallback. Timestamps are preserved.
- A dropped connection keeps the resume journal (`.etherlink-journal-<session>.json`); an explicit CANCEL clears it. Reconnect logic is Phase 5.
- Pairing/TLS is Phase 4. The Phase 2 protocol runs plain TCP on loopback only.

## Testing

- `packages/protocol/test`: framing round-trips, malformed and fuzzed frames, message validation.
- `packages/engine/test`: path-safety table, collision naming, speed meter, preflight planning, scanner, journal, and loopback transfer tests through `src/testing/fault-proxy.ts` (corrupt byte, dropped connection, cancel, decline).
- Two-machine manual matrix lives in the `etherlink-test-matrix` skill.

## Project skills (.claude/skills)

- `etherlink-protocol` — wire format, message types, versioning rules.
- `etherlink-network-safety` — network hard rules and the before/after `ipconfig /all` check.
- `etherlink-phase-runner` — the one-phase-per-session workflow.
- `etherlink-test-matrix` — manual two-machine checklist and loopback fault-injection harness.
- `etherlink-release` — signing, installer firewall rule, auto-update, SmartScreen.

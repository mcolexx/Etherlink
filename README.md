# EtherLink

Direct laptop-to-laptop file transfer over an Ethernet cable. Plug in a cable, open the app, drop a folder.

This repository is being built phase by phase from the project brief. The engine and CLI discover peers over IPv6 link-local on a wired link and use TLS 1.3 with certificate pinning and first-connection pairing (protocol v4). Automatic discovery passed on two laptops 5/5 (2026-12-17); Phase 4 pairing and trusted reconnection, and Phase 5 cable-pull recovery on a 61.6 GB dataset, were reported passing on two laptops (2026-12-19). The planned 80 GB cable-pull target and Spike B throughput measurements remain pending. The desktop app (Electron + React) is implemented in Phase 6; the installer and release engineering come in Phase 7.

## Status

| Phase | What                                                       | Status                                                                                            |
| ----- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 0     | Spikes (discovery, throughput)                             | Spike A passed; Spike B throughput pending                                                        |
| 1     | Foundation: protocol, path safety, engine interfaces, ADRs | Done                                                                                              |
| 2     | Engine core on loopback + CLI + fault proxy + tests        | Done                                                                                              |
| 3     | Real cable: discovery and transport                        | Done; two-laptop discovery and transfer passed 5/5                                                |
| 4     | Trust: TLS 1.3, pairing, accept/decline, settings          | Implemented; two-laptop pairing and trusted reconnection passed; receiver snapshots need a repeat |
| 5     | Reliability and performance: reconnect, resume, pacing     | Implemented; 61.6 GB two-laptop cable-pull recovery passed; 80 GB target pending                  |
| 6     | Desktop app (Electron + React)                             | Implemented; build, tests, lint, and hidden Electron smoke pass; manual UI review pending         |
| 7     | Release engineering: installer, signing, updates, website  | Not started                                                                                       |

## Layout

```
packages/protocol/     message types, framing, Zod schemas, version constants
packages/engine/       scanner, preflight, discovery, TLS/pairing/trust, transfer, hashing, journal, channels
packages/platform-win/ adapter facts, link speed, firewall spec/check
apps/cli/              etherlink send / receive
apps/desktop/          Electron shell + React UI (Phase 6)
docs/                  ADRs, spike results
scripts/               Phase 0 spike scripts
```

## Quick start

```bash
pnpm install
pnpm build
pnpm test
```

Then, in two terminals (receiver announces itself on the Ethernet link; sender discovers it):

```bash
# terminal 1: receive into a folder
node apps/cli/dist/index.js receive --port 47800 --dir ./received

# terminal 2: discover the receiver and send a file or folder
node apps/cli/dist/index.js send ./some-folder
```

On the first connection between two devices, both terminals show the same six-digit code derived from that TLS session. Confirm it on both to pair and pin the certificate. The receiver then asks to accept, decline, or always accept from that device. Later connections verify the pinned certificate without asking.

To test on one machine over loopback (no discovery; separate data folders keep the two processes' identities apart):

```bash
node apps/cli/dist/index.js receive --host 127.0.0.1 --port 47800 --dir ./received --data-dir ./data-receiver --auto-accept
node apps/cli/dist/index.js send ./some-folder --host 127.0.0.1 --port 47800 --data-dir ./data-sender
```

Useful flags: `--host`, `--port`, `--peer`, `--discover-ms`, `--dir`, `--auto-accept` (skip the offer prompt for paired devices; pairing still asks for the code), `--rename-invalid` (rename Windows-invalid names instead of skipping them), `--name` (device name saved in settings), `--data-dir` (identity, trusted devices, and settings folder). `receive` listens on all interfaces by default; `send` without `--host` discovers peers over UDP multicast `ff02::1` on port 47801 and connects over TCP 47800 using IPv6 link-local (`fe80::...%<interface-index>`).

Transfers use TLS 1.3. Each device creates a self-signed certificate on first run; trusting it pins its SHA-256 fingerprint. Identity and settings live in the data folder: `%LOCALAPPDATA%\EtherLink` on Windows, `~/.etherlink` elsewhere. Unpaired devices cannot send files. No admin rights and no network setting changes are needed.

If the connection drops after the receiver accepts, the sender retries for up to 2 minutes with the same session ID. Completed files stay in the receiver's journal and are skipped; only the in-flight file starts again. Data changed in transit fails at once with `tls_error` and is not retried. The sender reads ahead while sending, the receiver adds a short adaptive pause after slow disk writes, and Windows paths longer than 260 characters use the extended-length prefix. Names are normalized to Unicode NFC on the wire.

## Desktop app

The Electron + React app uses the same engine, identity, trusted devices, and default data folder as the CLI.

```bash
pnpm build
pnpm --filter @etherlink/desktop start    # launch the built app
pnpm --filter @etherlink/desktop dev      # rebuild, then launch
```

The app listens on TCP 47800, discovers peers on UDP 47801, and sends/receives with the same protocol v4 flow. Its settings drawer holds device name, receive folder (default `Downloads\EtherLink`), start at sign-in, rename invalid names, per-device always-accept, and diagnostics export. Desktop-only settings live in `<dataDir>/desktop-settings.json`; identity and trust stay in `identity.json` and `settings.json`. The main process holds Electron `powerSaveBlocker` through the engine's `SleepInhibitor` during transfers.

For a one-laptop loopback check, open the desktop app as receiver and send to it from the CLI with `--host 127.0.0.1 --port 47800` and a separate `--data-dir`. The first connection shows the same six-digit code in the app and the CLI. A hidden boot check is `ETHERLINK_SMOKE_TEST=1 pnpm --filter @etherlink/desktop start`. Pause is not implemented because the engine has no pause mechanism; Cancel works in both directions.

## Documentation

- `CLAUDE.md` — architecture layers, boundary rules, working agreements.
- `docs/adr/` — architecture decision records.
- `docs/spike-results.md` — Phase 0 evidence and two-laptop retest results.
- `docs/adr/0006-desktop.md` — Phase 6 desktop architecture, safety, and checks.

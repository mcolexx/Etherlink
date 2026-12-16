# EtherLink

Direct laptop-to-laptop file transfer over an Ethernet cable. Plug in a cable, open the app, drop a folder.

This repository is being built phase by phase from the project brief. The engine and CLI now discover peers over IPv6 link-local on a wired link (protocol v2). This was verified on one laptop; the two-laptop cable check is still pending. Pairing, the GUI, and the installer come in later phases.

## Status

| Phase | What                                                       | Status                                                |
| ----- | ---------------------------------------------------------- | ----------------------------------------------------- |
| 0     | Spikes (discovery, throughput)                             | Scripts in `scripts/`, results pending on two laptops |
| 1     | Foundation: protocol, path safety, engine interfaces, ADRs | Done                                                  |
| 2     | Engine core on loopback + CLI + fault proxy + tests        | Done                                                  |
| 3     | Real cable: discovery and transport                        | Implemented (v2); two-laptop cable check pending      |
| 4     | Trust: TLS 1.3, pairing, accept/decline, settings          | Next                                                  |
| 5     | Reliability and performance: reconnect, resume, pacing     | Not started                                           |
| 6     | Desktop app (Electron + React)                             | Not started                                           |
| 7     | Release engineering: installer, signing, updates, website  | Not started                                           |

## Layout

```
packages/protocol/     message types, framing, Zod schemas, version constants
packages/engine/       scanner, preflight, transfer, hashing, journal, channels
packages/platform-win/ adapter facts, link speed, firewall spec/check
apps/cli/              etherlink send / receive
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
# terminal 1: receive into a folder, auto-accepting offers
node apps/cli/dist/index.js receive --port 47800 --dir ./received --auto-accept

# terminal 2: discover the receiver and send a file or folder
node apps/cli/dist/index.js send ./some-folder
```

To test on one machine over loopback (no discovery):

```bash
node apps/cli/dist/index.js receive --host 127.0.0.1 --port 47800 --dir ./received --auto-accept
node apps/cli/dist/index.js send ./some-folder --host 127.0.0.1 --port 47800
```

Useful flags: `--host`, `--port`, `--peer`, `--discover-ms`, `--dir`, `--auto-accept`, `--rename-invalid` (rename Windows-invalid names instead of skipping them). `receive` listens on all interfaces by default; `send` without `--host` discovers peers over UDP multicast `ff02::1` on port 47801 and connects over TCP 47800 using IPv6 link-local (`fe80::...%<interface-index>`).

Discovery and transfers are still plain TCP with no encryption until Phase 4. Use only on a direct cable or another trusted link.

## Documentation

- `CLAUDE.md` — architecture layers, boundary rules, working agreements.
- `docs/adr/` — architecture decision records.
- `docs/spike-results.md` — Phase 0 evidence.

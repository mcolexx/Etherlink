# EtherLink

Direct laptop-to-laptop file transfer over an Ethernet cable. Plug in a cable, open the app, drop a folder.

This repository is being built phase by phase from the project brief. The engine and a CLI client work today on loopback. The GUI, discovery, pairing, and installer come in later phases.

## Status

| Phase | What                                                       | Status                                                |
| ----- | ---------------------------------------------------------- | ----------------------------------------------------- |
| 0     | Spikes (discovery, throughput)                             | Scripts in `scripts/`, results pending on two laptops |
| 1     | Foundation: protocol, path safety, engine interfaces, ADRs | Done                                                  |
| 2     | Engine core on loopback + CLI + fault proxy + tests        | Done                                                  |
| 3     | Real cable: discovery and transport                        | Next                                                  |
| 4     | Trust: TLS 1.3, pairing, accept/decline, settings          | Not started                                           |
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

Then, in two terminals:

```bash
# terminal 1: receive into a folder, auto-accepting offers
node apps/cli/dist/index.js receive --port 47800 --dir ./received --auto-accept

# terminal 2: send a file or folder
node apps/cli/dist/index.js send ./some-folder --port 47800
```

Useful flags: `--host`, `--port`, `--dir`, `--auto-accept`, `--rename-invalid` (rename Windows-invalid names instead of skipping them).

Phase 2 sends plain TCP on loopback. Encryption, pairing, and discovery arrive in Phases 3–4. Do not use the current CLI on untrusted networks.

## Documentation

- `CLAUDE.md` — architecture layers, boundary rules, working agreements.
- `docs/adr/` — architecture decision records.
- `docs/spike-results.md` — Phase 0 evidence.

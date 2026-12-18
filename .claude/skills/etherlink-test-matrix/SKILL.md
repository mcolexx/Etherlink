---

name: etherlink-test-matrix
description: Use when testing transfers, especially before a release or after engine/receiver/sender changes. Covers automated loopback fault injection and the manual two-machine checklist.
---

# EtherLink test matrix

## Automated (every push, CI)

```bash
pnpm build && pnpm typecheck && pnpm test && pnpm lint
```

- `packages/protocol`: framing round-trips, malformed/oversized frames, fuzzed
  frames, control message validation.
- `packages/engine`: path-safety table, collision renaming, speed meter,
  preflight plan with NFC names, sender read-ahead, receiver write pacing,
  scanner, journal, and loopback transfers in
  `packages/engine/test/transfer.test.ts` through the fault proxy
  (`packages/engine/src/testing/fault-proxy.ts`):
  - full folder with nested dirs, Unicode, empty file, collision auto-rename,
    mtime preservation, no leftover `.etherlink-part` or journal;
  - corrupted byte (`corruptAtByte`) → `hash_mismatch` on both sides, nothing
    committed, no temp parts;
  - dropped connection (`dropAtByte`) → completed files stay, in-flight part
    removed, journal kept;
  - dropped connection with reconnect (`dropFirstConnectionOnly`) at 62% →
    sender resumes with the same session ID, completed files are skipped,
    only the in-flight file restarts, final report says all verified;
  - sleep inhibitor acquired and released on success and failure;
  - file changed after scan → skipped and reported, batch continues;
  - path longer than 260 characters transfers on Windows;
  - cancel (AbortSignal) → completed files stay, in-flight part removed,
    journal cleared;
  - declined offer → sender gets `TransferDeclinedError`, nothing written.

Loopback CLI smoke test (two terminals):

```bash
node apps/cli/dist/index.js receive --port 47800 --dir ./received --auto-accept
node apps/cli/dist/index.js send ./some-folder --port 47800
```

## Manual two-machine matrix (run every release)

Two Windows laptops, one Ethernet cable:

- [ ] Wi-Fi on, no VPN
- [ ] Wi-Fi off
- [ ] VPN running
- [ ] 100 Mbps cable (slow-cable warning appears before transfer)
- [ ] 1 Gbps cable (≥ 90% of Spike B raw ceiling)
- [ ] Sleep during transfer (machine held awake)
- [ ] Cable pull mid-transfer and replug (resumes, only in-flight file restarts)
- [ ] Disk full on the receiver (declined with clear reason, nothing committed)
- [ ] 80 GB single folder end to end, every file verified
- [ ] 100,000 small files
- [ ] Long paths (> 260 chars) and Unicode names
- [ ] Locked file (skipped and reported, batch continues)
- [ ] Antivirus active
- [ ] Unpaired device cannot deliver a single byte
- [ ] Uninstall leaves no files, firewall rule, or settings behind

Capture `ipconfig /all` before and after (see the `etherlink-network-safety`
skill) and confirm the files are identical.

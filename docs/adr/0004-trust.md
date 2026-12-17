# ADR-004: TLS 1.3 transport, pairing, and trust

- Status: Accepted (Phase 4)
- Date: 2026-12-17

## Context

Phase 3 ran plain TCP over IPv6 link-local. Phase 4 must stop an unpaired
device from delivering data and make tampering in transit fail loudly. The
build plan specifies TLS 1.3 with a self-signed certificate per device,
first-connection pairing with a 4-digit code derived from both certificate
fingerprints, certificate pinning, and an accept prompt with Accept, Decline,
and Always accept from this device.

## Decision

1. **TLS 1.3 only.** Sender and receiver use Node `node:tls` with `minVersion`
   and `maxVersion` set to `TLSv1.3`. The receiver requests a client
   certificate, and both sides present their device certificate. Certificate
   chain validation is off (`rejectUnauthorized: false`) because certificates
   are self-signed; trust comes from fingerprint pinning. Both sides check the
   negotiated protocol is `TLSv1.3` and reject a connection without a peer
   certificate.
2. **Per-device identity.** On first run a device generates an ECDSA P-256 key
   and a self-signed X.509 v3 certificate (CN = device ID) and saves them in
   `<dataDir>/identity.json` (mode 0600). No admin rights and no OS certificate
   store changes. A corrupt or mismatched identity file fails loudly.
3. **Fingerprints and pairing code.** A certificate fingerprint is the lowercase
   SHA-256 hex of the DER certificate. The 4-digit pairing code is
   `SHA-256("etherlink-pairing-v1:" + sorted fingerprints joined by ":")`,
   first 32 bits modulo 10000, zero-padded. Fingerprints are sorted, so both
   devices compute the same code.
4. **Pairing flow.** After TLS and mutual HELLO, each side sets
   `pairingRequired` when the peer certificate fingerprint is not in its trust
   store. If either side requires pairing, both show the code and ask their
   user to confirm, then exchange `pair_result` over TLS. Both must confirm
   before either side pins the peer device ID, name, and fingerprint in
   `<dataDir>/settings.json`. A known device ID with a new certificate must
   pair again. Later connections verify the pinned fingerprint silently with no
   prompt. A missing prompt or a decline fails with `pairing_declined`.
5. **Offers and settings.** Pairing completes before OFFER is read. The accept
   prompt shows sender name, file count, size, destination, and free space.
   Choices are accept, decline, or always accept from this device. Always
   accept is stored per trusted device in `settings.json` and is off by default
   for new devices. `--auto-accept` accepts offers from paired devices without
   asking, but it does not skip pairing. The device name is a setting
   (`--name`, saved in `settings.json`). `--data-dir` selects the storage folder
   (default `%LOCALAPPDATA%\EtherLink` on Windows, `~/.etherlink` elsewhere).
6. **Wire format (protocol v3).** HELLO adds `pairingRequired`; adds
   `pair_result { ok, reason? }`. Frames and all other control messages are
   unchanged. `PROTOCOL_VERSION` is 3 and `COMPATIBILITY_NOTES` records the
   clean break. A v2 HELLO without `pairingRequired` parses with the default
   `false` so the receiver rejects it with `protocol_version` before pairing
   or file data.

## Consequences

- An unpaired device stops at pairing; declined pairing writes nothing.
- Tampering with a byte in transit breaks TLS 1.3 integrity; the connection
  fails and nothing is committed.
- Trust is per certificate. Losing `identity.json` or `settings.json` means
  pairing again. The identity file is private user data and is never uploaded.
- No new dependency was added; the small certificate structure is encoded by
  an internal DER builder in `packages/engine/src/identity.ts`.
- Two processes on one machine should use separate `--data-dir` values so they
  do not share one identity and settings file.

## Verification

- Protocol tests: 18 pass, including HELLO `pairingRequired`, `pair_result`,
  and the v2 HELLO default path.
- Engine tests: 130 pass, including 6 in `test/trust.test.ts` (identity
  creation and reload, corrupt file, pairing-code order and fixed vector,
  trust-store persistence, auto-accept default and reset) and 9 loopback
  transfer tests over TLS 1.3 through the fault proxy: first-connection code
  match, silent pinned verification on the next connection, declined pairing,
  changed certificate for a known device ID, always-accept default and
  persistence, corrupted byte in transit, dropped connection with journal,
  cancel, and declined offer.
- Workspace checks: `pnpm build`, `pnpm typecheck`, `pnpm test` (155 tests),
  and `pnpm lint` pass.
- CLI loopback smoke test (one machine, two separate data folders, port
  47901): both sides showed code `4275`; the first 19 B transfer verified. The
  receiver chose "Always accept from this device". The second send skipped the
  pairing and offer prompts, verified `hello (1).txt` (collision renamed), and
  `settings.json` showed `autoAccept: true` for the sender on the receiver and
  `autoAccept: false` on the sender.
- CLI link-local smoke test (one laptop, receiver bound to `::` port 47902,
  sender connected to `fe80::3b00:1e0b:1fe9:c47b%4`): both sides showed code
  `9773`; a 30 B file arrived and verified.
- Two-laptop trust retest: not run in this session.
- No admin rights were used and no network settings were changed; test files
  lived in the system temp folder and were removed.

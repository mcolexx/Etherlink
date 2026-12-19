# ADR-004: TLS 1.3 transport, pairing, and trust

- Status: Accepted (Phase 4)
- Date: 2026-12-17

## Context

Phase 3 ran plain TCP over IPv6 link-local. Phase 4 must stop an unpaired
device from delivering file data and make tampering in transit fail loudly.
The build plan specifies TLS 1.3 with a self-signed certificate per device,
first-connection pairing, certificate pinning, and an accept prompt with
Accept, Decline, and Always accept from this device. The initial four-digit
code derived only from public certificate fingerprints was not sufficient to
authenticate the live TLS connection, so the approved implementation uses a
six-digit code bound to TLS exporter keying material.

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
   SHA-256 hex of the DER certificate. For each TLS connection, both sides call
   `exportKeyingMaterial(32, "EXPORTER-EtherLink-Pairing-v2", context)`, where
   `context` is the UTF-8 encoding of
   `etherlink-pairing-v2:<sorted lowercase fingerprints joined by ':'>`.
   The displayed code is the first 32 bits of
   `HMAC-SHA256(exporter material, context)`, modulo 1,000,000 and zero-padded
   to six digits. The exporter is session-specific and both endpoints derive
   the same material for that TLS connection; public certificate fingerprints
   alone cannot predict or grind the code.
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
6. **Wire format (protocol v4).** The HELLO and `pair_result { ok, reason? }`
   schemas introduced in v3 are unchanged. `PROTOCOL_VERSION` is 4 and
   `COMPATIBILITY_NOTES` records the clean break because the pairing
   authentication semantics changed. A v3 HELLO is rejected with
   `protocol_version` before pairing or file data.

## Consequences

- An unpaired device stops at pairing; declined pairing writes no received
  files. TLS handshake and pairing control bytes are expected before trust.
- The code changes on each TLS session. A TLS-terminating intermediary cannot
  precompute a matching code from public certificates alone; users must still
  compare both displayed codes before confirming.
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
- Engine tests: 135 pass, including 7 in `test/trust.test.ts` (identity
  creation and reload, corrupt file, key/certificate mismatch, pairing-code
  order and six-digit format, trust-store persistence, auto-accept default and
  reset) and 13 loopback transfer tests over TLS 1.3 through the fault proxy:
  first-connection code match, fresh code on a new TLS session, silent pinned
  verification on the next connection, pairing when only one side trusts the
  peer, declined pairing from either side, missing prompt treated as decline,
  changed certificate for a known device ID, always-accept default and
  persistence, corrupted byte in transit, dropped connection with journal,
  cancel, and declined offer.
- Workspace checks at the Phase 4 baseline: `pnpm build`, `pnpm typecheck`,
  `pnpm test` (160 tests), and `pnpm lint` passed before local runtime
  smoke-test data folders were created.
- The earlier CLI loopback and link-local smoke tests used protocol v3. A
  two-laptop v4 retest on 2026-12-19 reportedly showed matching code `644048`,
  verified a 20 B transfer, and completed a second connection without pairing
  prompts using the same per-device data directories.
- The sender's before/after `ipconfig /all` files were byte-for-byte identical.
  The receiver's files differed because the before capture had Ethernet
  disconnected and an older Wi-Fi lease, while the after capture had Ethernet
  connected and a renewed lease. The user reports no leftover static IP or
  altered adapter settings, but the differing snapshots do not establish
  byte-for-byte equality. Repeat with the receiver's link state held constant.
- Admin-prompt status for the two-laptop retest was not reported. Automated
  tests used no admin rights and made no network-setting changes.

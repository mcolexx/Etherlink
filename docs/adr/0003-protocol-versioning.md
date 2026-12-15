# ADR-003: Protocol versioning policy

- Status: Accepted (Phase 1)
- Date: 2026-12-15

## Context

EtherLink ships installers that auto-update. Once real users have builds, a
wire-format change that is not negotiated will break transfers between versions.

## Decision

- `PROTOCOL_VERSION` lives in `packages/protocol/src/version.ts` and starts at 1.
- **Any** change to the wire format (frame layout, message types, fields,
  limits, semantics) lives in `packages/protocol`, bumps `PROTOCOL_VERSION`, and
  adds an entry to `COMPATIBILITY_NOTES`.
- `HELLO` carries the protocol version from the first commit. Both sides compare
  versions before any transfer message. A mismatch fails loudly with
  `protocol_version` and no bytes of file data are sent.
- When a breaking change must interoperate with older builds, the new version
  keeps accepting the previous version during a documented transition window;
  the compatibility note says which versions are accepted and for how long.
- Unknown message types are rejected safely (`parseControlMessage` returns an
  error result; the connection is closed; the receiver never crashes).
- Frame sizes are capped: control payload 1 MiB, data payload 256 KiB,
  manifest chunk ≤ 1000 entries. A declared length over the cap is rejected
  before the payload is buffered.

## Consequences

- A protocol change is a reviewable, versioned event, never a silent edit.
- All wire definitions stay in one package; engine and CLI import types and
  schemas from it.

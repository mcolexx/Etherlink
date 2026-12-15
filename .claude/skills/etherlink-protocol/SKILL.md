---

name: etherlink-protocol
description: Use when changing or debugging the EtherLink wire format, message types, framing, limits, or protocol version. Covers packages/protocol only.
---

# EtherLink protocol

`packages/protocol` is the only place wire formats are defined. Everything else
imports types and schemas from it.

## Frame format

```
byte 0      kind: 1 = control (UTF-8 JSON), 2 = raw data chunk
bytes 1..4  payload length, uint32 big-endian
bytes 5..   payload
```

Limits (`src/framing.ts`): control payload ≤ 1 MiB, data payload ≤ 256 KiB,
streaming chunk 64 KiB (`CHUNK_SIZE`), manifest chunk ≤ 1000 entries.
`FrameDecoder` is incremental and throws `ProtocolError` on malformed input;
the caller closes the connection after a framing error.

## Messages (version 1)

`hello, offer, manifest_chunk, accept, decline, resume_state, file_start,
file_end, file_ack, file_skip, progress, heartbeat, cancel, error`
— Zod schemas in `src/messages.ts`, discriminated on `type`.

Flow: HELLO → OFFER → MANIFEST_CHUNK* → ACCEPT/DECLINE → RESUME_STATE →
(FILE_START → data* → FILE_END → FILE_ACK)*, with FILE_SKIP for files that
changed or became unreadable. HEARTBEAT every 2 s. CANCEL is explicit; a
dropped connection without CANCEL is a "lost" connection (keep the journal).

## Versioning rules

1. Any wire change bumps `PROTOCOL_VERSION` in `src/version.ts` and adds an
   entry to `COMPATIBILITY_NOTES`.
2. HELLO carries the version from the first commit; mismatch fails with
   `protocol_version` before any file data is sent.
3. Unknown message types are rejected safely (`parseControlMessage` returns
   `{ ok: false }`); never crash the receiver.
4. Cap sizes and per-connection resources.
5. Add or update tests in `packages/protocol/test/framing.test.ts`: round-trip
   every message type, malformed JSON, unknown type, invalid fields, fuzzed
   frames split at random chunk boundaries.

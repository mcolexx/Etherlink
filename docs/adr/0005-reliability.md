# ADR-005: Transfer reliability, resume, and performance

- Status: Accepted (Phase 5)
- Date: 2026-12-18

## Context

Phase 4 added TLS 1.3, pairing, and trust. The build plan (section 8) now
requires reliable long transfers: resume after a dropped connection, sleep
inhibition during transfers, sender read-ahead, receiver write pacing,
Unicode normalization, Windows long paths, and source-change handling. The
acceptance test is a cable pull at 62% of a large transfer, with the transfer
resuming, only the in-flight file restarting, and the final report saying all
files are verified.

## Decision

1. **Reconnect and resume.** After the sender has sent an OFFER, a connection
   loss with a retryable error (`connection_closed`, `idle_timeout`,
   `connect_failed`, `connect_timeout`, or receiver `busy`) starts an
   automatic reconnect loop. The sender reuses the same session ID, redoes
   TLS, HELLO, and pairing (silently when the peer certificate is pinned),
   sends the same OFFER and manifest, and reads `resume_state`. Completed
   files from the receiver's journal are skipped; the in-flight file restarts
   from byte 0 (offset-based resume is a later upgrade). Retry delay starts at
   500 ms, doubles to a 5 s cap, and the reconnect budget is 120 s by default
   (`reconnectTimeoutMs`; 0 disables reconnect). The budget resets only after
   a file is acknowledged, so progress from repeated cable pulls gets a fresh
   budget while a link that completes no file (for example a tampered link)
   still reaches the limit. TLS integrity errors (`tls_error`), protocol
   violations, declines, pairing failures, and cancellation are not retried.
   Files skipped before a reconnect are replayed with `file_skip` so receiver
   counters stay consistent.
2. **Receiver accepts its own interrupted session.** The receiver remembers
   the last accepted session (session ID, peer certificate fingerprint,
   top-level name, file count, total bytes). A reconnect with the same values
   continues the session without a second offer prompt. Any other session, or
   a session after the receiver restarts, asks the user again. Cancel,
   decline, protocol failure, tamper failure, and completion clear the
   resumable state; connection loss and idle timeout keep it.
   A TLS record integrity error also clears resumable state and is remembered
   in memory for the same peer fingerprint for 5 minutes. On that peer's next
   connection, after HELLO, the receiver sends the existing control message
   `error { code: "tls_error" }` and closes. The sender treats `tls_error` as
   non-retryable, so tamper fails fast even with default reconnect settings.
   No new message or field is added.
3. **Sleep inhibition.** `SleepInhibitor` is an engine interface
   (`inhibit(reason): () => void`). The sender holds one for the whole send,
   including reconnects; the receiver holds one per incoming session; both
   release it in `finally`, including on failure. The Phase 6 desktop main
   process will supply Electron's `powerSaveBlocker`. The engine has no
   Electron import, and the CLI does not inhibit sleep.
4. **Sender read-ahead.** `readChunksAhead` starts the next disk read before
   yielding the current chunk, so the socket write of chunk N overlaps the
   disk read of chunk N+1. The sender still hashes on the fly, caps chunks at
   the planned file size, and skips a file whose size changes during the
   send.
5. **Receiver write pacing.** `WritePacer` measures each chunk write. Fast
   writes add no delay. When a write takes longer than `targetWriteMs`
   (default 10 ms), the receiver waits for the excess up to `maxDelayMs`
   (default 100 ms) before reading the next chunk. This adaptive pause lets a
   consumer SSD drain its cache after the fast cache fills instead of being
   flooded. Pacing is configurable or disabled with `writePacing: false`.
6. **Unicode and long paths.** `buildPlan` normalizes wire paths and the
   root name to Unicode NFC (macOS-origin NFD names are renamed with reason
   `unicode-normalized`). Windows paths at or over 260 characters use the
   `\\?\` extended-length prefix through `fsPath`/`diskPath` in the scanner,
   sender, receiver, journal, and free-space check. Journal `finalPath` stays
   a forward-slash path relative to the receive root. The wire path format is
   unchanged.
7. **Source changes and metadata.** A file whose size or modified time
   changes between scan and read is checked twice and then reported with
   `file_skip` while the batch continues. Modified timestamps are preserved
   as before.
8. **Wire compatibility.** No message type, field, or frame layout changed,
   so `PROTOCOL_VERSION` stays 4. Reconnect uses the existing OFFER,
   MANIFEST_CHUNK, ACCEPT, and RESUME_STATE messages with the same session
   ID.

## Consequences

- A transient cable pull or idle timeout resumes without user action when the
  first offer was already accepted; no partial file is committed twice.
- Tampering in transit fails with `tls_error` and is never retried. The
  receiver reports the failure to the same peer's next reconnect using the
  existing `error` control message, so the sender stops after at most one
  retry instead of using the whole reconnect budget. An abrupt receiver close
  from other causes can still look like a dropped link and retries until the
  reconnect budget ends, then fails loudly.
- The receiver forgets resumable state on process restart; resume then needs
  a normal offer acceptance.
- Large transfers keep the system awake only when the host app injects a
  `SleepInhibitor`.
- Long-path support removes the 260-character failure for received and sent
  files on Windows. Names are NFC on the wire, so both sides see the same
  spelling.

## Verification

- Engine tests: 149 pass, including new tests for reconnect and resume after
  a fault-proxy drop at 62% of a 16 MiB transfer (first session fails, second
  succeeds with `resumedFiles: 1`, only the in-flight file restarts, all
  three files verify, no part or journal left), a corrupted byte with default
  reconnect settings failing fast with `tls_error` on both sides in under 5 s
  and committing nothing, sleep inhibitor acquire and release on success and
  failure, source change skip with the rest of the batch continuing, a
  received path over 260 characters, NFC normalization of NFD paths, sender
  read-ahead ordering, receiver write pacing delays, and long-path helpers.
- Workspace checks: `pnpm build`, `pnpm typecheck`, and `pnpm test`
  (174 tests) pass. Biome check passes on project source and documentation.
  In the current workspace, full `pnpm lint` also scans untracked Phase 4
  smoke-test runtime files (`identity.json` and `settings.json`) and reports
  formatting errors there; these local identity/settings files are not
  product source and must not be committed.
- CLI loopback smoke on protocol v4: both sides showed code `879725`, the
  sender reported 13 B sent and verified, and the receiver saved `Folder/a.txt`.
- Phase acceptance: the loopback fault-proxy drop at 62% passes. A
  two-laptop cable-pull test on a reported 61.6 GB, 451-file source passed:
  the cable was pulled at 62–63%, both processes stayed running, the sender
  reconnected and resumed at 63%, and the final output reported all verified.
  The sender output reported 451/451 progress, 450 files sent, and 187 files
  already on the receiver; the supplied report did not include a skip count to
  reconcile these figures. The build-plan target is 80 GB, so a full-size
  acceptance run remains pending.
- Automated verification used no admin rights and made no network-setting
  changes; its test files lived in the system temp folder and were removed.
  Admin-prompt status was not reported for the 2026-12-19 two-laptop run.

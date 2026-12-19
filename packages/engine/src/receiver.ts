import { createHash, type Hash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  createServer as createTlsServer,
  type TLSSocket,
  type Server as TlsServer,
} from "node:tls";
import { type ControlMessage, type ManifestEntry, PROTOCOL_VERSION } from "@etherlink/protocol";
import { FrameChannel } from "./channel.js";
import { pickAvailableName } from "./collision.js";
import { readExpectedControl } from "./control.js";
import {
  EtherLinkError,
  PathSafetyError,
  ProtocolViolationError,
  TransferCancelledError,
  TransferDeclinedError,
  TransferFailedError,
} from "./errors.js";
import { type DeviceIdentity, peerCertificateFingerprint } from "./identity.js";
import type { SleepInhibitor } from "./interfaces.js";
import { type JournalEntry, JournalStore } from "./journal.js";
import { getFreeBytes } from "./node-env.js";
import { WritePacer } from "./pacing.js";
import { type PairingInfo, runPairingHandshake } from "./pairing.js";
import { diskPath, findDuplicatePaths, fsPath, validateRelativePath } from "./paths.js";
import { SpeedMeter } from "./speed.js";
import type { TrustStore } from "./trust-store.js";

export interface OfferInfo {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  fileCount: number;
  totalBytes: number;
  topLevelName: string;
  destinationDir: string;
  freeBytes: number;
}

export interface ReceiveProgress {
  sessionId: string;
  currentFile: string | null;
  filesDone: number;
  totalFiles: number;
  bytesDone: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  resumedFiles: number;
}

export interface ReceiveSummary {
  sessionId: string;
  topLevelName: string;
  deviceId: string;
  deviceName: string;
  filesVerified: number;
  bytesVerified: number;
  resumedFiles: number;
  skippedFiles: number;
  durationMs: number;
  destinationDir: string;
}

export type OfferDecision = "accept" | "decline" | "always_accept";

export interface ReceiverOptions {
  host?: string;
  port?: number;
  /** Destination root directory. Received files land under <receiveDir>/<topLevelName>/... */
  receiveDir: string;
  identity: DeviceIdentity;
  deviceName: string;
  trustStore: TrustStore;
  /** Ask the local user to confirm the pairing code on a first connection. */
  onPair?: (info: PairingInfo) => boolean | Promise<boolean>;
  /** How long to wait for the peer's pairing answer. Default 5 minutes. */
  pairingTimeoutMs?: number;
  /** Accept every valid offer from a paired device without calling onOffer. */
  autoAccept?: boolean;
  /** Ask the user. Overrides autoAccept when given. */
  onOffer?: (offer: OfferInfo) => OfferDecision | boolean | Promise<OfferDecision | boolean>;
  onProgress?: (progress: ReceiveProgress) => void;
  /** Prevent system sleep for the duration of an incoming session. */
  sleepInhibitor?: SleepInhibitor;
  /** Adaptive receiver write pacing settings, or false to disable. */
  writePacing?: { targetWriteMs?: number; maxDelayMs?: number } | false;
  idleTimeoutMs?: number;
  handshakeTimeoutMs?: number;
  offerTimeoutMs?: number;
  /** Extra free space required beyond the transfer size. */
  spaceMarginBytes?: number;
}

interface CurrentFileState {
  entry: ManifestEntry;
  tempPath: string;
  handle: FileHandle;
  hash: Hash;
  bytesWritten: number;
  handleClosed: boolean;
}

type SessionOutcome = { ok: true; value: ReceiveSummary } | { ok: false; error: Error };

/** How long a TLS integrity failure is reported to the same peer's next connection. */
const INTEGRITY_FAILURE_TTL_MS = 5 * 60 * 1000;

function validateManifest(
  fileCount: number,
  totalBytes: number,
  manifest: ManifestEntry[],
): string | null {
  if (manifest.length !== fileCount) {
    return `manifest has ${manifest.length} entries, offer promised ${fileCount}`;
  }
  let sum = 0;
  const paths: string[] = [];
  for (let i = 0; i < manifest.length; i++) {
    const entry = manifest[i]!;
    if (entry.index !== i) return `manifest entry ${i} has index ${entry.index}`;
    const validation = validateRelativePath(entry.path);
    if (!validation.ok) {
      return `manifest path ${JSON.stringify(entry.path)} is unsafe (${validation.reason})`;
    }
    paths.push(entry.path);
    sum += entry.size;
  }
  const duplicates = findDuplicatePaths(paths);
  if (duplicates.length > 0) {
    return `manifest has duplicate path ${JSON.stringify(duplicates[0]!.path)}`;
  }
  if (sum !== totalBytes) return `manifest sums to ${sum} bytes, offer says ${totalBytes}`;
  return null;
}

async function ensureInsideRoot(receiveDir: string, dir: string): Promise<void> {
  const realRoot = await fs.realpath(fsPath(receiveDir));
  const realDir = await fs.realpath(dir);
  const rel = path.relative(realRoot, realDir);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new PathSafetyError(`directory escapes the destination root: ${dir}`);
  }
}

async function openTempFile(receiveDir: string, entry: ManifestEntry): Promise<CurrentFileState> {
  const finalAbs = diskPath(receiveDir, entry.path);
  const dir = path.dirname(finalAbs);
  await fs.mkdir(dir, { recursive: true });
  await ensureInsideRoot(receiveDir, dir);
  const tempPath = `${finalAbs}.etherlink-part`;
  const handle = await fs.open(tempPath, "w");
  return {
    entry,
    tempPath,
    handle,
    hash: createHash("sha256"),
    bytesWritten: 0,
    handleClosed: false,
  };
}

async function discardCurrentFile(state: CurrentFileState): Promise<void> {
  try {
    if (!state.handleClosed) await state.handle.close();
  } catch {
    // ignore
  }
  try {
    await fs.unlink(state.tempPath);
  } catch {
    // already gone
  }
}

/**
 * fsync'd temp file is already closed. Commit atomically without overwriting:
 * hard link fails with EEXIST if the name exists; fall back to exists-check +
 * rename on file systems without hard links. Auto-renames on collision.
 */
async function commitFile(
  receiveDir: string,
  file: CurrentFileState,
  sha256: string,
  sessionId: string,
  journal: JournalStore,
): Promise<JournalEntry> {
  const finalAbs = diskPath(receiveDir, file.entry.path);
  const dir = path.dirname(finalAbs);
  const base = path.basename(finalAbs);
  let target = "";
  let chosenName = "";
  let committed = false;

  for (let attempt = 0; attempt < 8 && !committed; attempt++) {
    const names = await fs.readdir(dir);
    const taken = new Set(names.map((name) => name.toLowerCase()));
    const available = pickAvailableName(base, (candidate) => taken.has(candidate.toLowerCase()));
    target = path.join(dir, available);
    chosenName = available;
    try {
      await fs.link(file.tempPath, target);
      await fs.unlink(file.tempPath);
      committed = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EEXIST") continue;
      const exists = await fs
        .lstat(target)
        .then(() => true)
        .catch(() => false);
      if (exists) continue;
      await fs.rename(file.tempPath, target);
      committed = true;
    }
  }
  if (!committed) {
    throw new TransferFailedError("commit_failed", `could not commit ${file.entry.path}`);
  }

  try {
    const time = new Date(file.entry.mtimeMs);
    await fs.utimes(target, time, time);
  } catch {
    // timestamp preservation is best effort
  }

  const relativeDir = path.posix.dirname(file.entry.path);
  const entry: JournalEntry = {
    index: file.entry.index,
    originalPath: file.entry.path,
    finalPath: relativeDir === "." ? chosenName : `${relativeDir}/${chosenName}`,
    sha256,
    size: file.entry.size,
  };
  journal.record(sessionId, entry);
  return entry;
}

/**
 * Receives transfers. One active incoming transfer at a time.
 * Each call to nextSession() resolves with the next outcome (success or error).
 */
export class Receiver {
  private readonly options: ReceiverOptions;
  private server: TlsServer | null = null;
  private boundHost = "";
  private boundPort = 0;
  private busy = false;
  private activeSocket: TLSSocket | null = null;
  private activeChannel: FrameChannel | null = null;
  private activeSessionId = "";
  private activeCancelRequested = false;
  private activeCancelTask: Promise<void> | null = null;
  private resumableSession: {
    sessionId: string;
    peerFingerprint: string;
    topLevelName: string;
    fileCount: number;
    totalBytes: number;
  } | null = null;
  private integrityFailure: { peerFingerprint: string; at: number } | null = null;
  private readonly results: SessionOutcome[] = [];
  private readonly waiters: Array<{
    resolve: (summary: ReceiveSummary) => void;
    reject: (error: Error) => void;
  }> = [];

  constructor(options: ReceiverOptions) {
    this.options = options;
  }

  async listen(): Promise<{ host: string; port: number }> {
    if (this.server) throw new Error("receiver is already listening");
    const host = this.options.host ?? "::";
    const port = this.options.port ?? 0;
    const server = createTlsServer(
      {
        key: this.options.identity.privateKeyPem,
        cert: this.options.identity.certificatePem,
        minVersion: "TLSv1.3",
        maxVersion: "TLSv1.3",
        requestCert: true,
        rejectUnauthorized: false,
        handshakeTimeout: 10_000,
      },
      (socket) => this.onConnection(socket),
    );
    server.on("tlsClientError", () => {
      // Clients that cannot complete TLS 1.3 with a certificate are dropped.
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      server.once("error", onError);
      server.listen(port, host, () => {
        server.off("error", onError);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("unexpected server address");
    this.boundHost = address.address;
    this.boundPort = address.port;
    return { host: this.boundHost, port: this.boundPort };
  }

  /**
   * Ask the current session to stop from the receiver side. Sends CANCEL to the
   * sender, closes the connection, and clears the journal so a later sender
   * retry does not resume a session the user cancelled. Returns false when no
   * session is active.
   */
  hasActiveSession(): boolean {
    return this.activeChannel !== null && this.activeSessionId !== "";
  }

  async cancelActive(): Promise<boolean> {
    const channel = this.activeChannel;
    const sessionId = this.activeSessionId;
    if (!channel || !sessionId) {
      if (this.resumableSession) {
        this.resumableSession = null;
        return true;
      }
      return false;
    }
    this.activeCancelRequested = true;
    this.resumableSession = null;
    const sent = channel
      .sendControl({ type: "cancel", sessionId, reason: "cancelled_by_user" })
      .catch(() => {});
    // Give the sender time to read CANCEL and close its side before this
    // socket is ended, so the cancel frame is not lost to a fast close.
    this.activeCancelTask = new Promise<void>((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 750);
      timer.unref();
      void sent.then(() => channel.whenClosed().then(finish, finish), finish);
    });
    return true;
  }

  /** Resolves with the result of the next session. Rejects if that session failed. */
  nextSession(): Promise<ReceiveSummary> {
    const queued = this.results.shift();
    if (queued) return queued.ok ? Promise.resolve(queued.value) : Promise.reject(queued.error);
    return new Promise<ReceiveSummary>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server) {
      const socket = this.activeSocket;
      if (socket && !socket.destroyed) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(new EtherLinkError("closed", "receiver closed"));
    }
  }

  private deliver(outcome: SessionOutcome): void {
    const waiter = this.waiters.shift();
    if (!waiter) {
      this.results.push(outcome);
      return;
    }
    if (outcome.ok) waiter.resolve(outcome.value);
    else waiter.reject(outcome.error);
  }

  private onConnection(socket: TLSSocket): void {
    socket.setNoDelay(true);
    if (this.busy) {
      const channel = new FrameChannel(socket);
      channel
        .sendControl({
          type: "error",
          code: "busy",
          message: "receiver already has an active incoming transfer",
        })
        .catch(() => {})
        .finally(() => channel.close());
      return;
    }
    this.busy = true;
    this.handleSession(socket).then(
      (summary) => {
        this.busy = false;
        this.deliver({ ok: true, value: summary });
      },
      (err: unknown) => {
        this.busy = false;
        this.deliver({ ok: false, error: err instanceof Error ? err : new Error(String(err)) });
      },
    );
  }

  private async handleSession(socket: TLSSocket): Promise<ReceiveSummary> {
    const opts = this.options;
    const idle = opts.idleTimeoutMs ?? 30_000;
    const handshake = opts.handshakeTimeoutMs ?? 10_000;
    const channel = new FrameChannel(socket, { heartbeatIntervalMs: 2_000 });
    this.activeSocket = socket;
    this.activeChannel = channel;
    this.activeSessionId = "";
    this.activeCancelRequested = false;
    const startedAt = Date.now();
    const meter = new SpeedMeter();
    const pacer = opts.writePacing === false ? null : new WritePacer(opts.writePacing ?? {});
    let releaseSleep: (() => void) | null = null;
    let sessionId = "";
    let peerFingerprintFailed: string | null = null;
    let currentFile: CurrentFileState | null = null;
    let journal: JournalStore | null = null;

    try {
      releaseSleep = opts.sleepInhibitor?.inhibit("EtherLink incoming transfer") ?? null;
      const protocol = socket.getProtocol();
      if (protocol !== "TLSv1.3") {
        throw new EtherLinkError(
          "tls_version",
          `TLS 1.3 is required, but the connection negotiated ${protocol ?? "unknown"}`,
        );
      }
      const peerFingerprint = peerCertificateFingerprint(socket.getPeerCertificate());
      if (!peerFingerprint) {
        throw new EtherLinkError("tls_peer_cert", "client did not present a certificate");
      }
      peerFingerprintFailed = peerFingerprint;
      const hello = await readExpectedControl(channel, "hello", handshake);
      if (hello.protocolVersion !== PROTOCOL_VERSION) {
        await channel
          .sendControl({
            type: "error",
            code: "protocol_version",
            message: `unsupported protocol version ${hello.protocolVersion}; this build speaks ${PROTOCOL_VERSION}`,
          })
          .catch(() => {});
        throw new TransferFailedError(
          "protocol_version",
          `peer speaks protocol version ${hello.protocolVersion}, this build speaks ${PROTOCOL_VERSION}`,
        );
      }
      const integrityFailure = this.integrityFailure;
      if (integrityFailure && Date.now() - integrityFailure.at > INTEGRITY_FAILURE_TTL_MS) {
        this.integrityFailure = null;
      } else if (integrityFailure && integrityFailure.peerFingerprint === peerFingerprint) {
        // The last connection from this peer failed TLS record integrity.
        // Tell its reconnect attempt not to keep retrying a tampered link.
        this.integrityFailure = null;
        const message =
          "TLS record integrity check failed on the previous connection; check the link for tampering";
        await channel.sendControl({ type: "error", code: "tls_error", message }).catch(() => {});
        throw new TransferFailedError("tls_error", message);
      }
      const receiverTrusted = opts.trustStore.findTrusted(peerFingerprint) !== null;
      await channel.sendControl({
        type: "hello",
        protocolVersion: PROTOCOL_VERSION,
        deviceId: opts.identity.deviceId,
        deviceName: opts.deviceName,
        capabilities: [],
        pairingRequired: !receiverTrusted,
      });
      if (!receiverTrusted || hello.pairingRequired) {
        await runPairingHandshake({
          channel,
          tlsSocket: socket,
          identity: opts.identity,
          trustStore: opts.trustStore,
          peer: {
            deviceId: hello.deviceId,
            deviceName: hello.deviceName,
            fingerprint: peerFingerprint,
          },
          role: "receiver",
          onPair: opts.onPair,
          timeoutMs: opts.pairingTimeoutMs ?? 300_000,
        });
      }
      const trustedDevice = opts.trustStore.findTrusted(peerFingerprint);
      if (!trustedDevice) {
        throw new TransferFailedError("not_trusted", "peer is not paired");
      }

      const offer = await readExpectedControl(channel, "offer", handshake);
      sessionId = offer.sessionId;
      this.activeSessionId = sessionId;
      const manifest: ManifestEntry[] = [];
      for (;;) {
        const chunk = await readExpectedControl(channel, "manifest_chunk", idle);
        if (chunk.sessionId !== sessionId) {
          throw new ProtocolViolationError("manifest_chunk for a different session");
        }
        manifest.push(...chunk.entries);
        if (manifest.length > offer.fileCount) {
          throw new ProtocolViolationError("manifest has more entries than the offer");
        }
        if (chunk.done) break;
      }
      const manifestProblem = validateManifest(offer.fileCount, offer.totalBytes, manifest);
      if (manifestProblem) {
        await channel.sendControl({ type: "decline", sessionId, reason: "invalid_manifest" });
        throw new TransferFailedError("invalid_manifest", manifestProblem);
      }

      const freeBytes = await getFreeBytes(opts.receiveDir);
      const margin =
        opts.spaceMarginBytes ?? Math.max(64 * 1024 * 1024, Math.floor(offer.totalBytes * 0.01));
      if (freeBytes < offer.totalBytes + margin) {
        await channel.sendControl({ type: "decline", sessionId, reason: "insufficient_space" });
        throw new TransferFailedError(
          "insufficient_space",
          `not enough free space in ${opts.receiveDir}: need ${offer.totalBytes + margin} bytes, have ${freeBytes}`,
        );
      }

      const info: OfferInfo = {
        sessionId,
        deviceId: hello.deviceId,
        deviceName: hello.deviceName,
        fileCount: offer.fileCount,
        totalBytes: offer.totalBytes,
        topLevelName: offer.topLevelName,
        destinationDir: opts.receiveDir,
        freeBytes,
      };
      // A reconnect from the same peer with the same session continues a
      // session the user already accepted; no second offer prompt.
      const resumeKey = {
        sessionId,
        peerFingerprint,
        topLevelName: offer.topLevelName,
        fileCount: offer.fileCount,
        totalBytes: offer.totalBytes,
      };
      const resumable = this.resumableSession;
      const isResumedSession =
        resumable !== null &&
        resumable.sessionId === resumeKey.sessionId &&
        resumable.peerFingerprint === resumeKey.peerFingerprint &&
        resumable.topLevelName === resumeKey.topLevelName &&
        resumable.fileCount === resumeKey.fileCount &&
        resumable.totalBytes === resumeKey.totalBytes;
      let accepted = isResumedSession || Boolean(opts.autoAccept) || trustedDevice.autoAccept;
      if (!accepted && opts.onOffer) {
        const decision = await opts.onOffer(info);
        if (decision === "always_accept") {
          await opts.trustStore.setAutoAccept(trustedDevice.deviceId, true);
          accepted = true;
        } else {
          accepted = decision === "accept" || decision === true;
        }
      }
      if (!accepted) {
        await channel.sendControl({ type: "decline", sessionId, reason: "declined_by_user" });
        throw new TransferDeclinedError("declined_by_user");
      }

      await fs.mkdir(fsPath(opts.receiveDir), { recursive: true });
      await channel.sendControl({ type: "accept", sessionId, freeBytes });
      this.resumableSession = resumeKey;

      journal = JournalStore.forSession(opts.receiveDir, sessionId);
      const loaded = journal.load();
      const completed = new Map<number, JournalEntry>();
      if (loaded && loaded.sessionId === sessionId) {
        for (const entry of loaded.entries) {
          const manifestEntry = manifest[entry.index];
          if (
            manifestEntry &&
            entry.originalPath === manifestEntry.path &&
            entry.size === manifestEntry.size &&
            !completed.has(entry.index)
          ) {
            completed.set(entry.index, entry);
          }
        }
      }
      const resumedCount = completed.size;
      await channel.sendControl({
        type: "resume_state",
        sessionId,
        completed: [...completed.keys()].sort((a, b) => a - b),
      });

      const totalFiles = manifest.length;
      const totalBytes = offer.totalBytes;
      const skipped = new Set<number>();
      let finishedFiles = completed.size;
      let skippedCount = 0;
      let skippedBytes = 0;
      let bytesCommitted = 0;
      for (const entry of completed.values()) bytesCommitted += entry.size;
      let bytesInFlight = 0;
      let sessionBytes = 0;
      let lastEmit = 0;
      meter.record(0, startedAt);

      const emitProgress = (force: boolean): void => {
        const now = Date.now();
        if (!force && now - lastEmit < 200) return;
        lastEmit = now;
        const bytesDone = bytesCommitted + bytesInFlight;
        const speed = meter.bytesPerSecond();
        opts.onProgress?.({
          sessionId,
          currentFile: currentFile?.entry.path ?? null,
          filesDone: finishedFiles,
          totalFiles,
          bytesDone,
          totalBytes,
          speedBytesPerSec: speed,
          etaSeconds: meter.etaSeconds(Math.max(0, totalBytes - bytesDone)),
          resumedFiles: resumedCount,
        });
      };

      while (finishedFiles < totalFiles) {
        if (this.activeCancelRequested) {
          throw new TransferCancelledError("cancelled_by_user");
        }
        const event = await channel.nextEvent(idle);
        if (this.activeCancelRequested) {
          throw new TransferCancelledError("cancelled_by_user");
        }
        if (event.kind === "data") {
          if (!currentFile) throw new ProtocolViolationError("data frame without an active file");
          const chunk = event.chunk;
          if (currentFile.bytesWritten + chunk.length > currentFile.entry.size) {
            await discardCurrentFile(currentFile);
            currentFile = null;
            throw new ProtocolViolationError("file data exceeds the declared size");
          }
          const writeStarted = performance.now();
          await currentFile.handle.write(chunk);
          if (pacer) await pacer.afterWrite(performance.now() - writeStarted);
          currentFile.hash.update(chunk);
          currentFile.bytesWritten += chunk.length;
          bytesInFlight += chunk.length;
          sessionBytes += chunk.length;
          meter.record(sessionBytes, Date.now());
          emitProgress(false);
          continue;
        }

        const message: ControlMessage = event.message;
        switch (message.type) {
          case "heartbeat":
          case "progress":
            break;

          case "cancel": {
            if (currentFile) {
              await discardCurrentFile(currentFile);
              currentFile = null;
            }
            journal.clear();
            throw new TransferCancelledError(message.reason || "cancelled_by_sender");
          }

          case "file_start": {
            if (message.sessionId !== sessionId) {
              throw new ProtocolViolationError("file_start for a different session");
            }
            if (currentFile) throw new ProtocolViolationError("file_start while a file is active");
            const entry = manifest[message.index];
            if (!entry || entry.path !== message.path || entry.size !== message.size) {
              throw new ProtocolViolationError("file_start does not match the manifest");
            }
            if (completed.has(message.index) || skipped.has(message.index)) {
              throw new ProtocolViolationError("file_start for a finished file");
            }
            currentFile = await openTempFile(opts.receiveDir, entry);
            emitProgress(true);
            break;
          }

          case "file_end": {
            if (
              !currentFile ||
              currentFile.entry.index !== message.index ||
              message.sessionId !== sessionId
            ) {
              throw new ProtocolViolationError("file_end without a matching file_start");
            }
            const file = currentFile;
            currentFile = null;
            if (file.bytesWritten !== file.entry.size) {
              await discardCurrentFile(file);
              await channel
                .sendControl({
                  type: "file_ack",
                  sessionId,
                  index: file.entry.index,
                  name: file.entry.path,
                  ok: false,
                  error: "size_mismatch",
                })
                .catch(() => {});
              throw new TransferFailedError(
                "size_mismatch",
                `size mismatch for ${file.entry.path}: got ${file.bytesWritten}, expected ${file.entry.size}`,
              );
            }
            const localHash = file.hash.digest("hex");
            if (localHash !== message.sha256) {
              await discardCurrentFile(file);
              await channel
                .sendControl({
                  type: "file_ack",
                  sessionId,
                  index: file.entry.index,
                  name: file.entry.path,
                  ok: false,
                  error: "hash_mismatch",
                })
                .catch(() => {});
              throw new TransferFailedError(
                "hash_mismatch",
                `hash mismatch for ${file.entry.path}: local ${localHash}, sender ${message.sha256}`,
              );
            }
            await file.handle.sync();
            await file.handle.close();
            file.handleClosed = true;
            const committed = await commitFile(
              opts.receiveDir,
              file,
              message.sha256,
              sessionId,
              journal,
            );
            completed.set(file.entry.index, committed);
            finishedFiles++;
            bytesCommitted += file.entry.size;
            bytesInFlight = 0;
            emitProgress(true);
            await channel.sendControl({
              type: "file_ack",
              sessionId,
              index: file.entry.index,
              name: committed.finalPath,
              ok: true,
            });
            break;
          }

          case "file_skip": {
            if (message.sessionId !== sessionId) {
              throw new ProtocolViolationError("file_skip for a different session");
            }
            const entry = manifest[message.index];
            if (!entry) throw new ProtocolViolationError("file_skip for an unknown index");
            if (completed.has(message.index) || skipped.has(message.index)) {
              throw new ProtocolViolationError("file_skip for a finished file");
            }
            if (currentFile && currentFile.entry.index === message.index) {
              await discardCurrentFile(currentFile);
              currentFile = null;
            }
            skipped.add(message.index);
            skippedCount++;
            skippedBytes += entry.size;
            finishedFiles++;
            bytesInFlight = 0;
            emitProgress(true);
            break;
          }

          default:
            throw new ProtocolViolationError(`unexpected message ${message.type} from sender`);
        }
      }

      emitProgress(true);
      journal.clear();
      if (this.resumableSession?.sessionId === sessionId) this.resumableSession = null;
      return {
        sessionId,
        topLevelName: offer.topLevelName,
        deviceId: hello.deviceId,
        deviceName: hello.deviceName,
        filesVerified: totalFiles - skippedCount,
        bytesVerified: totalBytes - skippedBytes,
        resumedFiles: resumedCount,
        skippedFiles: skippedCount,
        durationMs: Date.now() - startedAt,
        destinationDir: opts.receiveDir,
      };
    } catch (err) {
      if (currentFile) {
        await discardCurrentFile(currentFile);
        currentFile = null;
      }
      let code = err instanceof EtherLinkError ? err.code : "unknown";
      let cancelledByReceiver = false;
      if (this.activeCancelRequested) {
        journal?.clear();
        code = "cancelled";
        cancelledByReceiver = true;
      }
      if (code === "tls_error" && peerFingerprintFailed) {
        this.integrityFailure = { peerFingerprint: peerFingerprintFailed, at: Date.now() };
      }
      if (
        this.resumableSession?.sessionId === sessionId &&
        code !== "connection_closed" &&
        code !== "idle_timeout"
      ) {
        this.resumableSession = null;
      }
      if (cancelledByReceiver) throw new TransferCancelledError("cancelled_by_user");
      throw err;
    } finally {
      this.activeSocket = null;
      const cancelTask = this.activeCancelTask;
      if (this.activeChannel === channel) {
        this.activeChannel = null;
        this.activeSessionId = "";
        this.activeCancelRequested = false;
        this.activeCancelTask = null;
      }
      if (cancelTask) await cancelTask.catch(() => {});
      channel.close();
      try {
        releaseSleep?.();
      } catch {
        // best effort
      }
    }
  }
}

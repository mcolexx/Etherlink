import { createHash, randomBytes } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import fs from "node:fs/promises";
import type { TLSSocket } from "node:tls";
import { connect as tlsConnect } from "node:tls";
import {
  CHUNK_SIZE,
  type FileAckMessage,
  MAX_MANIFEST_CHUNK_ENTRIES,
  PROTOCOL_VERSION,
} from "@etherlink/protocol";
import { FrameChannel } from "./channel.js";
import { errorCode, readExpectedControl, sleep, throwIfCancelled } from "./control.js";
import {
  EtherLinkError,
  IdleTimeoutError,
  ProtocolViolationError,
  TransferCancelledError,
  TransferDeclinedError,
  TransferFailedError,
} from "./errors.js";
import { type DeviceIdentity, peerCertificateFingerprint } from "./identity.js";
import type { SleepInhibitor } from "./interfaces.js";
import { type PairingInfo, runPairingHandshake } from "./pairing.js";
import { fsPath } from "./paths.js";
import type { TransferPlan } from "./preflight.js";
import { readChunksAhead } from "./read-ahead.js";
import { SpeedMeter } from "./speed.js";
import type { TrustStore } from "./trust-store.js";

export interface SendProgress {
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

export interface SkippedFileReport {
  path: string;
  reason: string;
}

export interface ReconnectInfo {
  attempt: number;
  delayMs: number;
  error: string;
}

export interface SendSummary {
  sessionId: string;
  topLevelName: string;
  filesSent: number;
  filesSkipped: number;
  resumedFiles: number;
  /** Number of reconnect attempts made after connection losses. */
  reconnects: number;
  bytesSent: number;
  durationMs: number;
  skipped: SkippedFileReport[];
}

export interface SenderOptions {
  host: string;
  port: number;
  identity: DeviceIdentity;
  deviceName: string;
  trustStore: TrustStore;
  /** Ask the local user to confirm the pairing code on a first connection. */
  onPair?: (info: PairingInfo) => boolean | Promise<boolean>;
  /** How long to wait for the peer's pairing answer. Default 5 minutes. */
  pairingTimeoutMs?: number;
  /** Prevent system sleep for the duration of the send, including reconnects. */
  sleepInhibitor?: SleepInhibitor;
  plan: TransferPlan;
  onProgress?: (progress: SendProgress) => void;
  /** Abort to cancel the transfer (sends CANCEL to the receiver). */
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  handshakeTimeoutMs?: number;
  /** How long to wait for the receiver's accept/decline. */
  offerTimeoutMs?: number;
  chunkSize?: number;
  connectTimeoutMs?: number;
  manifestChunkSize?: number;
  /** How long to keep retrying after a dropped connection. 0 disables reconnect. Default 120000 ms. */
  reconnectTimeoutMs?: number;
  /** First wait before a reconnect attempt, in ms. Default 500. */
  reconnectInitialDelayMs?: number;
  /** Maximum wait between reconnect attempts, in ms. Default 5000. */
  reconnectMaxDelayMs?: number;
  /** Called before each reconnect attempt (sleeping for delayMs next). */
  onReconnect?: (info: ReconnectInfo) => void;
}

function connectTlsSocket(
  host: string,
  port: number,
  identity: DeviceIdentity,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TransferCancelledError("cancelled"));
      return;
    }
    const socket = tlsConnect({
      host,
      port,
      key: identity.privateKeyPem,
      cert: identity.certificatePem,
      rejectUnauthorized: false,
      minVersion: "TLSv1.3",
      maxVersion: "TLSv1.3",
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      socket.off("error", onError);
      socket.off("secureConnect", onSecure);
      fn();
    };
    const onSecure = () =>
      finish(() => {
        socket.setNoDelay(true);
        resolve(socket);
      });
    const onError = (err: Error) =>
      finish(() => {
        socket.destroy();
        reject(
          new EtherLinkError(
            "connect_failed",
            `could not connect to ${host}:${port}: ${err.message}`,
          ),
        );
      });
    const onAbort = () =>
      finish(() => {
        socket.destroy();
        reject(new TransferCancelledError("cancelled"));
      });
    const timer = setTimeout(
      () =>
        finish(() => {
          socket.destroy();
          reject(new EtherLinkError("connect_timeout", `timed out connecting to ${host}:${port}`));
        }),
      timeoutMs,
    );
    timer.unref();
    socket.once("secureConnect", onSecure);
    socket.once("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(new TransferCancelledError("cancelled"));
  if (!signal) return sleep(ms);
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TransferCancelledError("cancelled"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Send a planned transfer to a receiver. The sender streams each file with
 * SHA-256 computed on the fly; a file is only counted as done after the
 * receiver acknowledges it (hash verified and committed). Source changes
 * mid-send are retried once, then skipped.
 *
 * If the connection drops after the offer, the sender reconnects with the
 * same session ID and resumes: the receiver's journal reports completed files,
 * so only the in-flight file restarts.
 */
export async function sendTransfer(options: SenderOptions): Promise<SendSummary> {
  const { plan, signal } = options;
  const idle = options.idleTimeoutMs ?? 30_000;
  const chunkSize = options.chunkSize ?? CHUNK_SIZE;
  const manifestChunkSize = Math.max(
    1,
    Math.min(options.manifestChunkSize ?? 500, MAX_MANIFEST_CHUNK_ENTRIES),
  );
  const reconnectTimeoutMs = Math.max(0, options.reconnectTimeoutMs ?? 120_000);
  const initialDelay = Math.max(1, options.reconnectInitialDelayMs ?? 500);
  const maxDelay = Math.max(initialDelay, options.reconnectMaxDelayMs ?? 5_000);
  const startedAt = Date.now();
  const sessionId = randomBytes(16).toString("hex");
  const files = plan.files;
  const totalFiles = files.length;
  const totalBytes = plan.totalBytes;

  const ackedIndices = new Set<number>();
  const skippedIndices = new Map<number, string>();
  const resumedIndices = new Set<number>();
  const completedIndices = new Set<number>();
  let bytesSent = 0;
  let bytesCompleted = 0;
  let inFlight = 0;
  let currentFile: string | null = null;
  let lastEmit = 0;
  let reconnects = 0;
  const meter = new SpeedMeter();
  meter.record(0, startedAt);

  throwIfCancelled(signal);
  const releaseSleep = options.sleepInhibitor?.inhibit("EtherLink outgoing transfer") ?? null;

  const emit = (force: boolean): void => {
    const now = Date.now();
    if (!force && now - lastEmit < 200) return;
    lastEmit = now;
    const doneBytes = bytesCompleted + inFlight;
    const speed = meter.bytesPerSecond();
    options.onProgress?.({
      sessionId,
      currentFile,
      filesDone: new Set([...completedIndices, ...skippedIndices.keys()]).size,
      totalFiles,
      bytesDone: Math.min(doneBytes, totalBytes),
      totalBytes,
      speedBytesPerSec: speed,
      etaSeconds: meter.etaSeconds(Math.max(0, totalBytes - doneBytes)),
      resumedFiles: resumedIndices.size,
    });
  };

  let everOffered = false;
  let attemptNumber = 0;
  let retryDelay = initialDelay;
  let reconnectDeadline: number | null = null;

  const runAttempt = async (currentAttempt: number): Promise<void> => {
    const baseConnectTimeout = options.connectTimeoutMs ?? 5_000;
    const connectTimeout =
      currentAttempt > 1 ? Math.min(baseConnectTimeout, 2_000) : baseConnectTimeout;
    const socket = await connectTlsSocket(
      options.host,
      options.port,
      options.identity,
      connectTimeout,
      signal,
    );
    const protocol = socket.getProtocol();
    if (protocol !== "TLSv1.3") {
      socket.destroy();
      throw new EtherLinkError(
        "tls_version",
        `TLS 1.3 is required, but the connection negotiated ${protocol ?? "unknown"}`,
      );
    }
    const peerFingerprint = peerCertificateFingerprint(socket.getPeerCertificate());
    if (!peerFingerprint) {
      socket.destroy();
      throw new EtherLinkError("tls_peer_cert", "receiver did not present a certificate");
    }
    const channel = new FrameChannel(socket, { heartbeatIntervalMs: 2_000 });
    let attemptOffered = false;

    const pendingAcks = new Map<
      number,
      { resolve: (ack: FileAckMessage) => void; reject: (err: Error) => void; onAbort: () => void }
    >();
    let remoteFailure: Error | null = null;
    const failPendingAcks = (error: Error) => {
      for (const [index, pending] of pendingAcks) {
        pendingAcks.delete(index);
        signal?.removeEventListener("abort", pending.onAbort);
        pending.reject(error);
      }
    };

    const waitForAck = (index: number): Promise<FileAckMessage> => {
      if (remoteFailure) return Promise.reject(remoteFailure);
      return new Promise<FileAckMessage>((resolve, reject) => {
        let timer: NodeJS.Timeout | undefined;
        const onAbort = () => {
          if (timer) clearTimeout(timer);
          pendingAcks.delete(index);
          reject(new TransferCancelledError("cancelled"));
        };
        timer = setTimeout(() => {
          pendingAcks.delete(index);
          signal?.removeEventListener("abort", onAbort);
          reject(new IdleTimeoutError(`no acknowledgement for file ${index} within ${idle} ms`));
        }, idle);
        timer.unref();
        signal?.addEventListener("abort", onAbort, { once: true });
        pendingAcks.set(index, {
          resolve: (ack) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            resolve(ack);
          },
          reject: (error) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            reject(error);
          },
          onAbort,
        });
      });
    };

    let readerPromise: Promise<void> = Promise.resolve();
    const runReader = async (): Promise<void> => {
      try {
        for (;;) {
          const event = await channel.nextEvent(24 * 60 * 60 * 1000);
          if (event.kind === "data") {
            throw new ProtocolViolationError("unexpected data frame from receiver");
          }
          const message = event.message;
          if (message.type === "heartbeat" || message.type === "progress") continue;
          if (message.type === "file_ack") {
            const pending = pendingAcks.get(message.index);
            if (pending) {
              pendingAcks.delete(message.index);
              pending.resolve(message);
            }
            continue;
          }
          if (message.type === "error") {
            const error = new TransferFailedError(message.code, message.message);
            if (!remoteFailure) remoteFailure = error;
            failPendingAcks(error);
            continue;
          }
          if (message.type === "cancel") {
            const error = new TransferCancelledError(message.reason || "cancelled by receiver");
            if (!remoteFailure) remoteFailure = error;
            failPendingAcks(error);
            continue;
          }
          if (message.type === "decline") {
            const error = new TransferDeclinedError(message.reason);
            if (!remoteFailure) remoteFailure = error;
            failPendingAcks(error);
            continue;
          }
          throw new ProtocolViolationError(`unexpected message ${message.type} from receiver`);
        }
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        if (!remoteFailure) remoteFailure = error;
        failPendingAcks(error);
      }
    };

    try {
      const senderTrusted = options.trustStore.findTrusted(peerFingerprint) !== null;
      await channel.sendControl({
        type: "hello",
        protocolVersion: PROTOCOL_VERSION,
        deviceId: options.identity.deviceId,
        deviceName: options.deviceName,
        capabilities: [],
        pairingRequired: !senderTrusted,
      });
      const hello = await readExpectedControl(
        channel,
        "hello",
        options.handshakeTimeoutMs ?? 10_000,
        signal,
      );
      if (hello.protocolVersion !== PROTOCOL_VERSION) {
        throw new TransferFailedError(
          "protocol_version",
          `peer speaks protocol version ${hello.protocolVersion}, this build speaks ${PROTOCOL_VERSION}`,
        );
      }
      if (!senderTrusted || hello.pairingRequired) {
        await runPairingHandshake({
          channel,
          tlsSocket: socket,
          identity: options.identity,
          trustStore: options.trustStore,
          peer: {
            deviceId: hello.deviceId,
            deviceName: hello.deviceName,
            fingerprint: peerFingerprint,
          },
          role: "sender",
          onPair: options.onPair,
          timeoutMs: options.pairingTimeoutMs ?? 300_000,
          signal,
        });
      }

      attemptOffered = true;
      everOffered = true;
      await channel.sendControl({
        type: "offer",
        sessionId,
        fileCount: files.length,
        totalBytes,
        topLevelName: plan.rootName,
      });
      if (files.length === 0) {
        await channel.sendControl({ type: "manifest_chunk", sessionId, entries: [], done: true });
      } else {
        for (let offset = 0; offset < files.length; offset += manifestChunkSize) {
          const slice = files.slice(offset, offset + manifestChunkSize);
          await channel.sendControl({
            type: "manifest_chunk",
            sessionId,
            entries: slice.map((file) => ({
              index: file.index,
              path: file.relativePath,
              size: file.size,
              mtimeMs: file.mtimeMs,
            })),
            done: offset + slice.length >= files.length,
          });
        }
      }

      await readExpectedControl(channel, "accept", options.offerTimeoutMs ?? 300_000, signal);
      const resume = await readExpectedControl(channel, "resume_state", idle, signal);
      readerPromise = runReader();

      const completed = new Set<number>();
      for (const index of resume.completed) {
        if (Number.isInteger(index) && index >= 0 && index < totalFiles && !completed.has(index)) {
          completed.add(index);
          resumedIndices.add(index);
          if (!completedIndices.has(index)) {
            completedIndices.add(index);
            bytesCompleted += files[index]?.size ?? 0;
          }
        }
      }

      // Replay files skipped before a reconnect so the receiver's counters match.
      const skippedOrdered = [...skippedIndices.entries()].sort((a, b) => a[0] - b[0]);
      for (const [index, reason] of skippedOrdered) {
        await channel.sendControl({ type: "file_skip", sessionId, index, reason });
      }
      emit(true);

      for (const file of files) {
        if (completed.has(file.index) || skippedIndices.has(file.index)) continue;
        throwIfCancelled(signal);
        currentFile = file.relativePath;
        emit(true);

        // Source-change check with one retry.
        let stable = false;
        let changeReason = "changed_since_scan";
        for (let attempt = 0; attempt < 2 && !stable; attempt++) {
          try {
            const stat = await fs.stat(fsPath(file.absPath));
            if (stat.size === file.size && Math.abs(stat.mtimeMs - file.mtimeMs) <= 2) {
              stable = true;
            } else {
              changeReason = "changed_since_scan";
            }
          } catch (err) {
            changeReason = `unavailable:${errorCode(err)}`;
          }
          if (!stable && attempt === 0) await sleep(50);
        }
        if (!stable) {
          await channel.sendControl({
            type: "file_skip",
            sessionId,
            index: file.index,
            reason: changeReason,
          });
          skippedIndices.set(file.index, changeReason);
          inFlight = 0;
          currentFile = null;
          emit(true);
          continue;
        }

        await channel.sendControl({
          type: "file_start",
          sessionId,
          index: file.index,
          path: file.relativePath,
          size: file.size,
        });
        const hash = createHash("sha256");
        let position = 0;
        let readError: string | null = null;
        let handle: FileHandle | null = null;
        try {
          handle = await fs.open(fsPath(file.absPath), "r");
        } catch (err) {
          readError = `open_failed:${errorCode(err)}`;
        }
        if (handle) {
          try {
            for await (const chunk of readChunksAhead(handle, chunkSize)) {
              throwIfCancelled(signal);
              if (position + chunk.length > file.size) {
                readError = "changed_during_send";
                break;
              }
              hash.update(chunk);
              await channel.sendData(chunk);
              position += chunk.length;
              bytesSent += chunk.length;
              inFlight += chunk.length;
              meter.record(bytesSent, Date.now());
              emit(false);
            }
          } catch (err) {
            if (err instanceof EtherLinkError) throw err;
            readError = `read_failed:${errorCode(err)}`;
          } finally {
            await handle.close().catch(() => {});
          }
        }

        if (readError !== null || position !== file.size) {
          const reason = readError ?? "changed_during_send";
          await channel.sendControl({
            type: "file_skip",
            sessionId,
            index: file.index,
            reason,
          });
          skippedIndices.set(file.index, reason);
          inFlight = 0;
          currentFile = null;
          emit(true);
          continue;
        }

        await channel.sendControl({
          type: "file_end",
          sessionId,
          index: file.index,
          sha256: hash.digest("hex"),
        });
        const ack = await waitForAck(file.index);
        if (!ack.ok) {
          throw new TransferFailedError(
            ack.error ?? "file_rejected",
            `receiver rejected ${file.relativePath}: ${ack.error ?? "unknown error"}`,
          );
        }
        ackedIndices.add(file.index);
        if (!completedIndices.has(file.index)) {
          completedIndices.add(file.index);
          bytesCompleted += file.size;
        }
        // Real progress: a fresh reconnect budget for later drops. A tampered
        // link that never completes a file does not get a new budget.
        reconnectDeadline = null;
        retryDelay = initialDelay;
        inFlight = 0;
        currentFile = null;
        emit(true);
      }
      emit(true);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (attemptOffered && error instanceof TransferCancelledError) {
        await channel
          .sendControl({ type: "cancel", sessionId, reason: "cancelled_by_user" })
          .catch(() => {});
      }
      throw error;
    } finally {
      channel.close();
      await readerPromise;
    }
  };

  const retryableCodes = new Set([
    "connection_closed",
    "idle_timeout",
    "connect_failed",
    "connect_timeout",
    "busy",
  ]);
  const isRetryable = (error: Error): boolean =>
    error instanceof EtherLinkError && retryableCodes.has(error.code);

  try {
    for (;;) {
      attemptNumber++;
      throwIfCancelled(signal);
      try {
        await runAttempt(attemptNumber);
        return {
          sessionId,
          topLevelName: plan.rootName,
          filesSent: ackedIndices.size,
          filesSkipped: skippedIndices.size,
          resumedFiles: resumedIndices.size,
          reconnects,
          bytesSent,
          durationMs: Date.now() - startedAt,
          skipped: [...skippedIndices.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([index, reason]) => ({
              path: files[index]?.relativePath ?? String(index),
              reason,
            })),
        };
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        if (signal?.aborted || error instanceof TransferCancelledError) throw error;
        if (!everOffered || reconnectTimeoutMs <= 0 || !isRetryable(error)) throw error;
        if (reconnectDeadline === null) reconnectDeadline = Date.now() + reconnectTimeoutMs;
        const remaining = reconnectDeadline - Date.now();
        if (remaining <= 0) throw error;
        const wait = Math.min(retryDelay, remaining);
        reconnects++;
        options.onReconnect?.({
          attempt: reconnects,
          delayMs: wait,
          error: error.message,
        });
        await delayWithAbort(wait, signal);
        retryDelay = Math.min(maxDelay, retryDelay * 2);
        inFlight = 0;
        currentFile = null;
      }
    }
  } finally {
    try {
      releaseSleep?.();
    } catch {
      // best effort
    }
  }
}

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
import { type PairingInfo, runPairingHandshake } from "./pairing.js";
import type { TransferPlan } from "./preflight.js";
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

export interface SendSummary {
  sessionId: string;
  topLevelName: string;
  filesSent: number;
  filesSkipped: number;
  resumedFiles: number;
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

/**
 * Send a planned transfer to a receiver.
 * The sender streams each file with SHA-256 computed on the fly; a file is
 * only counted as done after the receiver acknowledges it (hash verified and
 * committed). Source changes mid-send are retried once, then skipped.
 */
export async function sendTransfer(options: SenderOptions): Promise<SendSummary> {
  const { plan, signal } = options;
  const idle = options.idleTimeoutMs ?? 30_000;
  const chunkSize = options.chunkSize ?? CHUNK_SIZE;
  const manifestChunkSize = Math.max(
    1,
    Math.min(options.manifestChunkSize ?? 500, MAX_MANIFEST_CHUNK_ENTRIES),
  );
  const startedAt = Date.now();

  throwIfCancelled(signal);
  const socket = await connectTlsSocket(
    options.host,
    options.port,
    options.identity,
    options.connectTimeoutMs ?? 5_000,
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
  const sessionId = randomBytes(16).toString("hex");
  let sessionOffered = false;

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

    sessionOffered = true;
    await channel.sendControl({
      type: "offer",
      sessionId,
      fileCount: plan.files.length,
      totalBytes: plan.totalBytes,
      topLevelName: plan.rootName,
    });
    if (plan.files.length === 0) {
      await channel.sendControl({ type: "manifest_chunk", sessionId, entries: [], done: true });
    } else {
      for (let offset = 0; offset < plan.files.length; offset += manifestChunkSize) {
        const slice = plan.files.slice(offset, offset + manifestChunkSize);
        await channel.sendControl({
          type: "manifest_chunk",
          sessionId,
          entries: slice.map((file) => ({
            index: file.index,
            path: file.relativePath,
            size: file.size,
            mtimeMs: file.mtimeMs,
          })),
          done: offset + slice.length >= plan.files.length,
        });
      }
    }

    await readExpectedControl(channel, "accept", options.offerTimeoutMs ?? 300_000, signal);
    const resume = await readExpectedControl(channel, "resume_state", idle, signal);
    readerPromise = runReader();

    const files = plan.files;
    const totalFiles = files.length;
    const totalBytes = plan.totalBytes;
    const completed = new Set<number>();
    let resumedFiles = 0;
    for (const index of resume.completed) {
      if (Number.isInteger(index) && index >= 0 && index < totalFiles && !completed.has(index)) {
        completed.add(index);
        resumedFiles++;
      }
    }

    let filesSent = 0;
    let filesSkipped = 0;
    let bytesSent = 0;
    let bytesDone = 0;
    for (const index of completed) bytesDone += files[index]?.size ?? 0;
    let inFlight = 0;
    let currentFile: string | null = null;
    let lastEmit = 0;
    const skipped: SkippedFileReport[] = [];
    const meter = new SpeedMeter();
    meter.record(0, startedAt);

    const emit = (force: boolean): void => {
      const now = Date.now();
      if (!force && now - lastEmit < 200) return;
      lastEmit = now;
      const doneBytes = bytesDone + inFlight;
      const speed = meter.bytesPerSecond();
      options.onProgress?.({
        sessionId,
        currentFile,
        filesDone: resumedFiles + filesSent + filesSkipped,
        totalFiles,
        bytesDone: doneBytes,
        totalBytes,
        speedBytesPerSec: speed,
        etaSeconds: meter.etaSeconds(Math.max(0, totalBytes - doneBytes)),
        resumedFiles,
      });
    };
    emit(true);

    for (const file of files) {
      if (completed.has(file.index)) continue;
      throwIfCancelled(signal);
      currentFile = file.relativePath;
      emit(true);

      // Source-change check with one retry.
      let stable = false;
      let changeReason = "changed_since_scan";
      for (let attempt = 0; attempt < 2 && !stable; attempt++) {
        try {
          const stat = await fs.stat(file.absPath);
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
        filesSkipped++;
        skipped.push({ path: file.relativePath, reason: changeReason });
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
      const buffer = Buffer.allocUnsafe(chunkSize);
      let position = 0;
      let readError: string | null = null;
      let handle: FileHandle | null = null;
      try {
        handle = await fs.open(file.absPath, "r");
      } catch (err) {
        readError = `open_failed:${errorCode(err)}`;
      }
      if (handle) {
        try {
          for (;;) {
            throwIfCancelled(signal);
            let bytesRead = 0;
            try {
              ({ bytesRead } = await handle.read(buffer, 0, chunkSize, position));
            } catch (err) {
              readError = `read_failed:${errorCode(err)}`;
              break;
            }
            if (bytesRead === 0) break;
            const chunk = Buffer.from(buffer.subarray(0, bytesRead));
            hash.update(chunk);
            await channel.sendData(chunk);
            position += bytesRead;
            bytesSent += bytesRead;
            inFlight += bytesRead;
            meter.record(bytesSent, Date.now());
            emit(false);
          }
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
        filesSkipped++;
        skipped.push({ path: file.relativePath, reason });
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
      filesSent++;
      bytesDone += file.size;
      inFlight = 0;
      currentFile = null;
      emit(true);
    }

    return {
      sessionId,
      topLevelName: plan.rootName,
      filesSent,
      filesSkipped,
      resumedFiles,
      bytesSent,
      durationMs: Date.now() - startedAt,
      skipped,
    };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    if (sessionOffered && error instanceof TransferCancelledError) {
      await channel
        .sendControl({ type: "cancel", sessionId, reason: "cancelled_by_user" })
        .catch(() => {});
    }
    throw error;
  } finally {
    channel.close();
    await readerPromise;
  }
}

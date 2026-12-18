import type { Socket } from "node:net";
import {
  type ControlMessage,
  encodeControlFrame,
  encodeDataFrame,
  FrameDecoder,
  parseControlMessage,
  serializeControlMessage,
} from "@etherlink/protocol";
import {
  ConnectionClosedError,
  EtherLinkError,
  IdleTimeoutError,
  ProtocolViolationError,
  TransferFailedError,
} from "./errors.js";

/** TLS record failures (bad MAC, tampering) must fail loudly, not retry. */
function classifySocketError(err: Error): Error {
  const code = (err as NodeJS.ErrnoException).code;
  if (typeof code === "string" && code.startsWith("ERR_SSL")) {
    return new TransferFailedError("tls_error", `TLS error: ${err.message}`);
  }
  return new ConnectionClosedError(`socket error: ${err.message}`);
}

export type ChannelEvent =
  { kind: "control"; message: ControlMessage } | { kind: "data"; chunk: Buffer };

export interface FrameChannelOptions {
  /** When set, send a heartbeat control message at this interval. */
  heartbeatIntervalMs?: number;
}

/**
 * A typed frame channel over one TCP socket.
 * - `sendControl` / `sendData` honour TCP backpressure (write() + drain).
 * - `nextEvent` returns frames in stream order; control frames are validated.
 * - Malformed frames or messages fail the channel: no uncaught errors.
 */
export class FrameChannel {
  private readonly socket: Socket;
  private readonly decoder = new FrameDecoder();
  private readonly queue: ChannelEvent[] = [];
  private waiter: {
    resolve: (event: ChannelEvent) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  } | null = null;
  private failure: Error | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private closeStarted = false;
  private readonly closedPromise: Promise<void>;
  private readonly resolveClosedFn: () => void;

  constructor(socket: Socket, options: FrameChannelOptions = {}) {
    this.socket = socket;
    let resolveClosedFn: (() => void) | undefined;
    this.closedPromise = new Promise<void>((resolve) => {
      resolveClosedFn = resolve;
    });
    this.resolveClosedFn = () => resolveClosedFn?.();

    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("error", (err: Error) => {
      this.fail(classifySocketError(err));
    });
    socket.on("close", () => {
      this.fail(new ConnectionClosedError("connection closed"));
    });

    if (options.heartbeatIntervalMs && options.heartbeatIntervalMs > 0) {
      this.heartbeatTimer = setInterval(() => {
        if (this.failure || this.socket.destroyed) return;
        this.sendControl({ type: "heartbeat", sentAt: Date.now() }).catch(() => {});
      }, options.heartbeatIntervalMs);
      this.heartbeatTimer.unref();
    }
  }

  get isClosed(): boolean {
    return this.failure !== null;
  }

  whenClosed(): Promise<void> {
    return this.closedPromise;
  }

  private onData(chunk: Buffer): void {
    let frames: ReturnType<FrameDecoder["push"]>;
    try {
      frames = this.decoder.push(chunk);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.fail(new ProtocolViolationError(`framing error: ${detail}`));
      return;
    }
    for (const frame of frames) {
      if (this.failure) return;
      if (frame.kind === "control") {
        const parsed = parseControlMessage(frame.payload);
        if (!parsed.ok) {
          this.fail(new ProtocolViolationError(`invalid control message: ${parsed.error}`));
          return;
        }
        this.pushEvent({ kind: "control", message: parsed.message });
      } else {
        this.pushEvent({ kind: "data", chunk: frame.payload });
      }
    }
  }

  private pushEvent(event: ChannelEvent): void {
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      clearTimeout(waiter.timer);
      waiter.resolve(event);
    } else {
      this.queue.push(event);
    }
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.resolveClosedFn();
    if (!this.socket.destroyed) this.socket.destroy();
  }

  /** Wait for the next frame in stream order. Rejects on timeout or failure. */
  nextEvent(timeoutMs: number): Promise<ChannelEvent> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    if (this.failure) return Promise.reject(this.failure);
    if (this.waiter)
      return Promise.reject(new EtherLinkError("internal", "concurrent nextEvent call"));
    return new Promise<ChannelEvent>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter?.timer === timer) this.waiter = null;
        reject(new IdleTimeoutError(`no data received for ${timeoutMs} ms`));
      }, timeoutMs);
      timer.unref();
      this.waiter = { resolve, reject, timer };
    });
  }

  sendControl(message: ControlMessage): Promise<void> {
    return this.write(encodeControlFrame(serializeControlMessage(message)));
  }

  sendData(chunk: Uint8Array): Promise<void> {
    return this.write(encodeDataFrame(chunk));
  }

  private write(frame: Buffer): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.socket.destroyed) {
      const error = new ConnectionClosedError("socket is destroyed");
      this.fail(error);
      return Promise.reject(error);
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        this.socket.off("error", onError);
        this.socket.off("close", onClose);
        this.socket.off("drain", onDrain);
      };
      const onError = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        const error = this.failure ?? classifySocketError(err);
        if (!this.failure) this.fail(error);
        reject(error);
      };
      const onClose = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(this.failure ?? new ConnectionClosedError("connection closed while writing"));
      };
      const onDrain = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const ok = this.socket.write(frame, (err) => {
        if (err) onError(err);
      });
      if (ok) {
        settled = true;
        cleanup();
        resolve();
      } else {
        this.socket.once("drain", onDrain);
        this.socket.once("error", onError);
        this.socket.once("close", onClose);
      }
    });
  }

  /** Graceful close: flush pending writes, then end. Stops heartbeats. */
  close(): void {
    if (this.closeStarted) return;
    this.closeStarted = true;
    if (this.failure) return;
    const error = new ConnectionClosedError("connection closed");
    this.failure = error;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.resolveClosedFn();
    this.socket.end();
    const timer = setTimeout(() => {
      if (!this.socket.destroyed) this.socket.destroy();
    }, 2_000);
    timer.unref();
  }
}

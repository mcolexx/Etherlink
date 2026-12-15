import type { ControlMessage } from "@etherlink/protocol";
import type { ChannelEvent, FrameChannel } from "./channel.js";
import {
  ProtocolViolationError,
  TransferCancelledError,
  TransferDeclinedError,
  TransferFailedError,
} from "./errors.js";

/** Read events until the expected control message arrives. Skips heartbeat/progress. */
export async function readExpectedControl<T extends ControlMessage["type"]>(
  channel: FrameChannel,
  type: T,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Extract<ControlMessage, { type: T }>> {
  for (;;) {
    const event = await nextEventWithAbort(channel, timeoutMs, signal);
    if (event.kind === "data") {
      throw new ProtocolViolationError(`unexpected data frame while waiting for ${type}`);
    }
    const message = event.message;
    if (message.type === "heartbeat" || message.type === "progress") continue;
    if (message.type === "error") throw new TransferFailedError(message.code, message.message);
    if (message.type === "cancel") {
      throw new TransferCancelledError(message.reason || "cancelled by sender");
    }
    if (message.type === "decline") throw new TransferDeclinedError(message.reason);
    if (message.type === type) return message as Extract<ControlMessage, { type: T }>;
    throw new ProtocolViolationError(`expected ${type}, got ${message.type}`);
  }
}

export function nextEventWithAbort(
  channel: FrameChannel,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ChannelEvent> {
  if (!signal) return channel.nextEvent(timeoutMs);
  if (signal.aborted) return Promise.reject(new TransferCancelledError("cancelled"));
  return new Promise<ChannelEvent>((resolve, reject) => {
    const onAbort = () => reject(new TransferCancelledError("cancelled"));
    signal.addEventListener("abort", onAbort, { once: true });
    channel.nextEvent(timeoutMs).then(
      (event) => {
        signal.removeEventListener("abort", onAbort);
        resolve(event);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new TransferCancelledError("cancelled");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function errorCode(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" ? code : "unknown";
}

import { z } from "zod";
import { MAX_MANIFEST_CHUNK_ENTRIES } from "./framing.js";

const sessionId = z.string().min(1).max(128);
const fileIndex = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const byteCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestampMs = z.number().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const manifestEntrySchema = z.object({
  index: fileIndex,
  /** Relative path, forward slashes, including the top-level folder name. */
  path: z.string().min(1).max(4096),
  size: byteCount,
  mtimeMs: timestampMs,
});
export type ManifestEntry = z.infer<typeof manifestEntrySchema>;

export const helloMessageSchema = z.object({
  type: z.literal("hello"),
  protocolVersion: z.number().int().positive().max(1_000_000),
  deviceId: z.string().min(1).max(128),
  deviceName: z.string().min(1).max(255),
  capabilities: z.array(z.string().min(1).max(64)).max(64),
  /**
   * True when this side does not yet trust the peer's certificate fingerprint.
   * Defaults to false on parse so a v2 HELLO can still reach the protocol
   * version check and fail with protocol_version.
   */
  pairingRequired: z.boolean().default(false),
});
export type HelloMessage = z.infer<typeof helloMessageSchema>;

export const pairResultMessageSchema = z.object({
  type: z.literal("pair_result"),
  ok: z.boolean(),
  reason: z.string().min(1).max(500).optional(),
});
export type PairResultMessage = z.infer<typeof pairResultMessageSchema>;

export const offerMessageSchema = z.object({
  type: z.literal("offer"),
  sessionId,
  fileCount: z.number().int().nonnegative().max(50_000_000),
  totalBytes: byteCount,
  topLevelName: z.string().min(1).max(255),
});
export type OfferMessage = z.infer<typeof offerMessageSchema>;

export const manifestChunkMessageSchema = z.object({
  type: z.literal("manifest_chunk"),
  sessionId,
  entries: z.array(manifestEntrySchema).max(MAX_MANIFEST_CHUNK_ENTRIES),
  done: z.boolean(),
});
export type ManifestChunkMessage = z.infer<typeof manifestChunkMessageSchema>;

export const acceptMessageSchema = z.object({
  type: z.literal("accept"),
  sessionId,
  freeBytes: byteCount,
});
export type AcceptMessage = z.infer<typeof acceptMessageSchema>;

export const declineMessageSchema = z.object({
  type: z.literal("decline"),
  sessionId,
  reason: z.string().min(1).max(500),
});
export type DeclineMessage = z.infer<typeof declineMessageSchema>;

export const resumeStateMessageSchema = z.object({
  type: z.literal("resume_state"),
  sessionId,
  completed: z.array(fileIndex).max(50_000_000),
});
export type ResumeStateMessage = z.infer<typeof resumeStateMessageSchema>;

export const fileStartMessageSchema = z.object({
  type: z.literal("file_start"),
  sessionId,
  index: fileIndex,
  path: z.string().min(1).max(4096),
  size: byteCount,
});
export type FileStartMessage = z.infer<typeof fileStartMessageSchema>;

export const fileEndMessageSchema = z.object({
  type: z.literal("file_end"),
  sessionId,
  index: fileIndex,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type FileEndMessage = z.infer<typeof fileEndMessageSchema>;

export const fileAckMessageSchema = z.object({
  type: z.literal("file_ack"),
  sessionId,
  index: fileIndex,
  /** Final relative name on the receiver (may differ after auto-rename). */
  name: z.string().min(1).max(4096),
  ok: z.boolean(),
  error: z.string().max(500).optional(),
});
export type FileAckMessage = z.infer<typeof fileAckMessageSchema>;

export const fileSkipMessageSchema = z.object({
  type: z.literal("file_skip"),
  sessionId,
  index: fileIndex,
  reason: z.string().min(1).max(500),
});
export type FileSkipMessage = z.infer<typeof fileSkipMessageSchema>;

export const progressMessageSchema = z.object({
  type: z.literal("progress"),
  sessionId,
  filesDone: fileIndex,
  totalFiles: fileIndex,
  bytesDone: byteCount,
  totalBytes: byteCount,
  speedBytesPerSec: z.number().nonnegative().max(1e15),
  etaSeconds: z.number().nonnegative().max(1e12).nullable(),
});
export type ProgressMessage = z.infer<typeof progressMessageSchema>;

export const heartbeatMessageSchema = z.object({
  type: z.literal("heartbeat"),
  sentAt: timestampMs,
});
export type HeartbeatMessage = z.infer<typeof heartbeatMessageSchema>;

export const cancelMessageSchema = z.object({
  type: z.literal("cancel"),
  sessionId,
  reason: z.string().max(500),
});
export type CancelMessage = z.infer<typeof cancelMessageSchema>;

export const errorMessageSchema = z.object({
  type: z.literal("error"),
  sessionId: sessionId.optional(),
  code: z.string().min(1).max(64),
  message: z.string().max(1000),
});
export type ErrorMessage = z.infer<typeof errorMessageSchema>;

export const controlMessageSchema = z.discriminatedUnion("type", [
  helloMessageSchema,
  pairResultMessageSchema,
  offerMessageSchema,
  manifestChunkMessageSchema,
  acceptMessageSchema,
  declineMessageSchema,
  resumeStateMessageSchema,
  fileStartMessageSchema,
  fileEndMessageSchema,
  fileAckMessageSchema,
  fileSkipMessageSchema,
  progressMessageSchema,
  heartbeatMessageSchema,
  cancelMessageSchema,
  errorMessageSchema,
]);
export type ControlMessage = z.infer<typeof controlMessageSchema>;

const KNOWN_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  "hello",
  "pair_result",
  "offer",
  "manifest_chunk",
  "accept",
  "decline",
  "resume_state",
  "file_start",
  "file_end",
  "file_ack",
  "file_skip",
  "progress",
  "heartbeat",
  "cancel",
  "error",
]);

export type ParseControlResult =
  { ok: true; message: ControlMessage } | { ok: false; error: string };

/** Parse and validate a control payload. Never throws for malformed input. */
export function parseControlMessage(payload: Uint8Array | string): ParseControlResult {
  let raw: unknown;
  try {
    const text = typeof payload === "string" ? payload : Buffer.from(payload).toString("utf8");
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "not_an_object" };
  }
  const result = controlMessageSchema.safeParse(raw);
  if (!result.success) {
    const type = (raw as { type?: unknown }).type;
    const known = typeof type === "string" && KNOWN_MESSAGE_TYPES.has(type);
    return { ok: false, error: known ? "invalid_fields" : "unknown_message_type" };
  }
  return { ok: true, message: result.data };
}

export function serializeControlMessage(message: ControlMessage): Buffer {
  return Buffer.from(JSON.stringify(message), "utf8");
}

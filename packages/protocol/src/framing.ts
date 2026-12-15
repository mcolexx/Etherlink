/**
 * Length-prefixed framing.
 *
 * Frame layout:
 *   byte 0       frame kind (1 = control JSON, 2 = raw data)
 *   bytes 1..4   payload length, uint32 big-endian
 *   bytes 5..    payload
 *
 * The decoder is incremental: arbitrary chunk boundaries are supported.
 * Any malformed input throws ProtocolError; the caller must close the
 * connection after a framing error.
 */

export const FRAME_KIND_CONTROL = 1;
export const FRAME_KIND_DATA = 2;

export type FrameKind = "control" | "data";

export const FRAME_HEADER_SIZE = 5;
/** Maximum size of one JSON control frame payload. */
export const MAX_CONTROL_PAYLOAD = 1024 * 1024;
/** Maximum size of one raw data frame payload. */
export const MAX_DATA_PAYLOAD = 256 * 1024;
/** Baseline streaming chunk size for file data. Tuned in Spike B. */
export const CHUNK_SIZE = 64 * 1024;
/** Maximum number of manifest entries in one manifest_chunk message. */
export const MAX_MANIFEST_CHUNK_ENTRIES = 1000;

export class ProtocolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
  }
}

export interface Frame {
  kind: FrameKind;
  payload: Buffer;
}

function limitForKind(kind: number): number {
  if (kind === FRAME_KIND_CONTROL) return MAX_CONTROL_PAYLOAD;
  if (kind === FRAME_KIND_DATA) return MAX_DATA_PAYLOAD;
  throw new ProtocolError("unknown_frame_kind", `unknown frame kind ${kind}`);
}

function encodeFrame(kind: number, payload: Buffer): Buffer {
  const limit = limitForKind(kind);
  if (payload.length > limit) {
    throw new ProtocolError(
      "frame_too_large",
      `payload of ${payload.length} bytes exceeds limit ${limit} for frame kind ${kind}`,
    );
  }
  const frame = Buffer.allocUnsafe(FRAME_HEADER_SIZE + payload.length);
  frame.writeUInt8(kind, 0);
  frame.writeUInt32BE(payload.length, 1);
  payload.copy(frame, FRAME_HEADER_SIZE);
  return frame;
}

/** Encode a control payload (UTF-8 JSON bytes). */
export function encodeControlFrame(payload: Uint8Array): Buffer {
  return encodeFrame(
    FRAME_KIND_CONTROL,
    Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength),
  );
}

/** Encode a raw data chunk. */
export function encodeDataFrame(payload: Uint8Array): Buffer {
  return encodeFrame(
    FRAME_KIND_DATA,
    Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength),
  );
}

export class FrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  /** Feed bytes and return every complete frame now available. */
  push(chunk: Uint8Array): Frame[] {
    if (chunk.byteLength > 0) {
      const incoming = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      this.buffer = this.buffer.length === 0 ? incoming : Buffer.concat([this.buffer, incoming]);
    }
    const frames: Frame[] = [];
    let offset = 0;
    while (this.buffer.length - offset >= FRAME_HEADER_SIZE) {
      const kindByte = this.buffer.readUInt8(offset);
      const limit = limitForKind(kindByte);
      const length = this.buffer.readUInt32BE(offset + 1);
      if (length > limit) {
        throw new ProtocolError(
          "frame_too_large",
          `declared payload of ${length} bytes exceeds limit ${limit} for frame kind ${kindByte}`,
        );
      }
      const end = offset + FRAME_HEADER_SIZE + length;
      if (end > this.buffer.length) break;
      const payload = Buffer.from(this.buffer.subarray(offset + FRAME_HEADER_SIZE, end));
      frames.push({ kind: kindByte === FRAME_KIND_CONTROL ? "control" : "data", payload });
      offset = end;
    }
    if (offset > 0) {
      this.buffer =
        offset === this.buffer.length ? Buffer.alloc(0) : Buffer.from(this.buffer.subarray(offset));
    }
    return frames;
  }

  /** Bytes buffered while waiting for the rest of an incomplete frame. */
  get pendingBytes(): number {
    return this.buffer.length;
  }
}

import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE,
  type ControlMessage,
  DISCOVERY_MAGIC,
  type DiscoveryAnnouncement,
  encodeControlFrame,
  encodeDataFrame,
  FrameDecoder,
  MAX_CONTROL_PAYLOAD,
  MAX_DATA_PAYLOAD,
  MAX_DISCOVERY_PAYLOAD,
  PROTOCOL_VERSION,
  ProtocolError,
  parseControlMessage,
  parseDiscoveryAnnouncement,
  serializeControlMessage,
  serializeDiscoveryAnnouncement,
} from "../src/index.js";

describe("frame encoding", () => {
  it("round-trips a control frame", () => {
    const decoder = new FrameDecoder();
    const frames = decoder.push(encodeControlFrame(Buffer.from('{"a":1}')));
    expect(frames).toHaveLength(1);
    expect(frames[0]!.kind).toBe("control");
    expect(frames[0]!.payload.toString("utf8")).toBe('{"a":1}');
  });

  it("round-trips a data frame", () => {
    const decoder = new FrameDecoder();
    const payload = Buffer.alloc(CHUNK_SIZE, 7);
    const frames = decoder.push(encodeDataFrame(payload));
    expect(frames).toHaveLength(1);
    expect(frames[0]!.kind).toBe("data");
    expect(frames[0]!.payload.equals(payload)).toBe(true);
  });

  it("decodes frames fed one byte at a time", () => {
    const decoder = new FrameDecoder();
    const bytes = Buffer.concat([
      encodeControlFrame(Buffer.from("hello")),
      encodeDataFrame(Buffer.from("world")),
    ]);
    const out = [];
    for (const byte of bytes) {
      out.push(...decoder.push(Buffer.from([byte])));
    }
    expect(out.map((f) => f.kind)).toEqual(["control", "data"]);
    expect(out[0]!.payload.toString()).toBe("hello");
    expect(out[1]!.payload.toString()).toBe("world");
    expect(decoder.pendingBytes).toBe(0);
  });

  it("decodes several frames from one chunk", () => {
    const decoder = new FrameDecoder();
    const chunk = Buffer.concat([
      encodeControlFrame(Buffer.from("a")),
      encodeControlFrame(Buffer.from("bb")),
      encodeDataFrame(Buffer.from("ccc")),
    ]);
    const frames = decoder.push(chunk);
    expect(frames.map((f) => f.payload.toString())).toEqual(["a", "bb", "ccc"]);
  });

  it("rejects an unknown frame kind", () => {
    const decoder = new FrameDecoder();
    const bad = Buffer.from([9, 0, 0, 0, 0]);
    expect(() => decoder.push(bad)).toThrow(ProtocolError);
  });

  it("rejects a declared length over the limit without waiting for the payload", () => {
    const decoder = new FrameDecoder();
    const header = Buffer.alloc(5);
    header.writeUInt8(1, 0);
    header.writeUInt32BE(MAX_CONTROL_PAYLOAD + 1, 1);
    expect(() => decoder.push(header)).toThrow(/exceeds limit/);
    const dataHeader = Buffer.alloc(5);
    dataHeader.writeUInt8(2, 0);
    dataHeader.writeUInt32BE(MAX_DATA_PAYLOAD + 1, 1);
    expect(() => decoder.push(dataHeader)).toThrow(/exceeds limit/);
  });

  it("refuses to encode an oversized frame", () => {
    expect(() => encodeDataFrame(Buffer.alloc(MAX_DATA_PAYLOAD + 1))).toThrow(ProtocolError);
  });
});

describe("fuzzed malformed frames", () => {
  it("never throws anything except ProtocolError, and never crashes", () => {
    // Deterministic pseudo-random generator so failures are reproducible.
    let seed = 0x12345678;
    const next = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed >>> 0;
    };
    for (let round = 0; round < 500; round++) {
      const size = next() % 128;
      const bytes = Buffer.alloc(size);
      for (let i = 0; i < size; i++) bytes[i] = next() % 256;
      const decoder = new FrameDecoder();
      let frames: unknown[] = [];
      try {
        // Feed in random-size slices to exercise partial headers and payloads.
        let offset = 0;
        while (offset < bytes.length) {
          const step = 1 + (next() % 16);
          frames = frames.concat(decoder.push(bytes.subarray(offset, offset + step)));
          offset += step;
        }
      } catch (err) {
        expect(err).toBeInstanceOf(ProtocolError);
      }
      for (const frame of frames as { payload: Buffer }[]) {
        // Any frame the decoder did produce must parse or fail cleanly as a message.
        const parsed = parseControlMessage(frame.payload);
        expect(typeof parsed.ok).toBe("boolean");
      }
    }
  });
});

describe("control messages", () => {
  const samples: ControlMessage[] = [
    {
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
      deviceId: "dev-1",
      deviceName: "PC",
      capabilities: [],
      pairingRequired: false,
    },
    { type: "pair_result", ok: true },
    { type: "pair_result", ok: false, reason: "declined_by_user" },
    {
      type: "offer",
      sessionId: "s1",
      fileCount: 2,
      totalBytes: 10,
      topLevelName: "Folder",
    },
    {
      type: "manifest_chunk",
      sessionId: "s1",
      entries: [
        { index: 0, path: "Folder/a.txt", size: 4, mtimeMs: 1000 },
        { index: 1, path: "Folder/b.txt", size: 6, mtimeMs: 2000 },
      ],
      done: true,
    },
    { type: "accept", sessionId: "s1", freeBytes: 100 },
    { type: "decline", sessionId: "s1", reason: "declined_by_user" },
    { type: "resume_state", sessionId: "s1", completed: [0] },
    { type: "file_start", sessionId: "s1", index: 1, path: "Folder/b.txt", size: 6 },
    { type: "file_end", sessionId: "s1", index: 1, sha256: "a".repeat(64) },
    { type: "file_ack", sessionId: "s1", index: 1, name: "Folder/b.txt", ok: true },
    { type: "file_skip", sessionId: "s1", index: 1, reason: "changed" },
    {
      type: "progress",
      sessionId: "s1",
      filesDone: 1,
      totalFiles: 2,
      bytesDone: 4,
      totalBytes: 10,
      speedBytesPerSec: 100,
      etaSeconds: null,
    },
    { type: "heartbeat", sentAt: 1234 },
    { type: "cancel", sessionId: "s1", reason: "cancelled_by_user" },
    { type: "error", code: "busy", message: "receiver is busy" },
  ];

  it("round-trips every message type", () => {
    for (const sample of samples) {
      const encoded = serializeControlMessage(sample);
      const parsed = parseControlMessage(encoded);
      expect(parsed.ok, `message ${sample.type}`).toBe(true);
      if (parsed.ok) expect(parsed.message).toEqual(sample);
    }
  });

  it("rejects invalid JSON without throwing", () => {
    expect(parseControlMessage("{not json")).toEqual({ ok: false, error: "invalid_json" });
    expect(parseControlMessage(Buffer.from([0xff, 0xfe]))).toEqual({
      ok: false,
      error: "invalid_json",
    });
  });

  it("rejects non-object payloads", () => {
    expect(parseControlMessage("[]").ok).toBe(false);
    expect(parseControlMessage("null").ok).toBe(false);
    expect(parseControlMessage('"hello"').ok).toBe(false);
  });

  it("rejects unknown message types safely", () => {
    expect(parseControlMessage('{"type":"future_message","x":1}')).toEqual({
      ok: false,
      error: "unknown_message_type",
    });
  });

  it("rejects known types with invalid fields", () => {
    expect(parseControlMessage('{"type":"hello","protocolVersion":-1}')).toEqual({
      ok: false,
      error: "invalid_fields",
    });
    // A v2 HELLO without pairingRequired still parses so the receiver can
    // reject it with protocol_version before pairing or file data.
    const legacyHello = parseControlMessage(
      JSON.stringify({
        type: "hello",
        protocolVersion: 2,
        deviceId: "dev-1",
        deviceName: "PC",
        capabilities: [],
      }),
    );
    expect(legacyHello).toEqual({
      ok: true,
      message: {
        type: "hello",
        protocolVersion: 2,
        deviceId: "dev-1",
        deviceName: "PC",
        capabilities: [],
        pairingRequired: false,
      },
    });
    expect(
      parseControlMessage(
        JSON.stringify({
          type: "hello",
          protocolVersion: PROTOCOL_VERSION,
          deviceId: "dev-1",
          deviceName: "PC",
          capabilities: [],
          pairingRequired: "yes",
        }),
      ),
    ).toEqual({ ok: false, error: "invalid_fields" });
    expect(parseControlMessage(JSON.stringify({ type: "pair_result", ok: "yes" }))).toEqual({
      ok: false,
      error: "invalid_fields",
    });
    expect(
      parseControlMessage(
        JSON.stringify({ type: "file_end", sessionId: "s1", index: 0, sha256: "not-a-hash" }),
      ),
    ).toEqual({ ok: false, error: "invalid_fields" });
    expect(
      parseControlMessage(JSON.stringify({ type: "accept", sessionId: "", freeBytes: 1 })).ok,
    ).toBe(false);
  });
});

describe("discovery announcements", () => {
  const sample: DiscoveryAnnouncement = {
    magic: DISCOVERY_MAGIC,
    protocolVersion: PROTOCOL_VERSION,
    deviceId: "dev-1",
    deviceName: "PC",
    transferPort: 47800,
  };

  it("round-trips an announcement", () => {
    const encoded = serializeDiscoveryAnnouncement(sample);
    expect(encoded.byteLength).toBeLessThanOrEqual(MAX_DISCOVERY_PAYLOAD);
    expect(parseDiscoveryAnnouncement(encoded)).toEqual({ ok: true, announcement: sample });
  });

  it("rejects malformed payloads without throwing", () => {
    expect(parseDiscoveryAnnouncement("{not json")).toEqual({
      ok: false,
      error: "invalid_json",
    });
    expect(parseDiscoveryAnnouncement(Buffer.from([0xff, 0xfe]))).toEqual({
      ok: false,
      error: "invalid_json",
    });
    expect(parseDiscoveryAnnouncement("[]").ok).toBe(false);
    expect(parseDiscoveryAnnouncement("null").ok).toBe(false);
  });

  it("rejects wrong magic and invalid fields", () => {
    expect(parseDiscoveryAnnouncement(JSON.stringify({ ...sample, magic: "other" }))).toEqual({
      ok: false,
      error: "invalid_fields",
    });
    expect(parseDiscoveryAnnouncement(JSON.stringify({ ...sample, transferPort: 0 })).ok).toBe(
      false,
    );
    expect(parseDiscoveryAnnouncement(JSON.stringify({ ...sample, deviceId: "" })).ok).toBe(false);
    expect(parseDiscoveryAnnouncement(JSON.stringify({ ...sample, protocolVersion: -1 })).ok).toBe(
      false,
    );
  });

  it("rejects payloads over the discovery size cap before parsing", () => {
    const oversized = `{${"a".repeat(MAX_DISCOVERY_PAYLOAD)}}`;
    expect(parseDiscoveryAnnouncement(oversized)).toEqual({
      ok: false,
      error: "payload_too_large",
    });
  });

  it("ignores unknown extra fields for forward compatibility", () => {
    const parsed = parseDiscoveryAnnouncement(JSON.stringify({ ...sample, futureField: true }));
    expect(parsed).toEqual({ ok: true, announcement: sample });
  });
});

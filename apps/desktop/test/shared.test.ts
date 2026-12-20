import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatDuration,
  formatEta,
  formatLinkSpeedText,
  formatPairingCode,
  formatSpeed,
  progressPercent,
  readableReason,
} from "../src/shared/format.js";
import {
  emptyPayloadSchema,
  IPC_CHANNELS,
  offerRespondSchema,
  pairingRespondSchema,
  parsePayload,
  pickSchema,
  scanPathSchema,
  selectPeerSchema,
  sendBeginSchema,
  settingsUpdateSchema,
  themeSetSchema,
  trustSetAutoAcceptSchema,
} from "../src/shared/ipc.js";
import { problemFromError } from "../src/shared/problem.js";
import { idlePhase, type PeerView } from "../src/shared/state.js";

describe("desktop IPC schemas", () => {
  it("accepts valid payloads and strips nothing extra", () => {
    expect(selectPeerSchema.parse({ deviceId: "abc" })).toEqual({ deviceId: "abc" });
    expect(pickSchema.parse({ kind: "folder" })).toEqual({ kind: "folder" });
    expect(scanPathSchema.parse({ path: "  C:/data  " })).toEqual({ path: "C:/data" });
    expect(sendBeginSchema.parse({ planId: "p-1" })).toEqual({ planId: "p-1" });
    expect(offerRespondSchema.parse({ sessionId: "s", decision: "always_accept" })).toEqual({
      sessionId: "s",
      decision: "always_accept",
    });
    expect(pairingRespondSchema.parse({ requestId: "pair-1", confirm: true })).toEqual({
      requestId: "pair-1",
      confirm: true,
    });
    expect(settingsUpdateSchema.parse({ renameInvalid: true })).toEqual({ renameInvalid: true });
    expect(settingsUpdateSchema.parse({ hideOnBlur: false })).toEqual({ hideOnBlur: false });
    expect(themeSetSchema.parse({ theme: "dark-glass" })).toEqual({ theme: "dark-glass" });
    expect(trustSetAutoAcceptSchema.parse({ deviceId: "d", autoAccept: false })).toEqual({
      deviceId: "d",
      autoAccept: false,
    });
    expect(emptyPayloadSchema.parse({})).toEqual({});
  });

  it("rejects malformed payloads, extra keys, and unsafe sizes", () => {
    expect(selectPeerSchema.safeParse({}).success).toBe(false);
    expect(selectPeerSchema.safeParse({ deviceId: "" }).success).toBe(false);
    expect(selectPeerSchema.safeParse({ deviceId: "x", extra: 1 }).success).toBe(false);
    expect(pickSchema.safeParse({ kind: "everything" }).success).toBe(false);
    expect(scanPathSchema.safeParse({ path: "   " }).success).toBe(false);
    expect(scanPathSchema.safeParse({ path: "a".repeat(4097) }).success).toBe(false);
    expect(scanPathSchema.safeParse({ path: 42 }).success).toBe(false);
    expect(offerRespondSchema.safeParse({ sessionId: "s", decision: "acceptAll" }).success).toBe(
      false,
    );
    expect(pairingRespondSchema.safeParse({ requestId: "r", confirm: "yes" }).success).toBe(false);
    expect(settingsUpdateSchema.safeParse({}).success).toBe(false);
    expect(settingsUpdateSchema.safeParse({ deviceName: "   " }).success).toBe(false);
    expect(settingsUpdateSchema.safeParse({ launchAtLogin: "true" }).success).toBe(false);
    expect(settingsUpdateSchema.safeParse({ unknown: 1 }).success).toBe(false);
    expect(settingsUpdateSchema.safeParse({ hideOnBlur: "yes" }).success).toBe(false);
    expect(themeSetSchema.safeParse({ theme: "blue" }).success).toBe(false);
    expect(themeSetSchema.safeParse({ theme: "light", extra: true }).success).toBe(false);
    expect(emptyPayloadSchema.safeParse({ extra: true }).success).toBe(false);
    expect(trustSetAutoAcceptSchema.safeParse({ deviceId: "d", autoAccept: 1 }).success).toBe(
      false,
    );
  });

  it("parsePayload reports the failing field path", () => {
    expect(() => parsePayload(selectPeerSchema, { deviceId: 5 })).toThrow(
      /Invalid request at deviceId/,
    );
    expect(parsePayload(selectPeerSchema, { deviceId: "peer" })).toEqual({ deviceId: "peer" });
  });

  it("uses unique IPC channel names", () => {
    const names = Object.values(IPC_CHANNELS);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("desktop formatting and problem copy", () => {
  it("formats bytes, speeds, times, and pairing codes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(80.2 * 1024 ** 3)).toBe("80.2 GB");
    expect(formatSpeed(0)).toBe("0 MB/s");
    expect(formatSpeed(12.5 * 1024 * 1024)).toBe("12.5 MB/s");
    expect(formatDuration(45_000)).toBe("45 s");
    expect(formatDuration(795_000)).toBe("13 min 15 s");
    expect(formatEta(null)).toBe("Estimating…");
    expect(formatEta(12)).toBe("12 s left");
    expect(progressPercent(50, 200)).toBe(25);
    expect(progressPercent(5, 0)).toBe(0);
    expect(progressPercent(500, 200)).toBe(100);
    expect(formatPairingCode("644048")).toBe("644 048");
    expect(formatPairingCode("12345")).toBe("12345");
    expect(formatLinkSpeedText(1_000_000_000)).toBe("1 Gbps");
    expect(formatLinkSpeedText(100_000_000)).toBe("100 Mbps");
    expect(formatLinkSpeedText(null)).toBe("unknown speed");
    expect(readableReason("symlink")).toBe("Symbolic link");
    expect(readableReason("invalid-name:trailing-dot")).toBe("Invalid Windows name (trailing-dot)");
    expect(readableReason("changed_since_scan")).toBe("Changed after scan");
  });

  it("maps engine error codes to clear problem cards", () => {
    expect(problemFromError({ code: "declined" }, { peerName: "ROGNOVA" })).toMatchObject({
      code: "declined",
      title: "Transfer declined",
    });
    expect(problemFromError({ code: "tls_error" }).title).toBe(
      "The transfer was not safe to continue",
    );
    expect(problemFromError({ code: "protocol_version" }).title).toBe("Version mismatch");
    expect(problemFromError({ code: "cancelled" }).title).toBe("Transfer cancelled");
    expect(problemFromError({ code: "no_adapter" }).fix).toContain("Ethernet cable");
    expect(problemFromError(new Error("boom")).code).toBe("unknown");
  });

  it("derives idle phase from discovered peers and selection", () => {
    const peer: PeerView = {
      deviceId: "peer-1",
      deviceName: "ROGNOVA",
      address: "fe80::1%4",
      interfaceIndex: 4,
      transferPort: 47800,
      linkSpeedBps: 1_000_000_000,
      linkSpeedLabel: "1 Gbps",
      isWired: true,
      trusted: true,
    };
    expect(idlePhase([], null)).toBe("searching");
    expect(idlePhase([peer], null)).toBe("found");
    expect(idlePhase([peer], "peer-1")).toBe("connected");
    expect(idlePhase([peer], "someone-else")).toBe("found");
  });
});

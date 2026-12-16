import { z } from "zod";
import { ProtocolError } from "./framing.js";

/**
 * UDP discovery announcement (Phase 3).
 *
 * Sent as unframed UTF-8 JSON to the IPv6 all-nodes multicast group ff02::1 on
 * UDP port 47801, once per usable interface. It is not part of the framed TCP
 * protocol, but it is still a wire format, so it lives here with the schemas.
 */

export const DISCOVERY_MAGIC = "etherlink-discovery";
/** Maximum accepted UDP announcement payload. Announcements are small JSON objects. */
export const MAX_DISCOVERY_PAYLOAD = 4096;

export const discoveryAnnouncementSchema = z.object({
  magic: z.literal(DISCOVERY_MAGIC),
  protocolVersion: z.number().int().positive().max(1_000_000),
  deviceId: z.string().min(1).max(128),
  deviceName: z.string().min(1).max(255),
  transferPort: z.number().int().min(1).max(65_535),
});
export type DiscoveryAnnouncement = z.infer<typeof discoveryAnnouncementSchema>;

export type ParseDiscoveryAnnouncementResult =
  { ok: true; announcement: DiscoveryAnnouncement } | { ok: false; error: string };

/** Parse and validate an announcement. Never throws for malformed input. */
export function parseDiscoveryAnnouncement(
  payload: Uint8Array | string,
): ParseDiscoveryAnnouncementResult {
  const buffer =
    typeof payload === "string"
      ? Buffer.from(payload, "utf8")
      : Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  if (buffer.byteLength > MAX_DISCOVERY_PAYLOAD) {
    return { ok: false, error: "payload_too_large" };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(buffer.toString("utf8"));
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "not_an_object" };
  }
  const result = discoveryAnnouncementSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: "invalid_fields" };
  return { ok: true, announcement: result.data };
}

export function serializeDiscoveryAnnouncement(announcement: DiscoveryAnnouncement): Buffer {
  const validated = discoveryAnnouncementSchema.parse(announcement);
  const buffer = Buffer.from(JSON.stringify(validated), "utf8");
  if (buffer.byteLength > MAX_DISCOVERY_PAYLOAD) {
    throw new ProtocolError(
      "payload_too_large",
      `discovery announcement of ${buffer.byteLength} bytes exceeds limit ${MAX_DISCOVERY_PAYLOAD}`,
    );
  }
  return buffer;
}

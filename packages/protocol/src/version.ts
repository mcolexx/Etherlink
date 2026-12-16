/**
 * Wire protocol version. Any change to the wire format in this package bumps
 * PROTOCOL_VERSION and adds a compatibility note below.
 */
export const PROTOCOL_VERSION = 2;

export const PROTOCOL_NAME = "etherlink";

/** Default TCP port for transfers. The installer firewall rule uses this port. */
export const DEFAULT_TRANSFER_PORT = 47800;

/** Default UDP port for discovery announcements (Phase 3). */
export const DEFAULT_DISCOVERY_PORT = 47801;

export const COMPATIBILITY_NOTES: readonly string[] = [
  "v1: initial protocol. Frames: control (JSON) and data (raw bytes). Messages: hello, offer, manifest_chunk, accept, decline, resume_state, file_start, file_end, file_ack, file_skip, progress, heartbeat, cancel, error.",
  "v2: adds the UDP discovery announcement wire format (unframed JSON on UDP 47801, multicast ff02::1). Transfer frames and control messages are unchanged from v1; HELLO now carries protocolVersion 2. No transition window: no builds were released before v1.0.",
];

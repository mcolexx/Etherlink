import type { DiscoveryAnnouncement } from "@etherlink/protocol";

/**
 * Engine boundaries. OS facts and time come in through these interfaces so the
 * engine stays free of Electron and Windows-specific code.
 */

export type { DiscoveryAnnouncement };

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export interface FileSystemFacts {
  /** Free bytes available for a new file at this path (an existing parent is fine). */
  freeBytes(directory: string): Promise<number>;
}

export interface AdapterFacts {
  name: string;
  /** OS interface index. Required for the IPv6 link-local zone suffix and multicast membership. */
  interfaceIndex: number | null;
  /** IPv6 link-local addresses (fe80::/10). */
  linkLocalAddresses: string[];
  isVirtual?: boolean;
  isWired?: boolean;
  linkSpeedBps?: number | null;
}

export interface PlatformFacts {
  listAdapters(): Promise<AdapterFacts[]>;
}

export interface PeerInfo {
  deviceId: string;
  deviceName: string;
  /** Link-local address with zone suffix, e.g. "fe80::1234%4". */
  address: string;
  interfaceIndex: number;
  transferPort: number;
  protocolVersion: number;
}

export interface DiscoveryService {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Peers seen recently, most recent data per device. */
  peers(): PeerInfo[];
  onPeer(handler: (peer: PeerInfo) => void): () => void;
}

/**
 * Keeps the system awake during a transfer. The Phase 6 desktop main process
 * wires Electron's powerSaveBlocker here; tests use a fake.
 */
export interface SleepInhibitor {
  /** Prevent sleep; call the returned function to allow sleep again. */
  inhibit(reason: string): () => void;
}

/** A byte-stream transport between two devices. TCP is the first implementation. */
export interface TransportConnection {
  send(chunk: Uint8Array): Promise<void>;
  close(): void;
}

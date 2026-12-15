/**
 * Engine boundaries. OS facts and time come in through these interfaces so the
 * engine stays free of Electron and Windows-specific code.
 */

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export interface FileSystemFacts {
  /** Free bytes available for a new file at this path (an existing parent is fine). */
  freeBytes(directory: string): Promise<number>;
}

export interface AdapterAddress {
  address: string;
}

export interface AdapterFacts {
  name: string;
  linkLocalAddresses: AdapterAddress[];
}

export interface PlatformFacts {
  listAdapters(): Promise<AdapterFacts[]>;
}

export interface DiscoveryAnnouncement {
  deviceId: string;
  deviceName: string;
  protocolVersion: number;
  transferPort: number;
}

export interface PeerInfo {
  deviceId: string;
  deviceName: string;
  address: string;
  interfaceIndex: number;
  transferPort: number;
  protocolVersion: number;
}

export interface DiscoveryService {
  start(): Promise<void>;
  stop(): Promise<void>;
  onPeer(handler: (peer: PeerInfo) => void): () => void;
}

/** A byte-stream transport between two devices. TCP is the first implementation. */
export interface TransportConnection {
  send(chunk: Uint8Array): Promise<void>;
  close(): void;
}

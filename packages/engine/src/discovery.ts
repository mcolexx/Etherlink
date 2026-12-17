import dgram from "node:dgram";
import type { DiscoveryAnnouncement } from "@etherlink/protocol";
import {
  DEFAULT_DISCOVERY_PORT,
  DISCOVERY_MAGIC,
  parseDiscoveryAnnouncement,
  serializeDiscoveryAnnouncement,
} from "@etherlink/protocol";
import type {
  AdapterFacts,
  Clock,
  DiscoveryService,
  PeerInfo,
  PlatformFacts,
} from "./interfaces.js";
import { systemClock } from "./interfaces.js";

/** IPv6 all-nodes link-local multicast group (ADR-002). */
export const DISCOVERY_GROUP = "ff02::1";
export const DEFAULT_ANNOUNCE_INTERVAL_MS = 1_000;
export const DEFAULT_PEER_TTL_MS = 5_000;

export type UsableAdapter = AdapterFacts & { interfaceIndex: number };

export interface UdpDiscoveryOptions {
  platform: PlatformFacts;
  deviceId: string;
  deviceName: string;
  protocolVersion: number;
  /** Port where this device accepts transfers (announced to peers). */
  transferPort: number;
  discoveryPort?: number;
  /** Send announcements. Set false for a device that only listens (a pure sender). */
  announce?: boolean;
  announceIntervalMs?: number;
  peerTtlMs?: number;
  clock?: Clock;
  onWarning?: (message: string) => void;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Strip the zone suffix from an IPv6 address ("fe80::1%4" -> "fe80::1"). */
export function stripZoneId(address: string): string {
  const zone = address.indexOf("%");
  return zone === -1 ? address : address.slice(0, zone);
}

/** Numeric zone suffix (interface index) of an IPv6 address, or null when absent/not numeric. */
export function parseZoneId(address: string): number | null {
  const zone = address.indexOf("%");
  if (zone === -1) return null;
  const text = address.slice(zone + 1);
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** True for IPv6 link-local addresses (fe80::/10), with or without a zone suffix. */
export function isLinkLocalIpv6(address: string): boolean {
  return /^fe[89ab][0-9a-f]:/i.test(stripZoneId(address));
}

/**
 * Format a link-local address for connect(): always includes the zone suffix.
 * Multicast socket arguments (addMembership, setMulticastInterface) use the
 * same form: on Windows libuv reads only the zone suffix as the interface
 * index. A bare link-local address has zone 0, so the OS picks the default
 * interface and a second join on the same group fails with EINVAL.
 */
export function formatPeerAddress(address: string, interfaceIndex: number): string {
  return `${stripZoneId(address)}%${interfaceIndex}`;
}

/** Interface argument for addMembership() and setMulticastInterface(). */
export function formatInterfaceSelector(address: string, interfaceIndex: number): string {
  return formatPeerAddress(address, interfaceIndex);
}

/**
 * Adapters discovery may use: real (not virtual), with an interface index and
 * at least one IPv6 link-local address. Wired adapters come first.
 */
export function selectDiscoveryAdapters(adapters: readonly AdapterFacts[]): UsableAdapter[] {
  const usable: UsableAdapter[] = [];
  for (const adapter of adapters) {
    if (adapter.isVirtual) continue;
    const index = adapter.interfaceIndex;
    if (typeof index !== "number" || !Number.isInteger(index) || index <= 0) continue;
    if (!adapter.linkLocalAddresses.some((address) => isLinkLocalIpv6(address))) continue;
    usable.push({ ...adapter, interfaceIndex: index });
  }
  return usable.sort((a, b) => Number(Boolean(b.isWired)) - Number(Boolean(a.isWired)));
}

function primaryLinkLocal(adapter: AdapterFacts): string | null {
  for (const address of adapter.linkLocalAddresses) {
    if (isLinkLocalIpv6(address)) return stripZoneId(address);
  }
  return null;
}

/** Build a peer record from a validated announcement. Returns null for self or unusable input. */
export function peerFromAnnouncement(input: {
  announcement: DiscoveryAnnouncement;
  senderAddress: string;
  adapters: readonly UsableAdapter[];
  selfDeviceId: string;
}): PeerInfo | null {
  const { announcement, senderAddress, adapters, selfDeviceId } = input;
  if (announcement.deviceId === selfDeviceId) return null;
  const bare = stripZoneId(senderAddress);
  if (!isLinkLocalIpv6(bare)) return null;

  const zone = parseZoneId(senderAddress);
  let adapter = zone !== null ? adapters.find((item) => item.interfaceIndex === zone) : undefined;
  if (!adapter && adapters.length === 1) adapter = adapters[0];
  if (!adapter) return null;

  return {
    deviceId: announcement.deviceId,
    deviceName: announcement.deviceName,
    address: formatPeerAddress(bare, adapter.interfaceIndex),
    interfaceIndex: adapter.interfaceIndex,
    transferPort: announcement.transferPort,
    protocolVersion: announcement.protocolVersion,
  };
}

/**
 * UDP multicast discovery over IPv6 link-local (ADR-002).
 * One socket joins ff02::1 on each usable adapter to receive announcements;
 * one socket per adapter sends announcements (with the outgoing interface set).
 * Malformed or unexpected datagrams are ignored and never crash the process.
 */
export class UdpDiscoveryService implements DiscoveryService {
  private readonly options: UdpDiscoveryOptions;
  private readonly clock: Clock;
  private readonly handlers = new Set<(peer: PeerInfo) => void>();
  private readonly peerEntries = new Map<string, { peer: PeerInfo; lastSeenAt: number }>();
  private adapters: UsableAdapter[] = [];
  private receiver: dgram.Socket | null = null;
  private senderSockets: dgram.Socket[] = [];
  private announceTimer: NodeJS.Timeout | null = null;
  private announcementPayload: Buffer | null = null;
  private discoveryPort = DEFAULT_DISCOVERY_PORT;
  private sendErrorReported = false;
  private started = false;

  constructor(options: UdpDiscoveryOptions) {
    this.options = options;
    this.clock = options.clock ?? systemClock;
  }

  async start(): Promise<void> {
    if (this.started) return;
    const port = this.options.discoveryPort ?? DEFAULT_DISCOVERY_PORT;
    let payload: Buffer | null = null;
    if (this.options.announce !== false) {
      payload = serializeDiscoveryAnnouncement({
        magic: DISCOVERY_MAGIC,
        protocolVersion: this.options.protocolVersion,
        deviceId: this.options.deviceId,
        deviceName: this.options.deviceName,
        transferPort: this.options.transferPort,
      });
    }

    let adapters: UsableAdapter[];
    try {
      adapters = selectDiscoveryAdapters(await this.options.platform.listAdapters());
    } catch (err) {
      this.warn(`could not list adapters: ${errorText(err)}`);
      adapters = [];
    }

    this.started = true;
    this.discoveryPort = port;
    this.announcementPayload = payload;
    this.adapters = adapters;
    this.sendErrorReported = false;
    if (adapters.length === 0) {
      this.warn("no wired Ethernet adapter with an IPv6 link-local address was found");
      return;
    }

    await this.openReceiver(port);
    if (payload) {
      for (const adapter of adapters) {
        const address = primaryLinkLocal(adapter);
        if (!address) continue;
        const socket = await this.openSender(adapter, address);
        if (socket) this.senderSockets.push(socket);
      }
      this.sendAnnouncement();
      const interval = Math.max(
        100,
        this.options.announceIntervalMs ?? DEFAULT_ANNOUNCE_INTERVAL_MS,
      );
      this.announceTimer = setInterval(() => this.sendAnnouncement(), interval);
      this.announceTimer.unref();
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    if (this.announceTimer) {
      clearInterval(this.announceTimer);
      this.announceTimer = null;
    }
    const sockets = [...this.senderSockets, ...(this.receiver ? [this.receiver] : [])];
    this.senderSockets = [];
    this.receiver = null;
    this.adapters = [];
    this.announcementPayload = null;
    this.peerEntries.clear();
    await Promise.all(sockets.map((socket) => this.closeSocket(socket)));
  }

  peers(): PeerInfo[] {
    const now = this.clock.now();
    const ttl = this.options.peerTtlMs ?? DEFAULT_PEER_TTL_MS;
    const result: PeerInfo[] = [];
    for (const [deviceId, entry] of this.peerEntries) {
      if (now - entry.lastSeenAt > ttl) {
        this.peerEntries.delete(deviceId);
        continue;
      }
      result.push(entry.peer);
    }
    return result;
  }

  onPeer(handler: (peer: PeerInfo) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  private warn(message: string): void {
    this.options.onWarning?.(message);
  }

  /** Lower rank is preferred: adapter order from selectDiscoveryAdapters (wired first). */
  private adapterRank(interfaceIndex: number): number {
    const rank = this.adapters.findIndex((adapter) => adapter.interfaceIndex === interfaceIndex);
    return rank === -1 ? Number.MAX_SAFE_INTEGER : rank;
  }

  private openReceiver(port: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const socket = dgram.createSocket({ type: "udp6", reuseAddr: true });
      this.receiver = socket;
      socket.on("error", (err) => {
        this.warn(`discovery receive socket error: ${err.message}`);
        if (this.receiver === socket) this.receiver = null;
        void this.closeSocket(socket);
        finish();
      });
      socket.on("message", (message, rinfo) => this.handleMessage(message, rinfo));
      socket.bind(port, "::", () => {
        let joined = 0;
        for (const adapter of this.adapters) {
          const address = primaryLinkLocal(adapter);
          if (!address) continue;
          const selector = formatInterfaceSelector(address, adapter.interfaceIndex);
          try {
            socket.addMembership(DISCOVERY_GROUP, selector);
            joined++;
          } catch (err) {
            this.warn(`could not join ${DISCOVERY_GROUP} on ${adapter.name}: ${errorText(err)}`);
          }
        }
        if (joined === 0) {
          this.warn("discovery could not join the multicast group on any adapter");
        }
        finish();
      });
    });
  }

  private openSender(adapter: UsableAdapter, address: string): Promise<dgram.Socket | null> {
    return new Promise<dgram.Socket | null>((resolve) => {
      const socket = dgram.createSocket({ type: "udp6" });
      let ready = false;
      let settled = false;
      const finish = (value: dgram.Socket | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      socket.on("error", (err) => {
        this.warn(`discovery send socket on ${adapter.name}: ${err.message}`);
        if (ready) {
          this.senderSockets = this.senderSockets.filter((item) => item !== socket);
          void this.closeSocket(socket);
        } else {
          void this.closeSocket(socket);
          finish(null);
        }
      });
      socket.bind(0, "::", () => {
        try {
          socket.setMulticastInterface(formatInterfaceSelector(address, adapter.interfaceIndex));
          socket.setMulticastTTL(1);
        } catch (err) {
          this.warn(`could not set multicast interface for ${adapter.name}: ${errorText(err)}`);
          void this.closeSocket(socket);
          finish(null);
          return;
        }
        ready = true;
        finish(socket);
      });
    });
  }

  private closeSocket(socket: dgram.Socket): Promise<void> {
    return new Promise<void>((resolve) => {
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  private sendAnnouncement(): void {
    const payload = this.announcementPayload;
    if (!payload) return;
    for (const socket of this.senderSockets) {
      try {
        socket.send(payload, this.discoveryPort, DISCOVERY_GROUP, (err) => {
          if (err) {
            if (!this.sendErrorReported) {
              this.sendErrorReported = true;
              this.warn(`discovery announce failed: ${err.message}`);
            }
          } else {
            this.sendErrorReported = false;
          }
        });
      } catch (err) {
        if (!this.sendErrorReported) {
          this.sendErrorReported = true;
          this.warn(`discovery announce failed: ${errorText(err)}`);
        }
      }
    }
  }

  private handleMessage(message: Buffer, rinfo: dgram.RemoteInfo): void {
    const parsed = parseDiscoveryAnnouncement(message);
    if (!parsed.ok) return;
    const peer = peerFromAnnouncement({
      announcement: parsed.announcement,
      senderAddress: rinfo.address,
      adapters: this.adapters,
      selfDeviceId: this.options.deviceId,
    });
    if (!peer) return;

    const now = this.clock.now();
    const ttl = this.options.peerTtlMs ?? DEFAULT_PEER_TTL_MS;
    const existing = this.peerEntries.get(peer.deviceId);
    const existingLive = existing !== undefined && now - existing.lastSeenAt <= ttl;
    if (
      existingLive &&
      this.adapterRank(peer.interfaceIndex) > this.adapterRank(existing.peer.interfaceIndex)
    ) {
      // Keep the live path on the preferred adapter (wired before wireless).
      // Do not refresh its timestamp: if it stops announcing, it expires and
      // the other path can take over.
      return;
    }
    this.peerEntries.set(peer.deviceId, { peer, lastSeenAt: now });
    const changed =
      !existingLive ||
      existing === undefined ||
      existing.peer.address !== peer.address ||
      existing.peer.interfaceIndex !== peer.interfaceIndex ||
      existing.peer.transferPort !== peer.transferPort ||
      existing.peer.deviceName !== peer.deviceName ||
      existing.peer.protocolVersion !== peer.protocolVersion;
    if (!changed) return;
    for (const handler of [...this.handlers]) {
      try {
        handler(peer);
      } catch {
        // a listener must not break discovery
      }
    }
  }
}

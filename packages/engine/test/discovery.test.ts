import { EventEmitter } from "node:events";
import { DISCOVERY_MAGIC, type DiscoveryAnnouncement } from "@etherlink/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AdapterFacts,
  formatInterfaceSelector,
  formatPeerAddress,
  isLinkLocalIpv6,
  parseZoneId,
  peerFromAnnouncement,
  selectDiscoveryAdapters,
  stripZoneId,
  UdpDiscoveryService,
  type UsableAdapter,
} from "../src/index.js";

const sockets = vi.hoisted(() => ({
  created: [] as Array<{
    memberships: Array<[string, string | undefined]>;
    multicastInterfaces: string[];
    sends: Array<{ port: number; group: string }>;
  }>,
}));

vi.mock("node:dgram", () => ({
  default: {
    createSocket: () => {
      const record = {
        memberships: [] as Array<[string, string | undefined]>,
        multicastInterfaces: [] as string[],
        sends: [] as Array<{ port: number; group: string }>,
      };
      sockets.created.push(record);
      const socket = new EventEmitter() as EventEmitter & Record<string, unknown>;
      socket.on = EventEmitter.prototype.on.bind(socket);
      socket.bind = (port: number, _host: string, callback?: () => void) => {
        void port;
        callback?.();
      };
      socket.addMembership = (group: string, iface?: string) => {
        record.memberships.push([group, iface]);
      };
      socket.setMulticastInterface = (iface: string) => {
        record.multicastInterfaces.push(iface);
      };
      socket.setMulticastTTL = () => true;
      socket.send = (
        _payload: Buffer,
        port: number,
        group: string,
        callback?: (err: null) => void,
      ) => {
        record.sends.push({ port, group });
        callback?.(null);
      };
      socket.close = (callback?: () => void) => callback?.();
      return socket;
    },
  },
}));

describe("link-local address helpers", () => {
  it("recognizes fe80::/10 addresses with or without a zone suffix", () => {
    expect(isLinkLocalIpv6("fe80::1")).toBe(true);
    expect(isLinkLocalIpv6("fe80::3b00:1e0b:1fe9:c47b%4")).toBe(true);
    expect(isLinkLocalIpv6("FEBF::1")).toBe(true);
    expect(isLinkLocalIpv6("::1")).toBe(false);
    expect(isLinkLocalIpv6("ff02::1")).toBe(false);
    expect(isLinkLocalIpv6("fec0::1")).toBe(false);
    expect(isLinkLocalIpv6("192.168.1.5")).toBe(false);
  });

  it("strips and parses zone suffixes", () => {
    expect(stripZoneId("fe80::1%4")).toBe("fe80::1");
    expect(stripZoneId("fe80::1")).toBe("fe80::1");
    expect(parseZoneId("fe80::1%4")).toBe(4);
    expect(parseZoneId("fe80::1")).toBeNull();
    expect(parseZoneId("fe80::1%eth0")).toBeNull();
    expect(parseZoneId("fe80::1%0")).toBeNull();
  });

  it("formats peer addresses with the local interface index", () => {
    expect(formatPeerAddress("fe80::1%4", 7)).toBe("fe80::1%7");
    expect(formatPeerAddress("fe80::1", 4)).toBe("fe80::1%4");
  });

  it("formats multicast socket interface arguments with the zone suffix", () => {
    expect(formatInterfaceSelector("fe80::1", 4)).toBe("fe80::1%4");
    expect(formatInterfaceSelector("fe80::1%10", 17)).toBe("fe80::1%17");
  });
});

describe("selectDiscoveryAdapters", () => {
  const adapters: AdapterFacts[] = [
    {
      name: "Wi-Fi",
      interfaceIndex: 17,
      linkLocalAddresses: ["fe80::a"],
      isVirtual: false,
      isWired: false,
      linkSpeedBps: 270_000_000,
    },
    {
      name: "vEthernet (Default Switch)",
      interfaceIndex: 35,
      linkLocalAddresses: ["fe80::b"],
      isVirtual: true,
      isWired: true,
      linkSpeedBps: 10_000_000_000,
    },
    {
      name: "Ethernet",
      interfaceIndex: 4,
      linkLocalAddresses: ["192.168.1.5", "fe80::c"],
      isVirtual: false,
      isWired: true,
      linkSpeedBps: 100_000_000,
    },
    { name: "No index", interfaceIndex: null, linkLocalAddresses: ["fe80::d"] },
    { name: "No link-local", interfaceIndex: 9, linkLocalAddresses: ["192.168.1.9"] },
  ];

  it("keeps real adapters with an index and link-local address, wired first", () => {
    const selected = selectDiscoveryAdapters(adapters);
    expect(selected.map((a) => a.name)).toEqual(["Ethernet", "Wi-Fi"]);
    expect(selected[0]!.interfaceIndex).toBe(4);
  });
});

describe("peerFromAnnouncement", () => {
  const announcement: DiscoveryAnnouncement = {
    magic: DISCOVERY_MAGIC,
    protocolVersion: 2,
    deviceId: "peer-1",
    deviceName: "LAPTOP-B",
    transferPort: 47800,
  };
  const ethernet: UsableAdapter = {
    name: "Ethernet",
    interfaceIndex: 4,
    linkLocalAddresses: ["fe80::1"],
    isVirtual: false,
    isWired: true,
  };
  const wifi: UsableAdapter = {
    name: "Wi-Fi",
    interfaceIndex: 17,
    linkLocalAddresses: ["fe80::2"],
    isVirtual: false,
    isWired: false,
  };

  it("builds a peer with the local interface zone suffix", () => {
    expect(
      peerFromAnnouncement({
        announcement,
        senderAddress: "fe80::9807:2dff:fe8c:19af%4",
        adapters: [ethernet, wifi],
        selfDeviceId: "me",
      }),
    ).toEqual({
      deviceId: "peer-1",
      deviceName: "LAPTOP-B",
      address: "fe80::9807:2dff:fe8c:19af%4",
      interfaceIndex: 4,
      transferPort: 47800,
      protocolVersion: 2,
    });
  });

  it("ignores announcements from this device", () => {
    expect(
      peerFromAnnouncement({
        announcement,
        senderAddress: "fe80::1%4",
        adapters: [ethernet],
        selfDeviceId: "peer-1",
      }),
    ).toBeNull();
  });

  it("ignores non-link-local sender addresses", () => {
    expect(
      peerFromAnnouncement({
        announcement,
        senderAddress: "192.168.1.50%4",
        adapters: [ethernet],
        selfDeviceId: "me",
      }),
    ).toBeNull();
  });

  it("uses the only adapter when the OS omits the zone suffix", () => {
    const peer = peerFromAnnouncement({
      announcement,
      senderAddress: "fe80::9807:2dff:fe8c:19af",
      adapters: [ethernet],
      selfDeviceId: "me",
    });
    expect(peer?.address).toBe("fe80::9807:2dff:fe8c:19af%4");
  });

  it("skips ambiguous announcements when the zone suffix is missing", () => {
    expect(
      peerFromAnnouncement({
        announcement,
        senderAddress: "fe80::9807:2dff:fe8c:19af",
        adapters: [ethernet, wifi],
        selfDeviceId: "me",
      }),
    ).toBeNull();
  });

  it("skips announcements whose zone matches no usable adapter", () => {
    expect(
      peerFromAnnouncement({
        announcement,
        senderAddress: "fe80::9807:2dff:fe8c:19af%35",
        adapters: [ethernet, wifi],
        selfDeviceId: "me",
      }),
    ).toBeNull();
  });
});

describe("UdpDiscoveryService multicast interface scope", () => {
  beforeEach(() => {
    sockets.created.length = 0;
  });

  it("passes each adapter's interface index to membership and multicast send", async () => {
    const warnings: string[] = [];
    const service = new UdpDiscoveryService({
      platform: {
        listAdapters: async () => [
          {
            name: "Ethernet",
            interfaceIndex: 10,
            linkLocalAddresses: ["fe80::f694:97cd:1b1d:e09c"],
            isVirtual: false,
            isWired: true,
          },
          {
            name: "Wi-Fi",
            interfaceIndex: 17,
            linkLocalAddresses: ["fe80::4778:8ddd:a8d0:4ca3"],
            isVirtual: false,
            isWired: false,
          },
        ],
      },
      deviceId: "me",
      deviceName: "RECEIVER",
      protocolVersion: 2,
      transferPort: 47800,
      onWarning: (message) => warnings.push(message),
    });
    await service.start();

    const [receiverSocket, ...senderSockets] = sockets.created;
    expect(receiverSocket?.memberships).toEqual([
      ["ff02::1", "fe80::f694:97cd:1b1d:e09c%10"],
      ["ff02::1", "fe80::4778:8ddd:a8d0:4ca3%17"],
    ]);
    expect(senderSockets.map((socket) => socket.multicastInterfaces)).toEqual([
      ["fe80::f694:97cd:1b1d:e09c%10"],
      ["fe80::4778:8ddd:a8d0:4ca3%17"],
    ]);
    expect(senderSockets.every((socket) => socket.sends.length > 0)).toBe(true);
    expect(senderSockets[0]?.sends[0]).toEqual({ port: 47801, group: "ff02::1" });
    expect(warnings).toEqual([]);
    await service.stop();
  });
});

describe("UdpDiscoveryService without usable adapters", () => {
  it("warns, reports no peers, and stops cleanly", async () => {
    const warnings: string[] = [];
    const service = new UdpDiscoveryService({
      platform: { listAdapters: async () => [] },
      deviceId: "me",
      deviceName: "TEST-PC",
      protocolVersion: 2,
      transferPort: 47800,
      onWarning: (message) => warnings.push(message),
    });
    await service.start();
    expect(warnings.join(" ")).toMatch(/no wired Ethernet adapter/i);
    expect(service.peers()).toEqual([]);
    await service.stop();
  });
});

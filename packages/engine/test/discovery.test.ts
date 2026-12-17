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
    socket: EventEmitter;
  }>,
}));

vi.mock("node:dgram", () => ({
  default: {
    createSocket: () => {
      const socket = new EventEmitter() as EventEmitter & Record<string, unknown>;
      const record = {
        memberships: [] as Array<[string, string | undefined]>,
        multicastInterfaces: [] as string[],
        sends: [] as Array<{ port: number; group: string }>,
        socket,
      };
      sockets.created.push(record);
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

function emitAnnouncement(
  socket: EventEmitter,
  senderAddress: string,
  fields: { deviceId?: string; deviceName?: string; transferPort?: number } = {},
): void {
  const payload = Buffer.from(
    JSON.stringify({
      magic: DISCOVERY_MAGIC,
      protocolVersion: 2,
      deviceId: fields.deviceId ?? "peer-1",
      deviceName: fields.deviceName ?? "ROGNOVA",
      transferPort: fields.transferPort ?? 47800,
    }),
    "utf8",
  );
  socket.emit("message", payload, {
    address: senderAddress,
    family: "IPv6",
    port: 47801,
    size: payload.byteLength,
  });
}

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

  it("joins and announces on each adapter of the observed receiver (Ethernet 10, Ethernet 3 17, Wi-Fi 8)", async () => {
    const warnings: string[] = [];
    const service = new UdpDiscoveryService({
      platform: {
        listAdapters: async () => [
          {
            name: "Wi-Fi",
            interfaceIndex: 8,
            linkLocalAddresses: ["fe80::8:1:2:3"],
            isVirtual: false,
            isWired: false,
          },
          {
            name: "Ethernet 3",
            interfaceIndex: 17,
            linkLocalAddresses: ["fe80::4778:8ddd:a8d0:4ca3"],
            isVirtual: false,
            isWired: true,
          },
          {
            name: "Ethernet",
            interfaceIndex: 10,
            linkLocalAddresses: ["fe80::f694:97cd:1b1d:e09c"],
            isVirtual: false,
            isWired: true,
          },
        ],
      },
      deviceId: "me",
      deviceName: "ROGNOVA",
      protocolVersion: 2,
      transferPort: 47800,
      onWarning: (message) => warnings.push(message),
    });
    await service.start();

    const [receiverSocket, ...senderSockets] = sockets.created;
    expect(receiverSocket?.memberships).toHaveLength(3);
    expect(receiverSocket?.memberships).toEqual(
      expect.arrayContaining([
        ["ff02::1", "fe80::f694:97cd:1b1d:e09c%10"],
        ["ff02::1", "fe80::4778:8ddd:a8d0:4ca3%17"],
        ["ff02::1", "fe80::8:1:2:3%8"],
      ]),
    );
    const sendInterfaces = senderSockets.flatMap((socket) => socket.multicastInterfaces);
    expect(sendInterfaces).toHaveLength(3);
    expect(sendInterfaces).toEqual(
      expect.arrayContaining([
        "fe80::f694:97cd:1b1d:e09c%10",
        "fe80::4778:8ddd:a8d0:4ca3%17",
        "fe80::8:1:2:3%8",
      ]),
    );
    expect(senderSockets.every((socket) => socket.sends.length > 0)).toBe(true);
    expect(senderSockets[0]?.sends[0]).toEqual({ port: 47801, group: "ff02::1" });
    expect(warnings).toEqual([]);
    await service.stop();
  });
});

describe("UdpDiscoveryService peer scope and path selection", () => {
  const rognovaAdapters: AdapterFacts[] = [
    {
      name: "Wi-Fi",
      interfaceIndex: 8,
      linkLocalAddresses: ["fe80::8:1:2:3"],
      isVirtual: false,
      isWired: false,
    },
    {
      name: "Ethernet 3",
      interfaceIndex: 17,
      linkLocalAddresses: ["fe80::4778:8ddd:a8d0:4ca3"],
      isVirtual: false,
      isWired: true,
    },
    {
      name: "Ethernet",
      interfaceIndex: 10,
      linkLocalAddresses: ["fe80::f694:97cd:1b1d:e09c"],
      isVirtual: false,
      isWired: true,
    },
  ];
  const adollaAdapters: AdapterFacts[] = [
    {
      name: "Wi-Fi",
      interfaceIndex: 17,
      linkLocalAddresses: ["fe80::63be:5018:6536:dcf6"],
      isVirtual: false,
      isWired: false,
    },
    {
      name: "Ethernet",
      interfaceIndex: 4,
      linkLocalAddresses: ["fe80::3b00:1e0b:1fe9:c47b"],
      isVirtual: false,
      isWired: true,
    },
  ];

  function listener(adapters: AdapterFacts[], deviceId: string, deviceName: string) {
    const warnings: string[] = [];
    const service = new UdpDiscoveryService({
      platform: { listAdapters: async () => adapters },
      deviceId,
      deviceName,
      protocolVersion: 2,
      transferPort: 47800,
      announce: false,
      onWarning: (message) => warnings.push(message),
    });
    return { service, warnings };
  }

  beforeEach(() => {
    sockets.created.length = 0;
  });

  it("maps a received scope to the receiver's local Ethernet 10, not the sender's index 4", async () => {
    const { service, warnings } = listener(rognovaAdapters, "rognova", "ROGNOVA");
    const seen: string[] = [];
    service.onPeer((peer) => seen.push(peer.address));
    await service.start();
    const receiverSocket = sockets.created[0]!.socket;

    emitAnnouncement(receiverSocket, "fe80::3b00:1e0b:1fe9:c47b%10", {
      deviceId: "adolla",
      deviceName: "ADOLLA",
      transferPort: 47900,
    });

    expect(service.peers()).toEqual([
      {
        deviceId: "adolla",
        deviceName: "ADOLLA",
        address: "fe80::3b00:1e0b:1fe9:c47b%10",
        interfaceIndex: 10,
        transferPort: 47900,
        protocolVersion: 2,
      },
    ]);
    expect(seen).toEqual(["fe80::3b00:1e0b:1fe9:c47b%10"]);
    expect(warnings).toEqual([]);
    await service.stop();
  });

  it("maps a Wi-Fi announcement from the observed ROGNOVA sender to local Wi-Fi 17", async () => {
    const { service } = listener(adollaAdapters, "adolla", "ADOLLA");
    await service.start();
    const receiverSocket = sockets.created[0]!.socket;

    emitAnnouncement(receiverSocket, "fe80::f694:97cd:1b1d:e09c%17", {
      deviceId: "rognova",
      deviceName: "ROGNOVA",
    });

    expect(service.peers()[0]?.address).toBe("fe80::f694:97cd:1b1d:e09c%17");
    expect(service.peers()[0]?.interfaceIndex).toBe(17);
    await service.stop();
  });

  it("keeps the wired path when the same peer also announces over Wi-Fi", async () => {
    const { service } = listener(adollaAdapters, "adolla", "ADOLLA");
    const seen: string[] = [];
    service.onPeer((peer) => seen.push(peer.address));
    await service.start();
    const receiverSocket = sockets.created[0]!.socket;

    emitAnnouncement(receiverSocket, "fe80::f694:97cd:1b1d:e09c%4", {
      deviceId: "rognova",
      deviceName: "ROGNOVA",
    });
    emitAnnouncement(receiverSocket, "fe80::cafe:1:2:3%17", {
      deviceId: "rognova",
      deviceName: "ROGNOVA",
    });

    expect(service.peers()).toEqual([
      {
        deviceId: "rognova",
        deviceName: "ROGNOVA",
        address: "fe80::f694:97cd:1b1d:e09c%4",
        interfaceIndex: 4,
        transferPort: 47800,
        protocolVersion: 2,
      },
    ]);
    expect(seen).toEqual(["fe80::f694:97cd:1b1d:e09c%4"]);
    await service.stop();
  });

  it("replaces a wireless path when the wired announcement arrives later", async () => {
    const { service } = listener(adollaAdapters, "adolla", "ADOLLA");
    await service.start();
    const receiverSocket = sockets.created[0]!.socket;

    emitAnnouncement(receiverSocket, "fe80::cafe:1:2:3%17", {
      deviceId: "rognova",
      deviceName: "ROGNOVA",
    });
    emitAnnouncement(receiverSocket, "fe80::f694:97cd:1b1d:e09c%4", {
      deviceId: "rognova",
      deviceName: "ROGNOVA",
    });

    expect(service.peers()[0]?.address).toBe("fe80::f694:97cd:1b1d:e09c%4");
    expect(service.peers()[0]?.interfaceIndex).toBe(4);
    await service.stop();
  });

  it("ignores announcements with a missing or unknown scope when more than one adapter is usable", async () => {
    const { service } = listener(rognovaAdapters, "rognova", "ROGNOVA");
    const seen: string[] = [];
    service.onPeer((peer) => seen.push(peer.address));
    await service.start();
    const receiverSocket = sockets.created[0]!.socket;

    emitAnnouncement(receiverSocket, "fe80::3b00:1e0b:1fe9:c47b", { deviceId: "bare" });
    emitAnnouncement(receiverSocket, "fe80::3b00:1e0b:1fe9:c47b%4", { deviceId: "remote-scope" });

    expect(service.peers()).toEqual([]);
    expect(seen).toEqual([]);
    await service.stop();
  });

  it("uses the only usable adapter when the scope suffix is missing", async () => {
    const onlyEthernet = rognovaAdapters.filter((adapter) => adapter.name === "Ethernet");
    const { service } = listener(onlyEthernet, "rognova", "ROGNOVA");
    await service.start();
    const receiverSocket = sockets.created[0]!.socket;

    emitAnnouncement(receiverSocket, "fe80::3b00:1e0b:1fe9:c47b", {
      deviceId: "adolla",
      deviceName: "ADOLLA",
    });

    expect(service.peers()[0]?.address).toBe("fe80::3b00:1e0b:1fe9:c47b%10");
    expect(service.peers()[0]?.interfaceIndex).toBe(10);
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

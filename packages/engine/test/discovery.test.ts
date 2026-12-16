import { DISCOVERY_MAGIC, type DiscoveryAnnouncement } from "@etherlink/protocol";
import { describe, expect, it } from "vitest";
import {
  type AdapterFacts,
  formatPeerAddress,
  isLinkLocalIpv6,
  parseZoneId,
  peerFromAnnouncement,
  selectDiscoveryAdapters,
  stripZoneId,
  UdpDiscoveryService,
  type UsableAdapter,
} from "../src/index.js";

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

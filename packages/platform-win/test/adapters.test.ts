import { describe, expect, it } from "vitest";
import {
  formatLinkSpeed,
  isSlowLink,
  isVirtualAdapterName,
  isWiredAdapter,
  listLinkLocalAdapters,
  parseLinkSpeed,
} from "../src/index.js";

describe("parseLinkSpeed", () => {
  it("parses Windows link speed strings", () => {
    expect(parseLinkSpeed("1 Gbps")).toBe(1_000_000_000);
    expect(parseLinkSpeed("100 Mbps")).toBe(100_000_000);
    expect(parseLinkSpeed("2.5 Gbps")).toBe(2_500_000_000);
    expect(parseLinkSpeed("10 Gbps")).toBe(10_000_000_000);
    expect(parseLinkSpeed("1,5 Gbps")).toBe(1_500_000_000);
  });
  it("returns null for unparseable or empty input", () => {
    expect(parseLinkSpeed(null)).toBeNull();
    expect(parseLinkSpeed("")).toBeNull();
    expect(parseLinkSpeed("unknown")).toBeNull();
    expect(parseLinkSpeed("0 Mbps")).toBeNull();
  });
});

describe("link speed display and slow-link warning", () => {
  it("formats bits per second", () => {
    expect(formatLinkSpeed(1_000_000_000)).toBe("1 Gbps");
    expect(formatLinkSpeed(2_500_000_000)).toBe("2.5 Gbps");
    expect(formatLinkSpeed(100_000_000)).toBe("100 Mbps");
    expect(formatLinkSpeed(null)).toBe("unknown speed");
  });
  it("warns only for links at or below 100 Mbps", () => {
    expect(isSlowLink(100_000_000)).toBe(true);
    expect(isSlowLink(1_000_000_000)).toBe(false);
    expect(isSlowLink(null)).toBe(false);
  });
});

describe("adapter classification", () => {
  it("detects virtual adapters", () => {
    for (const name of [
      "vEthernet (WSL)",
      "Hyper-V Virtual Ethernet Adapter",
      "VMware Network Adapter VMnet8",
      "VirtualBox Host-Only Network",
      "Tailscale",
      "WireGuard Tunnel",
      "OpenVPN TAP-Windows6",
      "Bluetooth Device (Personal Area Network)",
    ]) {
      expect(isVirtualAdapterName(name), name).toBe(true);
    }
    for (const name of [
      "Ethernet",
      "Ethernet 2",
      "Realtek PCIe GbE Family Controller",
      "USB Ethernet",
    ]) {
      expect(isVirtualAdapterName(name), name).toBe(false);
    }
  });

  it("prefers wired adapters", () => {
    expect(isWiredAdapter("Ethernet", null)).toBe(true);
    expect(isWiredAdapter("Some USB NIC", "802.3")).toBe(true);
    expect(isWiredAdapter("Wi-Fi", "Native 802.11")).toBe(false);
    expect(isWiredAdapter("WLAN", null)).toBe(false);
  });

  it("lists only adapters with IPv6 link-local addresses", () => {
    const fake = {
      Ethernet: [
        { address: "fe80::1234:5678", family: "IPv6", internal: false },
        { address: "192.168.1.5", family: "IPv4", internal: false },
      ],
      "Wi-Fi": [
        { address: "fe80::aaaa:bbbb", family: "IPv6", internal: false },
        { address: "192.168.0.9", family: "IPv4", internal: false },
      ],
      Loopback: [{ address: "::1", family: "IPv6", internal: true }],
    } as unknown as ReturnType<typeof import("node:os").networkInterfaces>;
    const adapters = listLinkLocalAdapters(fake);
    expect(adapters.map((a) => a.name)).toEqual(["Ethernet", "Wi-Fi"]);
    expect(adapters[0]!.linkLocalAddresses).toEqual(["fe80::1234:5678"]);
    expect(adapters[0]!.linkSpeedBps).toBeNull();
    expect(adapters[0]!.isWired).toBe(true);
    expect(adapters[1]!.isWired).toBe(false);
  });
});

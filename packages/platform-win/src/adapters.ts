import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Windows platform facts. Read-only: no netsh, no static IPs, no DHCP changes.
 * All process spawns use an argument array (never a string-built command).
 */

/** Adapter names that are virtual (VPN, Hyper-V, WSL, VirtualBox, ...). */
export const VIRTUAL_ADAPTER_PATTERN =
  /(vethernet|hyper-v|wsl|vmware|virtualbox|vbox|loopback|tailscale|zerotier|wireguard|openvpn|tap-windows|tun|utun|docker|npcap|bluetooth)/i;

export interface AdapterInfo {
  name: string;
  interfaceIndex: number | null;
  linkSpeed: string | null;
  /** Parsed link speed in bits per second (read-only). */
  linkSpeedBps: number | null;
  mediaType: string | null;
  status: string | null;
  isVirtual: boolean;
  isWired: boolean;
  /** IPv6 link-local addresses (fe80::/10) of this adapter. */
  linkLocalAddresses: string[];
}

interface WindowsAdapterRow {
  Name?: string;
  InterfaceIndex?: number;
  LinkSpeed?: string;
  MediaType?: string;
  Status?: string;
}

const QUERY_ADAPTERS_COMMAND =
  "Get-NetAdapter | Select-Object Name,InterfaceIndex,LinkSpeed,MediaType,Status | ConvertTo-Json -Compress";

export function isVirtualAdapterName(name: string): boolean {
  return VIRTUAL_ADAPTER_PATTERN.test(name);
}

export function isWiredAdapter(name: string, mediaType: string | null): boolean {
  if (mediaType && /802\.3/i.test(mediaType)) return true;
  if (/wi-?fi|wireless|wlan/i.test(name)) return false;
  return /ethernet|以太网|^eth|^en\d+/i.test(name);
}

/** Parse Windows link speed strings like "1 Gbps", "100 Mbps", "2.5 Gbps" into bits per second. */
export function parseLinkSpeed(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = /^\s*([\d.,]+)\s*(bps|kbps|mbps|gbps|tbps)\s*$/i.exec(text);
  if (!match) return null;
  const value = Number(match[1]!.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2]!.toLowerCase();
  const factor: Record<string, number> = {
    bps: 1,
    kbps: 1_000,
    mbps: 1_000_000,
    gbps: 1_000_000_000,
    tbps: 1_000_000_000_000,
  };
  return value * (factor[unit] ?? 1);
}

function isLinkLocalIpv6(address: string): boolean {
  return /^fe[89ab][0-9a-f]:/i.test(address) || /^fe80:/i.test(address);
}

/** Adapters that have an IPv6 link-local address, straight from the OS interface list. */
export function listLinkLocalAdapters(
  interfaces: ReturnType<typeof os.networkInterfaces> = os.networkInterfaces(),
): AdapterInfo[] {
  const adapters: AdapterInfo[] = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (!addresses) continue;
    const linkLocal = addresses
      .filter((addr) => addr.family === "IPv6" && !addr.internal && isLinkLocalIpv6(addr.address))
      .map((addr) => addr.address);
    if (linkLocal.length === 0) continue;
    adapters.push({
      name,
      interfaceIndex: null,
      linkSpeed: null,
      linkSpeedBps: null,
      mediaType: null,
      status: "Up",
      isVirtual: isVirtualAdapterName(name),
      isWired: isWiredAdapter(name, null),
      linkLocalAddresses: linkLocal,
    });
  }
  return adapters;
}

async function queryWindowsAdapters(): Promise<WindowsAdapterRow[]> {
  if (process.platform !== "win32") return [];
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", QUERY_ADAPTERS_COMMAND],
      { windowsHide: true, timeout: 15_000 },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed as WindowsAdapterRow[];
    if (parsed && typeof parsed === "object") return [parsed as WindowsAdapterRow];
    return [];
  } catch {
    return [];
  }
}

/**
 * All non-internal adapters that can carry IPv6 link-local traffic.
 * Wired adapters come first, virtual adapters last.
 */
export async function listAdapters(): Promise<AdapterInfo[]> {
  const osAdapters = listLinkLocalAdapters();
  const rows = await queryWindowsAdapters();
  const byName = new Map(rows.map((row) => [row.Name ?? "", row]));
  const merged: AdapterInfo[] = osAdapters.map((adapter) => {
    const row = byName.get(adapter.name);
    if (!row) return adapter;
    return {
      ...adapter,
      interfaceIndex: typeof row.InterfaceIndex === "number" ? row.InterfaceIndex : null,
      linkSpeed: row.LinkSpeed ?? null,
      linkSpeedBps: parseLinkSpeed(row.LinkSpeed ?? null),
      mediaType: row.MediaType ?? null,
      status: row.Status ?? adapter.status,
      isWired: isWiredAdapter(adapter.name, row.MediaType ?? null),
    };
  });
  return merged.sort((a, b) => {
    const score = (adapter: AdapterInfo) => (adapter.isVirtual ? 2 : 0) + (adapter.isWired ? 0 : 1);
    return score(a) - score(b);
  });
}

/** Format bits per second for display: "1 Gbps", "100 Mbps". */
export function formatLinkSpeed(bitsPerSecond: number | null): string {
  if (!bitsPerSecond) return "unknown speed";
  if (bitsPerSecond >= 1_000_000_000) {
    const g = bitsPerSecond / 1_000_000_000;
    return `${Number.isInteger(g) ? g : g.toFixed(1)} Gbps`;
  }
  if (bitsPerSecond >= 1_000_000) return `${Math.round(bitsPerSecond / 1_000_000)} Mbps`;
  return `${Math.round(bitsPerSecond / 1_000)} Kbps`;
}

/** A 100 Mbps (or slower) link gets a cable warning before any transfer. */
export function isSlowLink(bitsPerSecond: number | null): boolean {
  return bitsPerSecond !== null && bitsPerSecond <= 100_000_000;
}

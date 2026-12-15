#!/usr/bin/env node
// Phase 0, Spike A: zero-config discovery experiment. THROWAWAY CODE.
// Proves two Windows laptops on a direct Ethernet cable can find and reach
// each other over IPv6 link-local with Wi-Fi left on, no admin, no settings.
//
// Usage:
//   node scripts/spike-a-discovery.mjs interfaces
//   node scripts/spike-a-discovery.mjs listen [--port 47801]
//   node scripts/spike-a-discovery.mjs announce [--port 47801] [--name MY-PC]
//   node scripts/spike-a-discovery.mjs connect <fe80::addr%index> <tcpPort>
//
// Evidence to record in docs/spike-results.md: time from cable-in to first
// connection, Wi-Fi on/off, VPN on, firewall on. Capture `ipconfig /all`
// before and after and confirm it is identical.

import { execFile } from "node:child_process";
import dgram from "node:dgram";
import net from "node:net";
import os from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const MULTICAST = "ff02::1";
const args = process.argv.slice(2);
const command = args[0];
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

function linkLocalInterfaces() {
  const result = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const addr of addresses ?? []) {
      if (addr.family === "IPv6" && !addr.internal && /^fe80:/i.test(addr.address)) {
        result.push({ name, address: addr.address });
      }
    }
  }
  return result;
}

async function interfaceIndexes() {
  if (process.platform !== "win32") return [];
  try {
    // Read-only. Fixed command, argument array, no shell.
    const { stdout } = await execFileAsync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-NetAdapter | Select-Object Name,InterfaceIndex,LinkSpeed,MediaType,Status | ConvertTo-Json -Compress",
    ]);
    const parsed = JSON.parse(stdout.trim() || "[]");
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

async function cmdInterfaces() {
  const rows = await interfaceIndexes();
  const adapters = linkLocalInterfaces();
  for (const adapter of adapters) {
    const row = rows.find((r) => r.Name === adapter.name);
    console.log(
      `${adapter.name}: ${adapter.address}%${row?.InterfaceIndex ?? "?"} · ${row?.LinkSpeed ?? "?"} · ${row?.MediaType ?? "?"} · ${row?.Status ?? "?"}`,
    );
  }
}

async function cmdListen() {
  const port = Number(option("port", "47801"));
  const socket = dgram.createSocket({ type: "udp6", reuseAddr: true });
  socket.on("error", (err) => console.error("UDP error:", err.message));
  socket.on("message", (msg, rinfo) => {
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `[${elapsed}s] announcement from ${rinfo.address}%${rinfo.scopeid ?? "?"}: ${msg.toString()}`,
    );
  });
  socket.bind(port, "::", () => {
    for (const adapter of linkLocalInterfaces()) {
      // Joining with a link-local interface address; if Windows rejects it,
      // try the interface index from `interfaces` instead (this is the point of the spike).
      try {
        socket.addMembership(MULTICAST, adapter.address);
        console.log(`joined ${MULTICAST} on ${adapter.name} (${adapter.address})`);
      } catch (err) {
        console.error(`join failed on ${adapter.name}: ${err.message}`);
      }
    }
    console.log(`listening for discovery announcements on UDP ${port}`);
  });
  const startedAt = Date.now();
  process.on("SIGINT", () => socket.close());
}

async function cmdAnnounce() {
  const port = Number(option("port", "47801"));
  const name = option("name", os.hostname());
  const socket = dgram.createSocket({ type: "udp6" });
  const payload = Buffer.from(JSON.stringify({ name, protocolVersion: 1, transferPort: 47800 }));
  socket.bind(0, "::", () => {
    let sent = 0;
    const timer = setInterval(() => {
      for (const adapter of linkLocalInterfaces()) {
        socket.send(payload, port, MULTICAST, (err) => {
          if (err) console.error(`send failed on ${adapter.name}: ${err.message}`);
        });
        sent++;
      }
      if (sent >= 20) {
        clearInterval(timer);
        socket.close();
        console.log(`sent ${sent} announcements as ${name}`);
      }
    }, 500);
  });
}

async function cmdConnect(host, port) {
  const startedAt = Date.now();
  const socket = net.createConnection({ host, port: Number(port) });
  socket.setTimeout(5000);
  socket.on("connect", () => {
    console.log(`connected to ${host}:${port} in ${Date.now() - startedAt} ms`);
    socket.end("ELNK-SPIKE\n");
    process.exit(0);
  });
  socket.on("timeout", () => {
    console.error(`timeout connecting to ${host}:${port}`);
    process.exit(1);
  });
  socket.on("error", (err) => {
    console.error(`connect failed: ${err.message}`);
    process.exit(1);
  });
}

switch (command) {
  case "interfaces":
    await cmdInterfaces();
    break;
  case "listen":
    await cmdListen();
    break;
  case "announce":
    await cmdAnnounce();
    break;
  case "connect":
    await cmdConnect(args[1], args[2]);
    break;
  default:
    console.log(
      "usage: node scripts/spike-a-discovery.mjs interfaces|listen|announce|connect <fe80::addr%index> <tcpPort>",
    );
    process.exit(command ? 2 : 0);
}

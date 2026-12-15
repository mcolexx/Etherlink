#!/usr/bin/env node
// Phase 0, Spike B: throughput ceiling experiment. THROWAWAY CODE.
// Measures raw TCP throughput between two laptops, disk write speed, and
// per-file overhead before the engine is designed around guesses.
//
// Usage (laptop B):  node scripts/spike-b-throughput.mjs sink [--port 47810]
// Usage (laptop A):  node scripts/spike-b-throughput.mjs push <host> [--port 47810] [--seconds 10]
// Disk write test:   node scripts/spike-b-throughput.mjs disk-write <dir> [--size 80000] (MB)
// Record results in docs/spike-results.md.
//
// To test TLS 1.3 overhead, wrap the sockets with node:tls using a throwaway
// self-signed cert, keep the same byte counters, and compare MB/s.

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const CHUNK = Buffer.alloc(64 * 1024, 0x5a);
const args = process.argv.slice(2);
const command = args[0];
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const mbps = (bytes, ms) => (bytes / (1024 * 1024) / (ms / 1000)).toFixed(1);

function cmdSink() {
  const port = Number(option("port", "47810"));
  net
    .createServer((socket) => {
      let total = 0;
      const startedAt = Date.now();
      socket.on("data", (chunk) => {
        total += chunk.length;
      });
      socket.on("close", () => {
        const elapsed = Date.now() - startedAt;
        console.log(
          `received ${(total / (1024 * 1024)).toFixed(1)} MB in ${elapsed} ms = ${mbps(total, elapsed)} MB/s`,
        );
      });
      socket.resume();
    })
    .listen(port, "::", () => console.log(`sink listening on TCP ${port}`));
}

function cmdPush() {
  const host = args[1];
  const port = Number(option("port", "47810"));
  const seconds = Number(option("seconds", "10"));
  if (!host) {
    console.error("missing <host>");
    process.exit(2);
  }
  const socket = net.createConnection({ host, port });
  let sent = 0;
  const startedAt = Date.now();
  const pump = () => {
    while (!socket.destroyed) {
      if (Date.now() - startedAt >= seconds * 1000) {
        socket.end();
        return;
      }
      if (!socket.write(Buffer.from(CHUNK))) {
        sent += CHUNK.length;
        socket.once("drain", pump);
        return;
      }
      sent += CHUNK.length;
    }
  };
  socket.on("connect", pump);
  socket.on("close", () => {
    const elapsed = Date.now() - startedAt;
    console.log(
      `sent ${(sent / (1024 * 1024)).toFixed(1)} MB in ${elapsed} ms = ${mbps(sent, elapsed)} MB/s`,
    );
  });
  socket.on("error", (err) => {
    console.error(`push failed: ${err.message}`);
    process.exit(1);
  });
}

function cmdDiskWrite() {
  const dir = args[1];
  const sizeMb = Number(option("size", "80000"));
  if (!dir) {
    console.error("missing <dir>");
    process.exit(2);
  }
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `spike-write-${Date.now()}.bin`);
  const fd = fs.openSync(file, "w");
  const block = Buffer.alloc(1024 * 1024, 0x33);
  const startedAt = Date.now();
  let lastReport = startedAt;
  let lastBytes = 0;
  for (let i = 0; i < sizeMb; i++) {
    fs.writeSync(fd, block);
    const now = Date.now();
    if (now - lastReport >= 1000) {
      const mb = (i + 1) / ((now - startedAt) / 1000);
      const recent = (i + 1 - lastBytes) / ((now - lastReport) / 1000);
      console.log(`${i + 1} MB · avg ${mb.toFixed(1)} MB/s · recent ${recent.toFixed(1)} MB/s`);
      lastReport = now;
      lastBytes = i + 1;
    }
  }
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  const elapsed = Date.now() - startedAt;
  console.log(`wrote ${sizeMb} MB in ${elapsed} ms = ${mbps(sizeMb * 1024 * 1024, elapsed)} MB/s`);
  console.log(`file left at ${file} — delete it when done`);
  console.log(`host: ${os.hostname()}`);
}

switch (command) {
  case "sink":
    cmdSink();
    break;
  case "push":
    cmdPush();
    break;
  case "disk-write":
    cmdDiskWrite();
    break;
  default:
    console.log("usage: node scripts/spike-b-throughput.mjs sink|push <host>|disk-write <dir>");
    process.exit(command ? 2 : 0);
}

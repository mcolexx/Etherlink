#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import {
  type AdapterFacts,
  buildPlan,
  EtherLinkError,
  FileTrustStore,
  isLinkLocalIpv6,
  loadOrCreateIdentity,
  type OfferDecision,
  type OfferInfo,
  type PairingInfo,
  type PeerInfo,
  type PlatformFacts,
  type ReceiveProgress,
  Receiver,
  type SendProgress,
  scanPath,
  selectDiscoveryAdapters,
  sendTransfer,
  TransferCancelledError,
  TransferDeclinedError,
  UdpDiscoveryService,
  type UsableAdapter,
} from "@etherlink/engine";
import { formatLinkSpeed, isSlowLink, listAdapters } from "@etherlink/platform-win";
import { DEFAULT_TRANSFER_PORT, PROTOCOL_VERSION } from "@etherlink/protocol";
import { formatBytes, formatDuration, progressLine } from "./format.js";

const DEFAULT_DISCOVER_MS = 5_000;
const MAX_DISCOVER_MS = 60_000;

const USAGE = `EtherLink CLI (protocol v${PROTOCOL_VERSION})

Usage:
  etherlink send <path> [--host <ip>] [--port <n>] [--peer <id|name>] [--discover-ms <n>] [--rename-invalid] [--name <name>] [--data-dir <folder>]
  etherlink receive [--dir <folder>] [--host <ip>] [--port <n>] [--auto-accept] [--name <name>] [--data-dir <folder>]

Options:
  --host <ip>         Peer address to connect to (send), or listen address (receive).
                      Receive default: :: (all interfaces). Send without --host uses discovery.
  --port <n>          TCP port. Default ${DEFAULT_TRANSFER_PORT}.
  --peer <id|name>    Pick a discovered peer by device ID or device name (send).
  --discover-ms <n>   How long to wait for discovery announcements. Default ${DEFAULT_DISCOVER_MS}.
  --rename-invalid    Rename files whose names are invalid on Windows instead of skipping them.
  --dir <folder>      Where received files are saved. Default ~/EtherLink.
  --auto-accept       Accept valid offers from paired devices without asking. Pairing still
                      needs the six-digit code confirmation.
  --name <name>       Device name shown to peers. Saved in settings.
  --data-dir <folder> Folder for the device identity, trusted devices, and settings.
                      Default: %LOCALAPPDATA%\\EtherLink on Windows, ~/.etherlink elsewhere.
  -h, --help          Show this help.

Transfers use TLS 1.3. On the first connection with a new device, both laptops show the
same six-digit code. Confirm it on both sides to pair and pin the certificate.
`;

interface SendCliOptions {
  host: string | undefined;
  port: number;
  peer: string | undefined;
  discoverMs: number;
  renameInvalid: boolean;
  name: string | undefined;
  dataDir: string;
}

interface ReceiveCliOptions {
  host: string;
  port: number;
  dir: string;
  autoAccept: boolean;
  name: string | undefined;
  dataDir: string;
}

function defaultDataDir(): string {
  const localAppData = process.env.LOCALAPPDATA;
  if (process.platform === "win32" && localAppData) return path.join(localAppData, "EtherLink");
  return path.join(os.homedir(), ".etherlink");
}

function ask(rl: ReturnType<typeof createInterface>, question: string): Promise<string> {
  return new Promise<string>((resolve) => rl.question(question, resolve));
}

async function loadLocalState(dataDir: string, nameOption: string | undefined) {
  const identity = await loadOrCreateIdentity(dataDir);
  const trustStore = await FileTrustStore.open(dataDir);
  if (nameOption !== undefined) await trustStore.setDeviceName(nameOption);
  const deviceName = trustStore.deviceName ?? os.hostname();
  return { identity, trustStore, deviceName };
}

function pairPrompt(rl: ReturnType<typeof createInterface>) {
  return async (info: PairingInfo): Promise<boolean> => {
    console.log(`\nPairing with ${info.peerDeviceName} (${info.peerDeviceId}).`);
    console.log(`Code: ${info.code}`);
    console.log("Check that the other laptop shows the same code.");
    const answer = await ask(rl, "Confirm pairing? [y/N] ");
    return /^y(es)?$/i.test(answer.trim());
  };
}

function writeProgressLine(line: string): void {
  if (process.stderr.isTTY) {
    process.stderr.write(`\r\x1b[2K${line}`);
  } else {
    process.stderr.write(`${line}\n`);
  }
}

/** Share one read-only adapter query between discovery and display. */
function cachedPlatform(): PlatformFacts {
  let pending: ReturnType<typeof listAdapters> | null = null;
  return {
    listAdapters: () => {
      pending ??= listAdapters();
      return pending;
    },
  };
}

function warnIfSlowLink(adapters: readonly AdapterFacts[], peer: PeerInfo): void {
  const adapter = adapters.find((item) => item.interfaceIndex === peer.interfaceIndex);
  const speed = adapter?.linkSpeedBps ?? null;
  if (isSlowLink(speed)) {
    console.warn(
      `Warning: link speed is ${formatLinkSpeed(speed)} (100 Mbps or slower). Transfers will be slow; use a gigabit cable and port for best speed.`,
    );
  }
}

function findPeer(
  discovery: UdpDiscoveryService,
  adapters: UsableAdapter[],
  selector: string | undefined,
  timeoutMs: number,
): Promise<PeerInfo> {
  return new Promise<PeerInfo>((resolve, reject) => {
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    let unsubscribe: () => void = () => {};
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      unsubscribe();
      fn();
    };
    const matches = (peer: PeerInfo) =>
      !selector ||
      peer.deviceId === selector ||
      peer.deviceName.toLowerCase() === selector.toLowerCase();
    const pick = (): PeerInfo | null => {
      const peers = discovery.peers();
      return selector ? (peers.find(matches) ?? null) : (peers[0] ?? null);
    };
    const check = () => {
      const peer = pick();
      if (peer) finish(() => resolve(peer));
    };
    timer = setTimeout(() => {
      const seen = discovery.peers();
      const lines = [
        selector
          ? `No peer matching "${selector}" was found within ${timeoutMs} ms.`
          : `No EtherLink receiver was found within ${timeoutMs} ms.`,
      ];
      if (seen.length > 0) {
        lines.push("Peers seen:");
        for (const peer of seen) {
          lines.push(
            `  ${peer.deviceName} · id ${peer.deviceId} · ${peer.address}:${peer.transferPort}`,
          );
        }
      }
      lines.push("Adapters checked:");
      for (const adapter of adapters) {
        const address = adapter.linkLocalAddresses.find((item) => isLinkLocalIpv6(item));
        lines.push(
          `  ${adapter.name} · ${address ?? "no link-local"}%${adapter.interfaceIndex} · ${formatLinkSpeed(adapter.linkSpeedBps ?? null)}`,
        );
      }
      lines.push(
        "Check the cable, that the receiver is running, and that UDP 47801 and TCP 47800 are allowed by the EtherLink firewall rule.",
      );
      finish(() => reject(new EtherLinkError("peer_not_found", lines.join("\n"))));
    }, timeoutMs);
    timer.unref();
    unsubscribe = discovery.onPeer(check);
    discovery.start().then(check, (err: unknown) => {
      finish(() => reject(err instanceof Error ? err : new Error(String(err))));
    });
  });
}

async function runSend(source: string | undefined, options: SendCliOptions): Promise<number> {
  if (!source) {
    console.error("missing <path>\n");
    console.error(USAGE);
    return 2;
  }

  const scan = await scanPath(source);
  const plan = buildPlan(scan, {
    invalidNames: options.renameInvalid ? "rename" : "skip",
  });
  console.log(
    `Sending ${plan.rootName}: ${plan.files.length} files · ${formatBytes(plan.totalBytes)}`,
  );
  for (const renamed of plan.renamed) {
    console.log(`  rename: ${renamed.from} -> ${renamed.to} (${renamed.reason})`);
  }
  for (const skipped of plan.skipped) {
    console.log(`  skip: ${skipped.relativePath} (${skipped.reason})`);
  }
  if (plan.files.length === 0) {
    console.error("nothing to send");
    return 1;
  }

  let state: Awaited<ReturnType<typeof loadLocalState>>;
  try {
    state = await loadLocalState(options.dataDir, options.name);
  } catch (err) {
    console.error(
      `Could not load device identity/settings: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }
  const { identity, trustStore, deviceName } = state;
  let target: { host: string; port: number } | null = options.host
    ? { host: options.host, port: options.port }
    : null;

  if (!target) {
    const platform = cachedPlatform();
    let adapters: UsableAdapter[];
    try {
      adapters = selectDiscoveryAdapters(await platform.listAdapters());
    } catch (err) {
      console.error(
        `Could not list network adapters: ${err instanceof Error ? err.message : String(err)}`,
      );
      return 1;
    }
    if (adapters.length === 0) {
      console.error(
        "No wired Ethernet adapter with an IPv6 link-local address was found. Connect an Ethernet cable, or use --host for a direct connection.",
      );
      return 1;
    }
    const discovery = new UdpDiscoveryService({
      platform,
      deviceId: identity.deviceId,
      deviceName,
      protocolVersion: PROTOCOL_VERSION,
      transferPort: options.port,
      announce: false,
      peerTtlMs: Math.max(5_000, options.discoverMs + 2_000),
      onWarning: (message) => console.warn(`Discovery: ${message}`),
    });
    console.log(
      `Discovering peers on ${adapters.map((adapter) => adapter.name).join(", ")} (up to ${Math.round(options.discoverMs / 1000)} s)...`,
    );
    try {
      const peer = await findPeer(discovery, adapters, options.peer, options.discoverMs);
      target = { host: peer.address, port: peer.transferPort };
      console.log(
        `Using peer ${peer.deviceName} (id ${peer.deviceId}) at ${peer.address}:${peer.transferPort}`,
      );
      warnIfSlowLink(adapters, peer);
    } catch (err) {
      console.error(err instanceof EtherLinkError ? err.message : String(err));
      return 1;
    } finally {
      await discovery.stop();
    }
  }
  if (!target) return 1;

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const controller = new AbortController();
  const onSigint = () => {
    console.error("\nCancelling...");
    controller.abort();
  };
  process.once("SIGINT", onSigint);

  try {
    const summary = await sendTransfer({
      host: target.host,
      port: target.port,
      identity,
      deviceName,
      trustStore,
      onPair: pairPrompt(rl),
      plan,
      signal: controller.signal,
      onReconnect: (info) => {
        if (process.stderr.isTTY) process.stderr.write("\n");
        console.error(
          `Connection lost (${info.error}). Reconnecting in ${info.delayMs} ms (attempt ${info.attempt})...`,
        );
      },
      onProgress: (progress: SendProgress) => {
        writeProgressLine(progressLine("Sending", progress));
      },
    });
    if (process.stderr.isTTY) process.stderr.write("\n");
    console.log(
      `Sent ${summary.filesSent} files (${formatBytes(summary.bytesSent)}) in ${formatDuration(summary.durationMs)} · all verified`,
    );
    if (summary.resumedFiles > 0) {
      console.log(
        `Resumed: ${summary.resumedFiles} file(s) were already complete on the receiver.`,
      );
    }
    for (const skipped of summary.skipped) {
      console.log(`  skipped: ${skipped.path} (${skipped.reason})`);
    }
    return 0;
  } catch (err) {
    if (process.stderr.isTTY) process.stderr.write("\n");
    if (err instanceof TransferCancelledError) {
      console.error("Transfer cancelled.");
      return 1;
    }
    if (err instanceof TransferDeclinedError) {
      console.error(`Transfer declined: ${err.message}`);
      return 1;
    }
    if (err instanceof EtherLinkError) {
      console.error(`Transfer failed [${err.code}]: ${err.message}`);
      return 1;
    }
    console.error(`Transfer failed: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  } finally {
    process.off("SIGINT", onSigint);
    rl.close();
  }
}

async function runReceive(options: ReceiveCliOptions): Promise<number> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let state: Awaited<ReturnType<typeof loadLocalState>>;
  try {
    state = await loadLocalState(options.dataDir, options.name);
  } catch (err) {
    rl.close();
    console.error(
      `Could not load device identity/settings: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }
  const { identity, trustStore, deviceName } = state;
  const platform = cachedPlatform();
  const receiver = new Receiver({
    host: options.host,
    port: options.port,
    receiveDir: options.dir,
    identity,
    deviceName,
    trustStore,
    onPair: pairPrompt(rl),
    autoAccept: options.autoAccept,
    onOffer: options.autoAccept
      ? undefined
      : async (offer: OfferInfo): Promise<OfferDecision> => {
          const target = path.join(offer.destinationDir, offer.topLevelName);
          console.log(
            `\n${offer.deviceName} wants to send ${offer.fileCount} files (${formatBytes(offer.totalBytes)}).`,
          );
          console.log(`Save to: ${target}`);
          console.log(`Free space: ${formatBytes(offer.freeBytes)}`);
          const answer = await ask(
            rl,
            "Accept, Decline, or Always accept from this device? [y/n/a] ",
          );
          const trimmed = answer.trim().toLowerCase();
          if (trimmed === "a" || trimmed === "always") return "always_accept";
          if (/^y(es)?$/.test(trimmed)) return "accept";
          return "decline";
        },
    onProgress: (progress: ReceiveProgress) => {
      writeProgressLine(progressLine("Receiving", progress));
    },
  });

  let stopping = false;
  let discovery: UdpDiscoveryService | null = null;
  let unsubscribePeer: (() => void) | null = null;
  const stop = () => {
    stopping = true;
    void receiver.close();
  };
  process.once("SIGINT", stop);

  try {
    const address = await receiver.listen();
    let adapters: UsableAdapter[] = [];
    try {
      adapters = selectDiscoveryAdapters(await platform.listAdapters());
    } catch (err) {
      console.warn(
        `Could not list network adapters: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const hostLabel = address.host === "::" ? "all interfaces" : address.host;
    console.log(
      `EtherLink receive ready on ${hostLabel} port ${address.port} · saving to ${options.dir} · TLS 1.3`,
    );
    console.log(`Device: ${deviceName} · id ${identity.deviceId}`);
    if (adapters.length === 0) {
      console.warn(
        "No wired Ethernet adapter with an IPv6 link-local address was found. Senders cannot discover this device.",
      );
    } else {
      for (const adapter of adapters) {
        const linkLocal =
          adapter.linkLocalAddresses.find((item) => isLinkLocalIpv6(item)) ?? "no link-local";
        console.log(
          `Discovery on ${adapter.name} (${linkLocal}%${adapter.interfaceIndex}) · ${formatLinkSpeed(adapter.linkSpeedBps ?? null)}`,
        );
      }
    }
    discovery = new UdpDiscoveryService({
      platform,
      deviceId: identity.deviceId,
      deviceName,
      protocolVersion: PROTOCOL_VERSION,
      transferPort: address.port,
      onWarning: (message) => console.warn(`Discovery: ${message}`),
    });
    unsubscribePeer = discovery.onPeer((peer) => {
      console.log(
        `Peer found: ${peer.deviceName} (id ${peer.deviceId}) at ${peer.address}:${peer.transferPort}`,
      );
    });
    await discovery.start();

    while (!stopping) {
      try {
        const summary = await receiver.nextSession();
        if (process.stderr.isTTY) process.stderr.write("\n");
        console.log(
          `Received ${summary.filesVerified} files (${formatBytes(summary.bytesVerified)}) in ${formatDuration(summary.durationMs)} · all verified -> ${path.join(summary.destinationDir, summary.topLevelName)}`,
        );
        if (summary.resumedFiles > 0) {
          console.log(`Resumed: ${summary.resumedFiles} file(s) were already complete.`);
        }
      } catch (err) {
        if (process.stderr.isTTY) process.stderr.write("\n");
        if (err instanceof EtherLinkError && err.code === "closed") break;
        if (err instanceof TransferDeclinedError) {
          console.log("Declined.");
        } else if (err instanceof TransferCancelledError) {
          console.log("Transfer cancelled by sender.");
        } else if (err instanceof EtherLinkError) {
          console.error(`Session failed [${err.code}]: ${err.message}`);
        } else if (!stopping) {
          console.error(`Session failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  } catch (err) {
    console.error(`Could not listen: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  } finally {
    process.off("SIGINT", stop);
    unsubscribePeer?.();
    if (discovery) await discovery.stop();
    rl.close();
  }
  return 0;
}

async function main(): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        host: { type: "string" },
        port: { type: "string" },
        dir: { type: "string" },
        peer: { type: "string" },
        "discover-ms": { type: "string" },
        name: { type: "string" },
        "data-dir": { type: "string" },
        "auto-accept": { type: "boolean" },
        "rename-invalid": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    console.error(`${err instanceof Error ? err.message : String(err)}\n`);
    console.error(USAGE);
    return 2;
  }

  const command = parsed.positionals[0];
  const rest = parsed.positionals.slice(1);
  const values = parsed.values as {
    host?: string;
    port?: string;
    dir?: string;
    peer?: string;
    "discover-ms"?: string;
    name?: string;
    "data-dir"?: string;
    "auto-accept"?: boolean;
    "rename-invalid"?: boolean;
    help?: boolean;
  };

  if (values.help || !command) {
    console.log(USAGE);
    return command || values.help ? 0 : 2;
  }

  const port = values.port === undefined ? DEFAULT_TRANSFER_PORT : Number(values.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    console.error(`invalid --port value: ${values.port}`);
    return 2;
  }

  let discoverMs = DEFAULT_DISCOVER_MS;
  if (values["discover-ms"] !== undefined) {
    const parsedMs = Number(values["discover-ms"]);
    if (!Number.isInteger(parsedMs) || parsedMs < 100 || parsedMs > MAX_DISCOVER_MS) {
      console.error(`invalid --discover-ms value: ${values["discover-ms"]}`);
      return 2;
    }
    discoverMs = parsedMs;
  }

  if (values.name !== undefined) {
    const trimmed = values.name.trim();
    if (trimmed.length < 1 || trimmed.length > 255) {
      console.error(`invalid --name value: ${values.name}`);
      return 2;
    }
  }
  let dataDir = defaultDataDir();
  if (values["data-dir"] !== undefined) {
    if (values["data-dir"].trim().length === 0) {
      console.error(`invalid --data-dir value: ${values["data-dir"]}`);
      return 2;
    }
    dataDir = path.resolve(values["data-dir"]);
  }

  if (command === "send") {
    return runSend(rest[0], {
      host: values.host,
      port,
      peer: values.peer,
      discoverMs,
      renameInvalid: Boolean(values["rename-invalid"]),
      name: values.name,
      dataDir,
    });
  }
  if (command === "receive") {
    return runReceive({
      host: values.host ?? "::",
      port,
      dir: values.dir ? path.resolve(values.dir) : path.join(os.homedir(), "EtherLink"),
      autoAccept: Boolean(values["auto-accept"]),
      name: values.name,
      dataDir,
    });
  }

  console.error(`unknown command: ${command}\n`);
  console.error(USAGE);
  return 2;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(`fatal: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  },
);

#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import {
  buildPlan,
  EtherLinkError,
  type OfferInfo,
  type ReceiveProgress,
  Receiver,
  type SendProgress,
  scanPath,
  sendTransfer,
  TransferCancelledError,
  TransferDeclinedError,
} from "@etherlink/engine";
import { DEFAULT_TRANSFER_PORT } from "@etherlink/protocol";
import { formatBytes, formatDuration, progressLine } from "./format.js";

const USAGE = `EtherLink CLI (protocol v1)

Usage:
  etherlink send <path> [--host <ip>] [--port <n>] [--rename-invalid]
  etherlink receive [--dir <folder>] [--host <ip>] [--port <n>] [--auto-accept]

Options:
  --host <ip>         Peer address to connect to (send), or listen address (receive). Default 127.0.0.1.
  --port <n>          TCP port. Default ${DEFAULT_TRANSFER_PORT}.
  --rename-invalid    Rename files whose names are invalid on Windows instead of skipping them.
  --dir <folder>      Where received files are saved. Default ~/EtherLink.
  --auto-accept       Accept every valid incoming offer without asking.
  -h, --help          Show this help.
`;

interface SendCliOptions {
  host: string;
  port: number;
  renameInvalid: boolean;
}

interface ReceiveCliOptions {
  host: string;
  port: number;
  dir: string;
  autoAccept: boolean;
}

function deviceId(): string {
  // Ephemeral for Phase 2. A persisted device identity + certificate arrives in Phase 4.
  return randomUUID();
}

function writeProgressLine(line: string): void {
  if (process.stderr.isTTY) {
    process.stderr.write(`\r\x1b[2K${line}`);
  } else {
    process.stderr.write(`${line}\n`);
  }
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

  const controller = new AbortController();
  const onSigint = () => {
    console.error("\nCancelling...");
    controller.abort();
  };
  process.once("SIGINT", onSigint);

  try {
    const summary = await sendTransfer({
      host: options.host,
      port: options.port,
      deviceId: deviceId(),
      deviceName: os.hostname(),
      plan,
      signal: controller.signal,
      onProgress: (progress: SendProgress) => {
        writeProgressLine(progressLine("Sending", progress));
      },
    });
    if (process.stderr.isTTY) process.stderr.write("\n");
    console.log(
      `Sent ${summary.filesSent} files (${formatBytes(summary.bytesSent)}) in ${formatDuration(summary.durationMs)} · all verified`,
    );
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
  }
}

async function runReceive(options: ReceiveCliOptions): Promise<number> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const receiver = new Receiver({
    host: options.host,
    port: options.port,
    receiveDir: options.dir,
    deviceId: deviceId(),
    deviceName: os.hostname(),
    autoAccept: options.autoAccept,
    onOffer: options.autoAccept
      ? undefined
      : async (offer: OfferInfo) => {
          const target = path.join(offer.destinationDir, offer.topLevelName);
          const answer = await new Promise<string>((resolve) => {
            rl.question(
              `\n${offer.deviceName} wants to send ${offer.fileCount} files (${formatBytes(offer.totalBytes)}).\nSave to: ${target}\nFree space: ${formatBytes(offer.freeBytes)}\nAccept? [y/N] `,
              resolve,
            );
          });
          return /^y(es)?$/i.test(answer.trim());
        },
    onProgress: (progress: ReceiveProgress) => {
      writeProgressLine(progressLine("Receiving", progress));
    },
  });

  let stopping = false;
  const stop = () => {
    stopping = true;
    void receiver.close();
  };
  process.once("SIGINT", stop);

  try {
    const address = await receiver.listen();
    console.log(
      `EtherLink receive ready on ${address.host}:${address.port} · saving to ${options.dir}`,
    );
    while (!stopping) {
      try {
        const summary = await receiver.nextSession();
        if (process.stderr.isTTY) process.stderr.write("\n");
        console.log(
          `Received ${summary.filesVerified} files (${formatBytes(summary.bytesVerified)}) in ${formatDuration(summary.durationMs)} · all verified -> ${path.join(summary.destinationDir, summary.topLevelName)}`,
        );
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
    "auto-accept"?: boolean;
    "rename-invalid"?: boolean;
    help?: boolean;
  };

  if (values.help || !command) {
    console.log(USAGE);
    return command || values.help ? 0 : 2;
  }

  const host = values.host ?? "127.0.0.1";
  const port = values.port === undefined ? DEFAULT_TRANSFER_PORT : Number(values.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    console.error(`invalid --port value: ${values.port}`);
    return 2;
  }

  if (command === "send") {
    return runSend(rest[0], { host, port, renameInvalid: Boolean(values["rename-invalid"]) });
  }
  if (command === "receive") {
    return runReceive({
      host,
      port,
      dir: values.dir ? path.resolve(values.dir) : path.join(os.homedir(), "EtherLink"),
      autoAccept: Boolean(values["auto-accept"]),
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

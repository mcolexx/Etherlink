import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPlan,
  EtherLinkError,
  type OfferInfo,
  type ReceiveProgress,
  Receiver,
  type ReceiverOptions,
  type ReceiveSummary,
  type SendProgress,
  scanPath,
  sendTransfer,
  TransferCancelledError,
  TransferDeclinedError,
  TransferFailedError,
} from "../src/index.js";
import { type FaultProxy, startFaultProxy } from "../src/testing/fault-proxy.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    try {
      await fn();
    } catch {
      // best effort cleanup
    }
  }
});

async function makeTemp(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function put(base: string, rel: string, data: Buffer | string): Promise<string> {
  const abs = path.join(base, ...rel.split("/"));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, data);
  return abs;
}

function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

async function walkFiles(dir: string, prefix = ""): Promise<string[]> {
  let entries: Array<{ name: string; isDirectory(): boolean }>;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const out: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await walkFiles(path.join(dir, entry.name), rel)));
    } else {
      out.push(rel);
    }
  }
  return out;
}

async function startReceiver(
  receiveDir: string,
  extra: Partial<ReceiverOptions> = {},
): Promise<{ receiver: Receiver; host: string; port: number }> {
  const receiver = new Receiver({
    host: "127.0.0.1",
    port: 0,
    receiveDir,
    deviceId: "recv-id",
    deviceName: "TEST-RECV",
    idleTimeoutMs: 10_000,
    ...extra,
  });
  const address = await receiver.listen();
  cleanups.push(() => receiver.close());
  return { receiver, host: address.host, port: address.port };
}

async function planFor(source: string) {
  return buildPlan(await scanPath(source), { invalidNames: "skip" });
}

async function startProxy(options: Parameters<typeof startFaultProxy>[0]): Promise<FaultProxy> {
  const proxy = await startFaultProxy(options);
  cleanups.push(() => proxy.close());
  return proxy;
}

describe("loopback transfer", () => {
  it("transfers a folder, verifies hashes, auto-renames collisions, and never overwrites", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t1-");
    const src = path.join(base, "My Folder");
    const dest = path.join(base, "dest");
    const bigData = randomBytes(8 * 1024 * 1024);
    await put(src, "readme.txt", "new content");
    await put(src, "sub/data.bin", bigData);
    await put(src, "데이터.json", '{"ok":true}');
    await put(src, "empty.txt", "");
    // A pre-existing file with the same name must survive untouched.
    await put(dest, "My Folder/readme.txt", "existing user file");

    const plan = await planFor(src);
    expect(plan.files).toHaveLength(4);

    const receiveProgress: ReceiveProgress[] = [];
    const { receiver, port } = await startReceiver(dest, {
      autoAccept: true,
      onProgress: (progress) => receiveProgress.push(progress),
    });
    const sessionOutcome = receiver.nextSession().then(
      (value): { ok: true; value: ReceiveSummary } => ({ ok: true, value }),
      (error: unknown): { ok: false; error: unknown } => ({ ok: false, error }),
    );

    const sendProgress: SendProgress[] = [];
    const summary = await sendTransfer({
      host: "127.0.0.1",
      port,
      deviceId: "send-id",
      deviceName: "TEST-SEND",
      plan,
      onProgress: (progress) => sendProgress.push(progress),
    });
    const outcome = await sessionOutcome;
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw outcome.error;
    const received = outcome.value;

    expect(summary.filesSent).toBe(4);
    expect(summary.filesSkipped).toBe(0);
    expect(summary.bytesSent).toBe(plan.totalBytes);
    expect(received.filesVerified).toBe(4);
    expect(received.skippedFiles).toBe(0);
    expect(received.bytesVerified).toBe(plan.totalBytes);
    expect(received.deviceName).toBe("TEST-SEND");
    expect(received.topLevelName).toBe("My Folder");

    // Collision: the received readme got a new name; the user's file is intact.
    expect(await fs.readFile(path.join(dest, "My Folder", "readme.txt"), "utf8")).toBe(
      "existing user file",
    );
    expect(await fs.readFile(path.join(dest, "My Folder", "readme (1).txt"), "utf8")).toBe(
      "new content",
    );

    const gotBig = await fs.readFile(path.join(dest, "My Folder", "sub", "data.bin"));
    expect(gotBig.length).toBe(bigData.length);
    expect(sha256(gotBig)).toBe(sha256(bigData));
    expect(await fs.readFile(path.join(dest, "My Folder", "데이터.json"), "utf8")).toBe(
      '{"ok":true}',
    );
    expect((await fs.stat(path.join(dest, "My Folder", "empty.txt"))).size).toBe(0);

    // Modified time is preserved.
    const srcStat = await fs.stat(path.join(src, "readme.txt"));
    const dstStat = await fs.stat(path.join(dest, "My Folder", "readme (1).txt"));
    expect(Math.abs(dstStat.mtimeMs - srcStat.mtimeMs)).toBeLessThan(1500);

    // No temp parts and no journal left behind.
    const files = await walkFiles(dest);
    expect(files.some((f) => f.endsWith(".etherlink-part"))).toBe(false);
    expect(files.some((f) => path.basename(f).startsWith(".etherlink-journal-"))).toBe(false);

    expect(receiveProgress.length).toBeGreaterThan(0);
    expect(receiveProgress.at(-1)!.filesDone).toBe(4);
    expect(sendProgress.at(-1)!.filesDone).toBe(4);
    expect(sendProgress.at(-1)!.currentFile).toBeNull();
  });

  it("fails loudly when a byte is corrupted in transit and commits nothing", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t2-");
    const src = path.join(base, "Big");
    const dest = path.join(base, "dest");
    await put(src, "one.bin", randomBytes(20 * 1024 * 1024));
    const plan = await planFor(src);

    const { receiver, port } = await startReceiver(dest, { autoAccept: true });
    const proxy = await startProxy({
      targetHost: "127.0.0.1",
      targetPort: port,
      corruptAtByte: 6_000_000,
    });
    const sessionOutcome = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sendError = await sendTransfer({
      host: proxy.host,
      port: proxy.port,
      deviceId: "send-id",
      deviceName: "TEST-SEND",
      plan,
      idleTimeoutMs: 10_000,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(sendError).toBeInstanceOf(TransferFailedError);
    expect((sendError as TransferFailedError).code).toBe("hash_mismatch");
    expect(receiveError).toBeInstanceOf(TransferFailedError);
    expect((receiveError as TransferFailedError).code).toBe("hash_mismatch");
    expect(proxy.stats.clientToServerBytes).toBeGreaterThan(6_000_000);

    // Nothing landed, no temp part left behind.
    expect(await walkFiles(dest)).toEqual([]);
  });

  it("a dropped connection keeps completed files, removes the partial file, and keeps the journal", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t3-");
    const src = path.join(base, "Drop");
    const dest = path.join(base, "dest");
    const firstData = randomBytes(100 * 1024);
    await put(src, "a.txt", firstData);
    await put(src, "b.bin", randomBytes(16 * 1024 * 1024));
    const plan = await planFor(src);

    const { receiver, port } = await startReceiver(dest, { autoAccept: true });
    const proxy = await startProxy({
      targetHost: "127.0.0.1",
      targetPort: port,
      dropAtByte: 500_000,
    });
    const sessionOutcome = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sendError = await sendTransfer({
      host: proxy.host,
      port: proxy.port,
      deviceId: "send-id",
      deviceName: "TEST-SEND",
      plan,
      idleTimeoutMs: 10_000,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(sendError).toBeInstanceOf(EtherLinkError);
    expect((sendError as EtherLinkError).code).not.toBe("cancelled");
    expect(receiveError).toBeInstanceOf(EtherLinkError);

    // First file is complete and verified.
    const dropDir = path.join(dest, "Drop");
    expect(await fs.readdir(dropDir)).toEqual(["a.txt"]);
    expect(sha256(await fs.readFile(path.join(dropDir, "a.txt")))).toBe(sha256(firstData));

    const files = await walkFiles(dest);
    expect(files.some((f) => f.endsWith(".etherlink-part"))).toBe(false);
    expect(files.some((f) => f === "Drop/b.bin")).toBe(false);

    // The resume journal still lists the completed file.
    const journalFile = files.find((f) => path.basename(f).startsWith(".etherlink-journal-"));
    expect(journalFile).toBeDefined();
    const journal = JSON.parse(await fs.readFile(path.join(dest, journalFile!), "utf8")) as {
      sessionId: string;
      entries: Array<{ index: number; originalPath: string }>;
    };
    expect(journal.entries).toHaveLength(1);
    expect(journal.entries[0]!.originalPath).toBe("Drop/a.txt");
  });

  it("cancelling keeps completed files, removes the in-flight part file, and clears the journal", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t4-");
    const src = path.join(base, "Cancel");
    const dest = path.join(base, "dest");
    await put(src, "a.txt", randomBytes(100 * 1024));
    await put(src, "b.bin", randomBytes(32 * 1024 * 1024));
    const plan = await planFor(src);

    const { receiver, port } = await startReceiver(dest, { autoAccept: true });
    const controller = new AbortController();
    const sessionOutcome = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      deviceId: "send-id",
      deviceName: "TEST-SEND",
      plan,
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.currentFile === "Cancel/b.bin") controller.abort();
      },
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(sendError).toBeInstanceOf(TransferCancelledError);
    expect(receiveError).toBeInstanceOf(TransferCancelledError);

    const cancelDir = path.join(dest, "Cancel");
    expect(await fs.readdir(cancelDir)).toEqual(["a.txt"]);
    const files = await walkFiles(dest);
    expect(files.some((f) => f.endsWith(".etherlink-part"))).toBe(false);
    expect(files.some((f) => path.basename(f).startsWith(".etherlink-journal-"))).toBe(false);
  });

  it("declining an offer tells the sender and writes nothing to disk", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t5-");
    const src = path.join(base, "Offered");
    const dest = path.join(base, "dest");
    await put(src, "a.txt", randomBytes(2048));
    const plan = await planFor(src);

    let seen: OfferInfo | null = null;
    const { receiver, port } = await startReceiver(dest, {
      onOffer: (offer) => {
        seen = offer;
        return false;
      },
    });
    const sessionOutcome = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      deviceId: "send-id",
      deviceName: "TEST-SEND",
      plan,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(seen).not.toBeNull();
    expect(seen!.deviceName).toBe("TEST-SEND");
    expect(seen!.fileCount).toBe(1);
    expect(seen!.totalBytes).toBe(2048);
    expect(seen!.topLevelName).toBe("Offered");
    expect(seen!.freeBytes).toBeGreaterThan(0);
    expect(seen!.destinationDir).toBe(dest);
    expect(sendError).toBeInstanceOf(TransferDeclinedError);
    expect(receiveError).toBeInstanceOf(TransferDeclinedError);
    expect(await walkFiles(dest)).toEqual([]);
  });
});

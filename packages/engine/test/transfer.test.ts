import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPlan,
  type DeviceIdentity,
  EtherLinkError,
  FileTrustStore,
  fsPath,
  generateDeviceIdentity,
  type OfferInfo,
  type PairingInfo,
  type ReceiveProgress,
  Receiver,
  type ReceiverOptions,
  type ReceiveSummary,
  type ReconnectInfo,
  type SendProgress,
  scanPath,
  sendTransfer,
  TransferCancelledError,
  TransferDeclinedError,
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

async function makeSenderState(
  base: string,
  storeName = "sender-store",
  deviceId = "send-id",
): Promise<{ identity: DeviceIdentity; trustStore: FileTrustStore }> {
  return {
    identity: generateDeviceIdentity(deviceId),
    trustStore: await FileTrustStore.open(path.join(base, storeName)),
  };
}

async function startReceiver(
  receiveDir: string,
  extra: Partial<ReceiverOptions> = {},
): Promise<{
  receiver: Receiver;
  host: string;
  port: number;
  identity: DeviceIdentity;
  trustStore: FileTrustStore;
}> {
  const base = await makeTemp("etherlink-recv-");
  const identity = extra.identity ?? generateDeviceIdentity("recv-id");
  const trustStore = extra.trustStore ?? (await FileTrustStore.open(path.join(base, "store")));
  const receiver = new Receiver({
    host: "127.0.0.1",
    port: 0,
    receiveDir,
    deviceName: "TEST-RECV",
    onPair: () => true,
    idleTimeoutMs: 10_000,
    ...extra,
    identity,
    trustStore,
  });
  const address = await receiver.listen();
  cleanups.push(() => receiver.close());
  return { receiver, host: address.host, port: address.port, identity, trustStore };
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

    const sender = await makeSenderState(base);
    const sendProgress: SendProgress[] = [];
    const summary = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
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
    const sender = await makeSenderState(base);
    const startedAt = Date.now();
    const sendError = await sendTransfer({
      host: proxy.host,
      port: proxy.port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
      idleTimeoutMs: 10_000,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const elapsedMs = Date.now() - startedAt;
    const receiveError = await sessionOutcome;

    // TLS 1.3 integrity rejects the corrupted record and tamper fails fast,
    // with default reconnect settings; nothing is committed.
    expect(sendError).toBeInstanceOf(EtherLinkError);
    expect((sendError as EtherLinkError).code).toBe("tls_error");
    expect(receiveError).toBeInstanceOf(EtherLinkError);
    expect((receiveError as EtherLinkError).code).toBe("tls_error");
    expect(elapsedMs).toBeLessThan(5_000);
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
    const sender = await makeSenderState(base);
    const sendError = await sendTransfer({
      host: proxy.host,
      port: proxy.port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
      idleTimeoutMs: 10_000,
      reconnectTimeoutMs: 0,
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
    const sender = await makeSenderState(base);
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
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
    const sender = await makeSenderState(base);
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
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

  it("pairs on the first connection and verifies the pinned certificate silently afterwards", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t6-");
    const src = path.join(base, "Pair");
    const dest = path.join(base, "dest");
    await put(src, "paired.txt", randomBytes(4096));
    const plan = await planFor(src);

    const receiverCodes: string[] = [];
    const senderCodes: string[] = [];
    const sender = await makeSenderState(base);
    const receiverStore = await FileTrustStore.open(path.join(base, "receiver-store"));
    const {
      receiver,
      port,
      identity: receiverIdentity,
    } = await startReceiver(dest, {
      trustStore: receiverStore,
      autoAccept: true,
      onPair: (info) => {
        receiverCodes.push(info.code);
        return true;
      },
    });
    const onPair = (info: PairingInfo) => {
      senderCodes.push(info.code);
      return true;
    };

    const firstSession = receiver.nextSession();
    const first = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair,
      plan,
    });
    const firstReceived = await firstSession;
    expect(first.filesSent).toBe(1);
    expect(firstReceived.filesVerified).toBe(1);
    expect(senderCodes).toHaveLength(1);
    expect(receiverCodes).toHaveLength(1);
    expect(senderCodes[0]).toBe(receiverCodes[0]);
    expect(senderCodes[0]).toMatch(/^\d{6}$/);
    expect(sender.trustStore.findTrusted(receiverIdentity.fingerprint)?.deviceId).toBe("recv-id");
    expect(receiverStore.findTrusted(sender.identity.fingerprint)?.deviceId).toBe("send-id");

    // Second connection: no pairing prompt on either side.
    const secondSession = receiver.nextSession();
    const second = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair,
      plan,
    });
    const secondReceived = await secondSession;
    expect(second.filesSent).toBe(1);
    expect(secondReceived.filesVerified).toBe(1);
    expect(senderCodes).toHaveLength(1);
    expect(receiverCodes).toHaveLength(1);
  });

  it("derives a fresh pairing code for each TLS session", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t6b-");
    const src = path.join(base, "FreshCode");
    await put(src, "file.txt", "hello");
    const plan = await planFor(src);
    const senderIdentity = generateDeviceIdentity("send-id");
    const receiverIdentity = generateDeviceIdentity("recv-id");
    const codes: Array<{ sender: string; receiver: string }> = [];

    for (let attempt = 0; attempt < 2; attempt++) {
      const senderStore = await FileTrustStore.open(path.join(base, `sender-${attempt}`));
      const receiverStore = await FileTrustStore.open(path.join(base, `receiver-${attempt}`));
      const { receiver, port } = await startReceiver(path.join(base, `dest-${attempt}`), {
        identity: receiverIdentity,
        trustStore: receiverStore,
        autoAccept: true,
        onPair: (info) => {
          codes[attempt]!.receiver = info.code;
          return true;
        },
      });
      codes[attempt] = { sender: "", receiver: "" };

      const session = receiver.nextSession();
      await sendTransfer({
        host: "127.0.0.1",
        port,
        identity: senderIdentity,
        trustStore: senderStore,
        deviceName: "TEST-SEND",
        onPair: (info) => {
          codes[attempt]!.sender = info.code;
          return true;
        },
        plan,
      });
      await session;
    }

    expect(codes[0]!.sender).toMatch(/^\d{6}$/);
    expect(codes[0]!.sender).toBe(codes[0]!.receiver);
    expect(codes[1]!.sender).toBe(codes[1]!.receiver);
    expect(codes[1]!.sender).not.toBe(codes[0]!.sender);
  });

  it("declining pairing blocks the transfer and writes nothing", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t7-");
    const src = path.join(base, "Blocked");
    const dest = path.join(base, "dest");
    await put(src, "secret.bin", randomBytes(2048));
    const plan = await planFor(src);

    const sender = await makeSenderState(base);
    const receiverStore = await FileTrustStore.open(path.join(base, "receiver-store"));
    const {
      receiver,
      port,
      identity: receiverIdentity,
    } = await startReceiver(dest, {
      trustStore: receiverStore,
      autoAccept: true,
      onPair: () => false,
    });
    const sessionOutcome = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(sendError).toBeInstanceOf(EtherLinkError);
    expect((sendError as EtherLinkError).code).toBe("pairing_declined");
    expect(receiveError).toBeInstanceOf(EtherLinkError);
    expect((receiveError as EtherLinkError).code).toBe("pairing_declined");
    expect(sender.trustStore.findTrusted(receiverIdentity.fingerprint)).toBeNull();
    expect(receiverStore.findTrusted(sender.identity.fingerprint)).toBeNull();
    expect(await walkFiles(dest)).toEqual([]);
  });

  it("requires pairing again when a known device ID presents a new certificate", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t8-");
    const src = path.join(base, "Repin");
    const dest = path.join(base, "dest");
    await put(src, "file.txt", "hello");
    const plan = await planFor(src);

    const sender = await makeSenderState(base);
    const receiverStore = await FileTrustStore.open(path.join(base, "receiver-store"));
    let allowPair = true;
    let receiverPairPrompts = 0;
    const { receiver, port } = await startReceiver(dest, {
      trustStore: receiverStore,
      autoAccept: true,
      onPair: () => {
        receiverPairPrompts++;
        return allowPair;
      },
    });

    // First connection pairs and transfers normally.
    const firstSession = receiver.nextSession();
    await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
    });
    await firstSession;
    expect(receiverPairPrompts).toBe(1);
    expect(await walkFiles(dest)).toEqual(["Repin/file.txt"]);

    // Same device ID, new certificate: the receiver must not trust it silently.
    allowPair = false;
    const impostorIdentity = generateDeviceIdentity("send-id");
    expect(impostorIdentity.fingerprint).not.toBe(sender.identity.fingerprint);
    const impostorStore = await FileTrustStore.open(path.join(base, "impostor-store"));
    const blockedSession = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: impostorIdentity,
      trustStore: impostorStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await blockedSession;

    expect(receiverPairPrompts).toBe(2);
    expect(sendError).toBeInstanceOf(EtherLinkError);
    expect((sendError as EtherLinkError).code).toBe("pairing_declined");
    expect(receiveError).toBeInstanceOf(EtherLinkError);
    expect((receiveError as EtherLinkError).code).toBe("pairing_declined");
    expect(receiverStore.findTrusted(impostorIdentity.fingerprint)).toBeNull();
    expect(receiverStore.findTrusted(sender.identity.fingerprint)?.fingerprint).toBe(
      sender.identity.fingerprint,
    );
    expect(await walkFiles(dest)).toEqual(["Repin/file.txt"]);
  });

  it("always accept from a device is off by default and persists after opt-in", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t9-");
    const src = path.join(base, "Always");
    const dest = path.join(base, "dest");
    await put(src, "a.txt", randomBytes(1024));
    const plan = await planFor(src);

    const sender = await makeSenderState(base);
    const receiverStore = await FileTrustStore.open(path.join(base, "receiver-store"));
    let offerPrompts = 0;
    const {
      receiver,
      port,
      identity: receiverIdentity,
    } = await startReceiver(dest, {
      trustStore: receiverStore,
      onOffer: () => {
        offerPrompts++;
        return "always_accept";
      },
    });

    const firstSession = receiver.nextSession();
    await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
    });
    await firstSession;
    expect(offerPrompts).toBe(1);
    expect(receiverStore.findTrusted(sender.identity.fingerprint)?.autoAccept).toBe(true);
    expect(sender.trustStore.findTrusted(receiverIdentity.fingerprint)?.autoAccept).toBe(false);

    const secondSession = receiver.nextSession();
    await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
    });
    await secondSession;
    expect(offerPrompts).toBe(1);
  });

  it("sender declining pairing blocks the transfer even when the receiver accepts", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-t7b-");
    const src = path.join(base, "Blocked");
    const dest = path.join(base, "dest");
    await put(src, "secret.bin", randomBytes(2048));
    const plan = await planFor(src);

    const sender = await makeSenderState(base);
    const receiverStore = await FileTrustStore.open(path.join(base, "receiver-store"));
    const {
      receiver,
      port,
      identity: receiverIdentity,
    } = await startReceiver(dest, {
      trustStore: receiverStore,
      autoAccept: true,
      onPair: () => true,
    });
    const sessionOutcome = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => false,
      plan,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(sendError).toBeInstanceOf(EtherLinkError);
    expect((sendError as EtherLinkError).code).toBe("pairing_declined");
    expect(receiveError).toBeInstanceOf(EtherLinkError);
    expect((receiveError as EtherLinkError).code).toBe("pairing_declined");
    expect(sender.trustStore.findTrusted(receiverIdentity.fingerprint)).toBeNull();
    expect(receiverStore.findTrusted(sender.identity.fingerprint)).toBeNull();
    expect(await walkFiles(dest)).toEqual([]);
  });

  it("a missing pairing prompt counts as a decline", { timeout: 30_000 }, async () => {
    const base = await makeTemp("etherlink-t7c-");
    const src = path.join(base, "NoPrompt");
    const dest = path.join(base, "dest");
    await put(src, "secret.bin", randomBytes(1024));
    const plan = await planFor(src);

    const sender = await makeSenderState(base);
    const receiverStore = await FileTrustStore.open(path.join(base, "receiver-store"));
    const {
      receiver,
      port,
      identity: receiverIdentity,
    } = await startReceiver(dest, {
      trustStore: receiverStore,
      autoAccept: true,
      onPair: () => true,
    });
    const sessionOutcome = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    // Sender has no prompt handler: it must treat that as a decline.
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      plan,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(sendError).toBeInstanceOf(EtherLinkError);
    expect((sendError as EtherLinkError).code).toBe("pairing_declined");
    expect(receiveError).toBeInstanceOf(EtherLinkError);
    expect((receiveError as EtherLinkError).code).toBe("pairing_declined");
    expect(sender.trustStore.findTrusted(receiverIdentity.fingerprint)).toBeNull();
    expect(receiverStore.findTrusted(sender.identity.fingerprint)).toBeNull();
    expect(await walkFiles(dest)).toEqual([]);
  });

  it("still pairs both sides when only one side already trusts the peer", {
    timeout: 60_000,
  }, async () => {
    for (const trustSide of ["receiver", "sender"] as const) {
      const base = await makeTemp(`etherlink-t10-${trustSide}-`);
      const src = path.join(base, "Asym");
      const dest = path.join(base, "dest");
      await put(src, "a.txt", randomBytes(1024));
      const plan = await planFor(src);

      const sender = await makeSenderState(base);
      const receiverStore = await FileTrustStore.open(path.join(base, "receiver-store"));
      let senderPrompts = 0;
      let receiverPrompts = 0;
      let senderCode = "";
      let receiverCode = "";
      const {
        receiver,
        port,
        identity: receiverIdentity,
      } = await startReceiver(dest, {
        trustStore: receiverStore,
        autoAccept: true,
        onPair: (info) => {
          receiverPrompts++;
          receiverCode = info.code;
          return true;
        },
      });

      if (trustSide === "receiver") {
        await receiverStore.trustDevice({
          deviceId: sender.identity.deviceId,
          deviceName: "TEST-SEND",
          fingerprint: sender.identity.fingerprint,
        });
      } else {
        await sender.trustStore.trustDevice({
          deviceId: receiverIdentity.deviceId,
          deviceName: "TEST-RECV",
          fingerprint: receiverIdentity.fingerprint,
        });
      }

      const firstSession = receiver.nextSession();
      const first = await sendTransfer({
        host: "127.0.0.1",
        port,
        identity: sender.identity,
        trustStore: sender.trustStore,
        deviceName: "TEST-SEND",
        onPair: (info) => {
          senderPrompts++;
          senderCode = info.code;
          return true;
        },
        plan,
      });
      const firstReceived = await firstSession;

      expect(first.filesSent).toBe(1);
      expect(firstReceived.filesVerified).toBe(1);
      expect(senderPrompts).toBe(1);
      expect(receiverPrompts).toBe(1);
      expect(senderCode).toMatch(/^\d{6}$/);
      expect(senderCode).toBe(receiverCode);
      expect(sender.trustStore.findTrusted(receiverIdentity.fingerprint)?.deviceId).toBe("recv-id");
      expect(receiverStore.findTrusted(sender.identity.fingerprint)?.deviceId).toBe("send-id");

      // Both sides are trusted now, so the next connection is silent.
      const secondSession = receiver.nextSession();
      await sendTransfer({
        host: "127.0.0.1",
        port,
        identity: sender.identity,
        trustStore: sender.trustStore,
        deviceName: "TEST-SEND",
        onPair: (info) => {
          senderPrompts++;
          senderCode = info.code;
          return true;
        },
        plan,
      });
      await secondSession;
      expect(senderPrompts).toBe(1);
      expect(receiverPrompts).toBe(1);
    }
  });

  it("reconnects after a dropped connection and resumes only the in-flight file", {
    timeout: 60_000,
  }, async () => {
    const base = await makeTemp("etherlink-reconnect-");
    const src = path.join(base, "BigFolder");
    const dest = path.join(base, "dest");
    const firstData = randomBytes(5 * 1024 * 1024);
    const secondData = randomBytes(10 * 1024 * 1024);
    const thirdData = randomBytes(1024 * 1024);
    await put(src, "1-first.bin", firstData);
    await put(src, "2-second.bin", secondData);
    await put(src, "3-third.bin", thirdData);
    const plan = await planFor(src);

    let offerPrompts = 0;
    const { receiver, port } = await startReceiver(dest, {
      onOffer: () => {
        offerPrompts++;
        return "accept";
      },
    });
    const outcomes: Array<{ ok: true; value: ReceiveSummary } | { ok: false; error: unknown }> = [];
    const collect = (async () => {
      for (let i = 0; i < 2; i++) {
        try {
          outcomes.push({ ok: true, value: await receiver.nextSession() });
        } catch (error) {
          outcomes.push({ ok: false, error });
        }
      }
    })();

    // Drop at 62% of the total, after the first file is committed and mid-second.
    const proxy = await startProxy({
      targetHost: "127.0.0.1",
      targetPort: port,
      dropAtByte: Math.floor(plan.totalBytes * 0.62),
      dropFirstConnectionOnly: true,
    });
    const sender = await makeSenderState(base);
    const reconnects: ReconnectInfo[] = [];
    const summary = await sendTransfer({
      host: proxy.host,
      port: proxy.port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
      reconnectInitialDelayMs: 50,
      reconnectMaxDelayMs: 200,
      reconnectTimeoutMs: 10_000,
      onReconnect: (info) => reconnects.push(info),
    });
    await collect;

    expect(reconnects.length).toBeGreaterThanOrEqual(1);
    expect(offerPrompts).toBe(1);
    expect(outcomes[0]?.ok).toBe(false);
    const received = outcomes[1];
    expect(received?.ok).toBe(true);
    if (received?.ok !== true) throw received?.error ?? new Error("missing session outcome");
    expect(received.value.filesVerified).toBe(3);
    expect(received.value.resumedFiles).toBe(1);
    expect(received.value.bytesVerified).toBe(plan.totalBytes);
    expect(summary.filesSent).toBe(3);
    expect(summary.filesSkipped).toBe(0);
    expect(summary.resumedFiles).toBe(1);
    expect(summary.reconnects).toBeGreaterThanOrEqual(1);

    const folder = path.join(dest, "BigFolder");
    expect(await fs.readdir(folder)).toEqual(["1-first.bin", "2-second.bin", "3-third.bin"]);
    expect(sha256(await fs.readFile(path.join(folder, "1-first.bin")))).toBe(sha256(firstData));
    expect(sha256(await fs.readFile(path.join(folder, "2-second.bin")))).toBe(sha256(secondData));
    expect(sha256(await fs.readFile(path.join(folder, "3-third.bin")))).toBe(sha256(thirdData));
    const files = await walkFiles(dest);
    expect(files.some((f) => f.endsWith(".etherlink-part"))).toBe(false);
    expect(files.some((f) => path.basename(f).startsWith(".etherlink-journal-"))).toBe(false);
  });

  it("lets the receiver cancel an active transfer and keeps completed files", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-recv-cancel-");
    const src = path.join(base, "RecvCancel");
    const dest = path.join(base, "dest");
    await put(src, "a.txt", "keep me");
    await put(src, "b.bin", randomBytes(16 * 1024 * 1024));
    const plan = await planFor(src);

    let receiverRef: Receiver | null = null;
    let cancelRequested = false;
    const activeReceiver = await startReceiver(dest, {
      autoAccept: true,
      onProgress: (progress) => {
        if (
          !cancelRequested &&
          progress.filesDone === 1 &&
          progress.currentFile?.endsWith("b.bin")
        ) {
          cancelRequested = true;
          void receiverRef?.cancelActive();
        }
      },
    });
    receiverRef = activeReceiver.receiver;
    const sessionOutcome = activeReceiver.receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sender = await makeSenderState(base);
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port: activeReceiver.port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
      reconnectTimeoutMs: 0,
      idleTimeoutMs: 10_000,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    const receiveError = await sessionOutcome;

    expect(cancelRequested).toBe(true);
    expect(sendError).toBeInstanceOf(TransferCancelledError);
    expect(receiveError).toBeInstanceOf(TransferCancelledError);
    expect((sendError as EtherLinkError).code).toBe("cancelled");
    expect((receiveError as EtherLinkError).code).toBe("cancelled");
    expect(await walkFiles(dest)).toEqual(["RecvCancel/a.txt"]);
  });

  it("holds the sleep inhibitor for the transfer and releases it at the end", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-sleep-");
    const src = path.join(base, "Sleep");
    const dest = path.join(base, "dest");
    await put(src, "a.txt", randomBytes(2048));
    const plan = await planFor(src);
    const senderEvents: string[] = [];
    const receiverEvents: string[] = [];
    const senderInhibitor = {
      inhibit: () => {
        senderEvents.push("acquire");
        return () => senderEvents.push("release");
      },
    };
    const receiverInhibitor = {
      inhibit: () => {
        receiverEvents.push("acquire");
        return () => receiverEvents.push("release");
      },
    };

    const { receiver, port } = await startReceiver(dest, {
      autoAccept: true,
      sleepInhibitor: receiverInhibitor,
    });
    const session = receiver.nextSession();
    const sender = await makeSenderState(base);
    await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
      sleepInhibitor: senderInhibitor,
    });
    await session;

    expect(senderEvents).toEqual(["acquire", "release"]);
    expect(receiverEvents).toEqual(["acquire", "release"]);
  });

  it("releases the sleep inhibitor when the transfer fails", { timeout: 30_000 }, async () => {
    const base = await makeTemp("etherlink-sleep-fail-");
    const src = path.join(base, "SleepFail");
    const dest = path.join(base, "dest");
    await put(src, "a.txt", randomBytes(1024));
    const plan = await planFor(src);
    const senderEvents: string[] = [];
    const receiverEvents: string[] = [];

    const { receiver, port } = await startReceiver(dest, {
      onOffer: () => false,
      sleepInhibitor: {
        inhibit: () => {
          receiverEvents.push("acquire");
          return () => receiverEvents.push("release");
        },
      },
    });
    const session = receiver.nextSession().then(
      () => null,
      (error: unknown) => error,
    );
    const sender = await makeSenderState(base);
    const sendError = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
      sleepInhibitor: {
        inhibit: () => {
          senderEvents.push("acquire");
          return () => senderEvents.push("release");
        },
      },
    }).then(
      () => null,
      (error: unknown) => error,
    );
    await session;

    expect(sendError).toBeInstanceOf(TransferDeclinedError);
    expect(senderEvents).toEqual(["acquire", "release"]);
    expect(receiverEvents).toEqual(["acquire", "release"]);
  });

  it("skips a file that changed after the scan and keeps sending the rest", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-changed-");
    const src = path.join(base, "Changed");
    const dest = path.join(base, "dest");
    await put(src, "a.txt", "stable a");
    const changedPath = await put(src, "b.txt", "short");
    await put(src, "c.txt", "stable c");
    const plan = await planFor(src);
    await fs.writeFile(changedPath, "changed and now much longer content");

    const { receiver, port } = await startReceiver(dest, { autoAccept: true });
    const session = receiver.nextSession();
    const sender = await makeSenderState(base);
    const summary = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
    });
    const received = await session;

    expect(summary.filesSent).toBe(2);
    expect(summary.filesSkipped).toBe(1);
    expect(summary.skipped).toEqual([{ path: "Changed/b.txt", reason: "changed_since_scan" }]);
    expect(received.filesVerified).toBe(2);
    expect(received.skippedFiles).toBe(1);
    expect(await walkFiles(dest)).toEqual(["Changed/a.txt", "Changed/c.txt"]);
  });

  it("transfers a file with a path longer than 260 characters", {
    timeout: 30_000,
  }, async () => {
    const base = await makeTemp("etherlink-longpath-");
    const src = path.join(base, "Long");
    const dest = path.join(base, "dest");
    const segments = Array.from({ length: 5 }, (_, i) => `${i}-${"a".repeat(50)}`);
    const srcDir = path.join(src, ...segments);
    await fs.mkdir(fsPath(srcDir), { recursive: true });
    await fs.writeFile(fsPath(path.join(srcDir, "deep.txt")), "deep content");
    const plan = await planFor(src);
    expect(plan.files).toHaveLength(1);
    expect(plan.files[0]!.relativePath.length).toBeGreaterThan(260);

    const { receiver, port } = await startReceiver(dest, { autoAccept: true });
    const session = receiver.nextSession();
    const sender = await makeSenderState(base);
    const summary = await sendTransfer({
      host: "127.0.0.1",
      port,
      identity: sender.identity,
      trustStore: sender.trustStore,
      deviceName: "TEST-SEND",
      onPair: () => true,
      plan,
    });
    const received = await session;

    expect(summary.filesSent).toBe(1);
    expect(received.filesVerified).toBe(1);
    const receivedPath = fsPath(path.join(dest, ...plan.files[0]!.relativePath.split("/")));
    expect(await fs.readFile(receivedPath, "utf8")).toBe("deep content");
  });
});

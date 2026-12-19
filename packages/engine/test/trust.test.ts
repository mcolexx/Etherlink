import { createHash, X509Certificate } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createSecureContext } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import {
  derivePairingCode,
  EtherLinkError,
  FileTrustStore,
  generateDeviceIdentity,
  loadOrCreateIdentity,
} from "../src/index.js";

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

describe("device identity", () => {
  it("generates a self-signed certificate whose fingerprint matches the DER bytes", () => {
    const identity = generateDeviceIdentity("device-abc");
    const cert = new X509Certificate(identity.certificatePem);
    expect(cert.subject).toContain("CN=device-abc");
    expect(cert.issuer).toContain("CN=device-abc");
    expect(identity.fingerprint).toBe(createHash("sha256").update(cert.raw).digest("hex"));
    expect(identity.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(() =>
      createSecureContext({ key: identity.privateKeyPem, cert: identity.certificatePem }),
    ).not.toThrow();
  });

  it("saves a new identity on first run and loads the same one afterwards", async () => {
    const dir = await makeTemp("etherlink-id-");
    const first = await loadOrCreateIdentity(dir);
    const second = await loadOrCreateIdentity(dir);
    expect(second.deviceId).toBe(first.deviceId);
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(second.certificatePem).toBe(first.certificatePem);
    expect(second.privateKeyPem).toBe(first.privateKeyPem);

    const otherDir = await makeTemp("etherlink-id2-");
    const other = await loadOrCreateIdentity(otherDir);
    expect(other.deviceId).not.toBe(first.deviceId);
    expect(other.fingerprint).not.toBe(first.fingerprint);
  });

  it("fails loudly on a corrupt identity file", async () => {
    const dir = await makeTemp("etherlink-id-bad-");
    await fs.writeFile(path.join(dir, "identity.json"), "{not json", "utf8");
    await expect(loadOrCreateIdentity(dir)).rejects.toMatchObject({ code: "identity_invalid" });
  });

  it("fails loudly when the identity key does not match its certificate", async () => {
    const dir = await makeTemp("etherlink-id-mismatch-");
    const first = generateDeviceIdentity("device-one");
    const second = generateDeviceIdentity("device-two");
    await fs.writeFile(
      path.join(dir, "identity.json"),
      JSON.stringify({
        version: 1,
        deviceId: first.deviceId,
        privateKeyPem: first.privateKeyPem,
        certificatePem: second.certificatePem,
        createdAt: Date.now(),
      }),
      "utf8",
    );
    await expect(loadOrCreateIdentity(dir)).rejects.toMatchObject({ code: "identity_invalid" });
  });
});

describe("pairing code", () => {
  it("derives a six-digit code from TLS exporter material and sorted fingerprints", () => {
    const a = "a".repeat(64);
    const b = "b".repeat(64);
    const exporter = {
      exportKeyingMaterial: (length: number, label: string, context: Buffer) => {
        expect(length).toBe(32);
        expect(label).toBe("EXPORTER-EtherLink-Pairing-v2");
        return createHash("sha256")
          .update("test exporter secret")
          .update(context)
          .digest()
          .subarray(0, length);
      },
    };
    const code = derivePairingCode(exporter, a, b);
    expect(code).toMatch(/^\d{6}$/);
    expect(derivePairingCode(exporter, b, a)).toBe(code);
    expect(derivePairingCode(exporter, a, a)).not.toBe(code);
  });
});

describe("FileTrustStore", () => {
  it("persists device name, trusted devices, and auto-accept settings", async () => {
    const dir = await makeTemp("etherlink-trust-");
    const fp1 = "1".repeat(64);
    const fp2 = "2".repeat(64);

    const store = await FileTrustStore.open(dir);
    expect(store.deviceName).toBeNull();
    expect(store.findTrusted(fp1)).toBeNull();
    expect(store.findByDeviceId("dev-1")).toBeNull();
    expect(store.listTrusted()).toEqual([]);

    await store.setDeviceName("  My Laptop  ");
    const trusted = await store.trustDevice({
      deviceId: "dev-1",
      deviceName: "Other Laptop",
      fingerprint: fp1.toUpperCase(),
    });
    expect(trusted.autoAccept).toBe(false);
    expect(trusted.fingerprint).toBe(fp1);
    expect(store.listTrusted()).toEqual([trusted]);
    await store.setAutoAccept("dev-1", true);

    const reopened = await FileTrustStore.open(dir);
    expect(reopened.deviceName).toBe("My Laptop");
    expect(reopened.findTrusted(fp1)).toMatchObject({
      deviceId: "dev-1",
      deviceName: "Other Laptop",
      autoAccept: true,
    });
    expect(reopened.findByDeviceId("dev-1")?.autoAccept).toBe(true);
    expect(reopened.listTrusted()).toHaveLength(1);
    expect(reopened.listTrusted()[0]?.autoAccept).toBe(true);

    // Re-pairing the same certificate keeps the auto-accept setting.
    const same = await reopened.trustDevice({
      deviceId: "dev-1",
      deviceName: "Other Laptop Renamed",
      fingerprint: fp1,
    });
    expect(same.autoAccept).toBe(true);

    // A new certificate for the same device ID resets auto-accept to off.
    const changed = await reopened.trustDevice({
      deviceId: "dev-1",
      deviceName: "Other Laptop",
      fingerprint: fp2,
    });
    expect(changed.autoAccept).toBe(false);
    expect(reopened.findTrusted(fp1)).toBeNull();
    expect(reopened.findTrusted(fp2)?.fingerprint).toBe(fp2);
    expect(reopened.listTrusted()).toHaveLength(1);
    expect(reopened.listTrusted()[0]?.fingerprint).toBe(fp2);
  });

  it("rejects unknown devices, invalid names, and corrupt settings files", async () => {
    const dir = await makeTemp("etherlink-trust-bad-");
    const store = await FileTrustStore.open(dir);
    await expect(store.setAutoAccept("missing", true)).rejects.toMatchObject({
      code: "not_trusted",
    });
    await expect(store.setDeviceName("   ")).rejects.toMatchObject({
      code: "invalid_device_name",
    });
    await expect(
      store.trustDevice({ deviceId: "dev-1", deviceName: "X", fingerprint: "not-a-fingerprint" }),
    ).rejects.toBeInstanceOf(EtherLinkError);

    const badDir = await makeTemp("etherlink-trust-corrupt-");
    await fs.writeFile(path.join(badDir, "settings.json"), '{"version":99}', "utf8");
    await expect(FileTrustStore.open(badDir)).rejects.toMatchObject({
      code: "settings_invalid",
    });
  });
});

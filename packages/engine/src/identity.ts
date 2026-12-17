import type { KeyObject } from "node:crypto";
import {
  createHash,
  createHmac,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  X509Certificate,
} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { TLSSocket } from "node:tls";
import { createSecureContext } from "node:tls";
import { EtherLinkError } from "./errors.js";
import { writeFileAtomic } from "./storage.js";

/** Per-device identity: stable device ID, private key, self-signed certificate. */
export interface DeviceIdentity {
  deviceId: string;
  certificatePem: string;
  privateKeyPem: string;
  /** Lowercase SHA-256 hex of the DER certificate. Pinned during pairing. */
  fingerprint: string;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Minimal DER encoder for a self-signed X.509 v3 certificate. Node has no
// certificate builder, so the small certificate structure is encoded here.
function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  let value = length;
  while (value > 0) {
    bytes.unshift(value & 0xff);
    value = Math.floor(value / 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function der(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSequence(...items: Buffer[]): Buffer {
  return der(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return der(0x31, Buffer.concat(items));
}

function unsignedBytes(value: number): Buffer {
  if (value === 0) return Buffer.from([0]);
  const bytes: number[] = [];
  let current = value;
  while (current > 0) {
    bytes.unshift(current & 0xff);
    current = Math.floor(current / 256);
  }
  return Buffer.from(bytes);
}

function derInteger(value: number | Buffer): Buffer {
  let bytes = typeof value === "number" ? unsignedBytes(value) : Buffer.from(value);
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  bytes = bytes.subarray(start);
  if (bytes.length === 0) bytes = Buffer.from([0]);
  if ((bytes[0]! & 0x80) !== 0) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  return der(0x02, bytes);
}

function derOid(arcs: readonly number[]): Buffer {
  const out: number[] = [arcs[0]! * 40 + arcs[1]!];
  for (const arc of arcs.slice(2)) {
    let value = arc;
    const stack: number[] = [value & 0x7f];
    value = Math.floor(value / 128);
    while (value > 0) {
      stack.push((value & 0x7f) | 0x80);
      value = Math.floor(value / 128);
    }
    out.push(...stack.reverse());
  }
  return der(0x06, Buffer.from(out));
}

function derUtf8(text: string): Buffer {
  return der(0x0c, Buffer.from(text, "utf8"));
}

function derBoolean(value: boolean): Buffer {
  return der(0x01, Buffer.from([value ? 0xff : 0x00]));
}

function derOctetString(content: Buffer): Buffer {
  return der(0x04, content);
}

function derBitString(content: Buffer, unusedBits = 0): Buffer {
  return der(0x03, Buffer.concat([Buffer.from([unusedBits]), content]));
}

function derUtcTime(date: Date): Buffer {
  const pad = (value: number) => String(value).padStart(2, "0");
  const text = `${pad(date.getUTCFullYear() % 100)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return der(0x17, Buffer.from(text, "ascii"));
}

function pemEncode(derBytes: Buffer, label: string): string {
  const lines = derBytes.toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function fingerprintFromDer(derBytes: Uint8Array): string {
  return createHash("sha256").update(derBytes).digest("hex");
}

function buildSelfSignedCertificate(
  deviceId: string,
  subjectPublicKeyInfo: Buffer,
  privateKey: KeyObject,
): Buffer {
  // ecdsa-with-SHA256
  const algorithm = derSequence(derOid([1, 2, 840, 10045, 4, 3, 2]));
  const commonName = derOid([2, 5, 4, 3]);
  const name = derSequence(derSet(derSequence(commonName, derUtf8(deviceId))));
  const notBefore = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const notAfter = new Date(notBefore.getTime() + 10 * 365 * 24 * 60 * 60 * 1000);
  const validity = derSequence(derUtcTime(notBefore), derUtcTime(notAfter));
  const serial = randomBytes(16);
  serial[serial.length - 1] = serial[serial.length - 1]! | 1;

  const extensions = der(
    0xa3,
    derSequence(
      // basicConstraints: critical, CA false
      derSequence(derOid([2, 5, 29, 19]), derBoolean(true), derOctetString(derSequence())),
      // keyUsage: critical, digitalSignature
      derSequence(
        derOid([2, 5, 29, 15]),
        derBoolean(true),
        derOctetString(derBitString(Buffer.from([0x80]), 7)),
      ),
      // extendedKeyUsage: serverAuth, clientAuth
      derSequence(
        derOid([2, 5, 29, 37]),
        derOctetString(
          derSequence(derOid([1, 3, 6, 1, 5, 5, 7, 3, 1]), derOid([1, 3, 6, 1, 5, 5, 7, 3, 2])),
        ),
      ),
    ),
  );

  const tbsCertificate = derSequence(
    der(0xa0, derInteger(2)),
    derInteger(serial),
    algorithm,
    name,
    validity,
    name,
    subjectPublicKeyInfo,
    extensions,
  );
  const signature = sign("sha256", tbsCertificate, privateKey);
  return derSequence(tbsCertificate, algorithm, derBitString(signature));
}

/** Create a fresh per-device identity with an ECDSA P-256 key and self-signed certificate. */
export function generateDeviceIdentity(deviceId = randomUUID()): DeviceIdentity {
  if (deviceId.length < 1 || deviceId.length > 128) {
    throw new Error("device id must be 1..128 characters");
  }
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const subjectPublicKeyInfo = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const certificateDer = buildSelfSignedCertificate(
    deviceId,
    subjectPublicKeyInfo,
    createPrivateKey(privateKeyPem),
  );
  return {
    deviceId,
    certificatePem: pemEncode(certificateDer, "CERTIFICATE"),
    privateKeyPem,
    fingerprint: fingerprintFromDer(certificateDer),
  };
}

/** Lowercase SHA-256 hex fingerprint of a PEM certificate. */
export function fingerprintFromCertificate(certificatePem: string): string {
  return fingerprintFromDer(new X509Certificate(certificatePem).raw);
}

/** Lowercase SHA-256 hex fingerprint of a TLS peer certificate, or null if absent. */
export function peerCertificateFingerprint(
  certificate: { raw?: Buffer | Uint8Array } | null | undefined,
): string | null {
  if (!certificate?.raw || certificate.raw.length === 0) return null;
  return fingerprintFromDer(certificate.raw);
}

export type PairingKeyExporter = Pick<TLSSocket, "exportKeyingMaterial">;

/** Derive a six-digit, per-session pairing code bound to both peer certificates. */
export function derivePairingCode(
  tlsSocket: PairingKeyExporter,
  fingerprintA: string,
  fingerprintB: string,
): string {
  const sorted = [fingerprintA.toLowerCase(), fingerprintB.toLowerCase()].sort();
  const context = Buffer.from(`etherlink-pairing-v2:${sorted[0]}:${sorted[1]}`, "utf8");
  const keyingMaterial = tlsSocket.exportKeyingMaterial(
    32,
    "EXPORTER-EtherLink-Pairing-v2",
    context,
  );
  const digest = createHmac("sha256", keyingMaterial).update(context).digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

/**
 * Load the persisted device identity from <dataDir>/identity.json, or create
 * and save a new one on first run. A corrupt or mismatched identity fails loudly.
 */
export async function loadOrCreateIdentity(dataDir: string): Promise<DeviceIdentity> {
  const filePath = path.join(dataDir, "identity.json");
  await fs.mkdir(dataDir, { recursive: true });

  let text: string;
  try {
    text = await fs.readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new EtherLinkError(
        "identity_invalid",
        `could not read identity file ${filePath}: ${errorText(err)}`,
      );
    }
    const identity = generateDeviceIdentity();
    const record = {
      version: 1,
      deviceId: identity.deviceId,
      privateKeyPem: identity.privateKeyPem,
      certificatePem: identity.certificatePem,
      createdAt: Date.now(),
    };
    await writeFileAtomic(filePath, JSON.stringify(record, null, 2));
    return identity;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new EtherLinkError("identity_invalid", `identity file is not valid JSON: ${filePath}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new EtherLinkError(
      "identity_invalid",
      `identity file has an invalid format: ${filePath}`,
    );
  }
  const data = parsed as Record<string, unknown>;
  if (
    data.version !== 1 ||
    typeof data.deviceId !== "string" ||
    data.deviceId.length < 1 ||
    data.deviceId.length > 128 ||
    typeof data.privateKeyPem !== "string" ||
    typeof data.certificatePem !== "string"
  ) {
    throw new EtherLinkError(
      "identity_invalid",
      `identity file has an unsupported format: ${filePath}`,
    );
  }

  let fingerprint: string;
  try {
    fingerprint = fingerprintFromCertificate(data.certificatePem);
    createSecureContext({ key: data.privateKeyPem, cert: data.certificatePem });
  } catch (err) {
    throw new EtherLinkError(
      "identity_invalid",
      `identity certificate or key is invalid in ${filePath}: ${errorText(err)}`,
    );
  }
  return {
    deviceId: data.deviceId,
    certificatePem: data.certificatePem,
    privateKeyPem: data.privateKeyPem,
    fingerprint,
  };
}

import fs from "node:fs/promises";
import path from "node:path";
import { EtherLinkError } from "./errors.js";
import { writeFileAtomic } from "./storage.js";

export interface TrustedDeviceRecord {
  deviceId: string;
  deviceName: string;
  fingerprint: string;
  /** Accept offers from this paired device without asking. Default false. */
  autoAccept: boolean;
  pairedAt: number;
}

export interface TrustDeviceInput {
  deviceId: string;
  deviceName: string;
  fingerprint: string;
  autoAccept?: boolean;
}

export interface TrustStore {
  readonly deviceName: string | null;
  findTrusted(fingerprint: string): TrustedDeviceRecord | null;
  findByDeviceId(deviceId: string): TrustedDeviceRecord | null;
  listTrusted(): TrustedDeviceRecord[];
  trustDevice(input: TrustDeviceInput): Promise<TrustedDeviceRecord>;
  setAutoAccept(deviceId: string, autoAccept: boolean): Promise<void>;
  setDeviceName(deviceName: string | null): Promise<void>;
}

const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function invalidSettings(filePath: string, detail: string): EtherLinkError {
  return new EtherLinkError("settings_invalid", `settings file ${filePath} is invalid: ${detail}`);
}

function parseSettings(
  text: string,
  filePath: string,
): { deviceName: string | null; devices: Map<string, TrustedDeviceRecord> } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw invalidSettings(filePath, "not valid JSON");
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw invalidSettings(filePath, "not an object");
  }
  const data = raw as Record<string, unknown>;
  if (data.version !== 1) throw invalidSettings(filePath, "unsupported version");

  const deviceName =
    data.deviceName === undefined || data.deviceName === null ? null : data.deviceName;
  if (
    deviceName !== null &&
    (typeof deviceName !== "string" || deviceName.length < 1 || deviceName.length > 255)
  ) {
    throw invalidSettings(filePath, "invalid deviceName");
  }

  const devicesRaw = data.trustedDevices;
  if (devicesRaw === null || typeof devicesRaw !== "object" || Array.isArray(devicesRaw)) {
    throw invalidSettings(filePath, "trustedDevices must be an object");
  }
  const devices = new Map<string, TrustedDeviceRecord>();
  for (const [key, value] of Object.entries(devicesRaw as Record<string, unknown>)) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw invalidSettings(filePath, `invalid trusted device ${key}`);
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record.deviceId !== "string" ||
      record.deviceId !== key ||
      typeof record.deviceName !== "string" ||
      record.deviceName.length < 1 ||
      record.deviceName.length > 255 ||
      typeof record.fingerprint !== "string" ||
      !FINGERPRINT_RE.test(record.fingerprint) ||
      typeof record.autoAccept !== "boolean" ||
      typeof record.pairedAt !== "number" ||
      !Number.isFinite(record.pairedAt)
    ) {
      throw invalidSettings(filePath, `invalid trusted device ${key}`);
    }
    devices.set(key, {
      deviceId: record.deviceId,
      deviceName: record.deviceName,
      fingerprint: record.fingerprint,
      autoAccept: record.autoAccept,
      pairedAt: record.pairedAt,
    });
  }
  return { deviceName, devices };
}

/**
 * Persisted settings and trusted-device list in <dataDir>/settings.json.
 * Trust is keyed by the certificate fingerprint; each device also has an
 * optional "always accept" setting, off by default for new devices.
 */
export class FileTrustStore implements TrustStore {
  readonly filePath: string;
  private readonly devices: Map<string, TrustedDeviceRecord>;
  private currentDeviceName: string | null;
  private writeQueue: Promise<void> = Promise.resolve();

  private constructor(
    filePath: string,
    deviceName: string | null,
    devices: Map<string, TrustedDeviceRecord>,
  ) {
    this.filePath = filePath;
    this.currentDeviceName = deviceName;
    this.devices = devices;
  }

  static async open(dataDir: string): Promise<FileTrustStore> {
    const filePath = path.join(dataDir, "settings.json");
    await fs.mkdir(dataDir, { recursive: true });
    let text: string;
    try {
      text = await fs.readFile(filePath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return new FileTrustStore(filePath, null, new Map());
      }
      throw new EtherLinkError(
        "settings_invalid",
        `could not read settings file ${filePath}: ${errorText(err)}`,
      );
    }
    const parsed = parseSettings(text, filePath);
    return new FileTrustStore(filePath, parsed.deviceName, parsed.devices);
  }

  get deviceName(): string | null {
    return this.currentDeviceName;
  }

  findTrusted(fingerprint: string): TrustedDeviceRecord | null {
    const wanted = fingerprint.toLowerCase();
    for (const record of this.devices.values()) {
      if (record.fingerprint === wanted) return { ...record };
    }
    return null;
  }

  findByDeviceId(deviceId: string): TrustedDeviceRecord | null {
    const record = this.devices.get(deviceId);
    return record ? { ...record } : null;
  }

  listTrusted(): TrustedDeviceRecord[] {
    return [...this.devices.values()]
      .map((record) => ({ ...record }))
      .sort((a, b) => b.pairedAt - a.pairedAt);
  }

  async trustDevice(input: TrustDeviceInput): Promise<TrustedDeviceRecord> {
    const fingerprint = input.fingerprint.toLowerCase();
    if (!FINGERPRINT_RE.test(fingerprint)) {
      throw new EtherLinkError("pairing_failed", "invalid certificate fingerprint");
    }
    if (input.deviceId.length < 1 || input.deviceId.length > 128) {
      throw new EtherLinkError("pairing_failed", "invalid device id");
    }
    if (input.deviceName.length < 1 || input.deviceName.length > 255) {
      throw new EtherLinkError("pairing_failed", "invalid device name");
    }
    const existing = this.devices.get(input.deviceId);
    const autoAccept =
      input.autoAccept ??
      (existing && existing.fingerprint === fingerprint ? existing.autoAccept : false);
    const record: TrustedDeviceRecord = {
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      fingerprint,
      autoAccept,
      pairedAt: Date.now(),
    };
    this.devices.set(record.deviceId, record);
    await this.persist();
    return { ...record };
  }

  async setAutoAccept(deviceId: string, autoAccept: boolean): Promise<void> {
    const existing = this.devices.get(deviceId);
    if (!existing) throw new EtherLinkError("not_trusted", `device ${deviceId} is not trusted`);
    this.devices.set(deviceId, { ...existing, autoAccept });
    await this.persist();
  }

  async setDeviceName(deviceName: string | null): Promise<void> {
    if (deviceName === null) {
      this.currentDeviceName = null;
    } else {
      const trimmed = deviceName.trim();
      if (trimmed.length < 1 || trimmed.length > 255) {
        throw new EtherLinkError("invalid_device_name", "device name must be 1..255 characters");
      }
      this.currentDeviceName = trimmed;
    }
    await this.persist();
  }

  private async persist(): Promise<void> {
    const payload = JSON.stringify(
      {
        version: 1,
        deviceName: this.currentDeviceName,
        trustedDevices: Object.fromEntries(this.devices),
      },
      null,
      2,
    );
    const write = this.writeQueue
      .catch(() => {})
      .then(() => writeFileAtomic(this.filePath, payload));
    this.writeQueue = write;
    await write;
  }
}

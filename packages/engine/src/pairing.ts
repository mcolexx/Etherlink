import type { FrameChannel } from "./channel.js";
import { readExpectedControl } from "./control.js";
import { TransferFailedError } from "./errors.js";
import { type DeviceIdentity, derivePairingCode, type PairingKeyExporter } from "./identity.js";
import type { TrustStore } from "./trust-store.js";

export interface PairingInfo {
  peerDeviceId: string;
  peerDeviceName: string;
  /** Peer certificate fingerprint (lowercase SHA-256 hex). */
  fingerprint: string;
  /** Six-digit code derived from this TLS session and both certificate fingerprints. */
  code: string;
  role: "sender" | "receiver";
}

export interface PairingParams {
  channel: FrameChannel;
  tlsSocket: PairingKeyExporter;
  identity: DeviceIdentity;
  trustStore: TrustStore;
  peer: { deviceId: string; deviceName: string; fingerprint: string };
  role: "sender" | "receiver";
  /** Ask the local user to confirm the code. Missing handler means decline. */
  onPair?: (info: PairingInfo) => boolean | Promise<boolean>;
  timeoutMs: number;
  signal?: AbortSignal;
}

/**
 * First-connection pairing: both sides display the same session-bound code,
 * ask their user to confirm, and exchange pair_result. Both must confirm
 * before either side pins the peer certificate.
 */
export async function runPairingHandshake(params: PairingParams): Promise<void> {
  const { channel, tlsSocket, identity, trustStore, peer, role, onPair, timeoutMs, signal } =
    params;
  const code = derivePairingCode(tlsSocket, identity.fingerprint, peer.fingerprint);
  let confirmed = false;
  if (onPair) {
    try {
      confirmed = Boolean(
        await onPair({
          peerDeviceId: peer.deviceId,
          peerDeviceName: peer.deviceName,
          fingerprint: peer.fingerprint,
          code,
          role,
        }),
      );
    } catch {
      confirmed = false;
    }
  }

  await channel.sendControl(
    confirmed
      ? { type: "pair_result", ok: true }
      : { type: "pair_result", ok: false, reason: "declined_by_user" },
  );

  let result: { ok: boolean; reason?: string } | null = null;
  let readError: unknown = null;
  try {
    result = await readExpectedControl(channel, "pair_result", timeoutMs, signal);
  } catch (err) {
    readError = err;
  }
  if (!confirmed) {
    throw new TransferFailedError(
      "pairing_declined",
      `pairing with ${peer.deviceName} was declined on this device`,
    );
  }
  if (readError !== null) throw readError;
  if (!result?.ok) {
    throw new TransferFailedError(
      "pairing_declined",
      `${peer.deviceName} declined pairing${result?.reason ? `: ${result.reason}` : ""}`,
    );
  }

  await trustStore.trustDevice({
    deviceId: peer.deviceId,
    deviceName: peer.deviceName,
    fingerprint: peer.fingerprint,
  });
}

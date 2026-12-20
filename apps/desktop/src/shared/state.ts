export type AppPhase =
  | "searching"
  | "found"
  | "pairing"
  | "connected"
  | "offered"
  | "transferring"
  | "reconnecting"
  | "complete"
  | "failed";

export interface LocalDeviceView {
  deviceId: string;
  deviceName: string;
  receiveDir: string;
  fingerprint: string;
}

export interface PeerView {
  deviceId: string;
  deviceName: string;
  address: string;
  interfaceIndex: number;
  transferPort: number;
  linkSpeedBps: number | null;
  linkSpeedLabel: string;
  isWired: boolean;
  trusted: boolean;
}

export interface AdapterView {
  name: string;
  interfaceIndex: number | null;
  address: string | null;
  linkSpeedBps: number | null;
  linkSpeedLabel: string;
  isWired: boolean;
  isVirtual: boolean;
}

export interface TrustedDeviceView {
  deviceId: string;
  deviceName: string;
  autoAccept: boolean;
  pairedAt: number;
}

export interface DesktopSettingsView {
  receiveDir: string;
  launchAtLogin: boolean;
  renameInvalid: boolean;
  hideOnBlur: boolean;
}

export interface RenamedFileView {
  from: string;
  to: string;
  reason: string;
}

export interface SkippedFileView {
  path: string;
  reason: string;
}

export interface SendReviewView {
  planId: string;
  sourcePath: string;
  rootName: string;
  fileCount: number;
  totalBytes: number;
  renamed: RenamedFileView[];
  skipped: SkippedFileView[];
}

export interface IncomingOfferView {
  offerId: string;
  sessionId: string;
  deviceId: string;
  deviceName: string;
  fileCount: number;
  totalBytes: number;
  topLevelName: string;
  destinationDir: string;
  destinationPath: string;
  freeBytes: number;
}

export interface PairingPromptView {
  requestId: string;
  role: "sender" | "receiver";
  code: string;
  peerDeviceId: string;
  peerDeviceName: string;
}

export interface ReconnectView {
  attempt: number | null;
  delayMs: number | null;
  error: string;
}

export interface ProgressView {
  direction: "send" | "receive";
  sessionId: string;
  peerName: string;
  currentFile: string | null;
  filesDone: number;
  totalFiles: number;
  bytesDone: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  resumedFiles: number;
  linkSpeedBps: number | null;
  reconnecting: ReconnectView | null;
}

export interface TransferSummaryView {
  direction: "send" | "receive";
  sessionId: string;
  peerName: string;
  topLevelName: string;
  filesVerified: number;
  filesSkipped: number;
  resumedFiles: number;
  reconnects: number;
  bytes: number;
  durationMs: number;
  destinationPath: string | null;
  skipped: SkippedFileView[];
}

export interface ProblemView {
  code: string;
  title: string;
  message: string;
  fix: string | null;
}

export interface AppStateSnapshot {
  phase: AppPhase;
  local: LocalDeviceView;
  peers: PeerView[];
  selectedPeerId: string | null;
  pairing: PairingPromptView | null;
  incomingOffer: IncomingOfferView | null;
  sendReview: SendReviewView | null;
  progress: ProgressView | null;
  summary: TransferSummaryView | null;
  problem: ProblemView | null;
  adapters: AdapterView[];
  trustedDevices: TrustedDeviceView[];
  settings: DesktopSettingsView;
  firewallPresent: boolean | null;
  warnings: string[];
  busy: boolean;
  protocolVersion: number;
}

/** Idle phase from discovery state. Active transfer phases override this. */
export function idlePhase(peers: readonly PeerView[], selectedPeerId: string | null): AppPhase {
  if (selectedPeerId && peers.some((peer) => peer.deviceId === selectedPeerId)) return "connected";
  if (peers.length > 0) return "found";
  return "searching";
}

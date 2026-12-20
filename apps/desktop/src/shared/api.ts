import type {
  DiagnosticsResult,
  EmptyPayload,
  OfferRespondInput,
  PairingRespondInput,
  PickInput,
  ScanPathInput,
  SelectPeerInput,
  SendBeginInput,
  SettingsUpdateInput,
  ThemeSetInput,
  TrustSetAutoAcceptInput,
} from "./ipc.js";
import type { AppStateSnapshot, SendReviewView } from "./state.js";

/** Typed bridge exposed by the preload script. The renderer has no Node access. */
export interface DesktopApi {
  getState(): Promise<AppStateSnapshot>;
  selectPeer(input: SelectPeerInput): Promise<AppStateSnapshot>;
  pick(input: PickInput): Promise<SendReviewView | null>;
  chooseFolder(input?: EmptyPayload): Promise<string | null>;
  scanPath(input: ScanPathInput): Promise<SendReviewView>;
  sendBegin(input: SendBeginInput): Promise<AppStateSnapshot>;
  cancelTransfer(input?: EmptyPayload): Promise<void>;
  offerRespond(input: OfferRespondInput): Promise<void>;
  pairingRespond(input: PairingRespondInput): Promise<void>;
  settingsUpdate(input: SettingsUpdateInput): Promise<AppStateSnapshot>;
  trustSetAutoAccept(input: TrustSetAutoAcceptInput): Promise<AppStateSnapshot>;
  revealCompleted(input?: EmptyPayload): Promise<void>;
  exportDiagnostics(input?: EmptyPayload): Promise<DiagnosticsResult>;
  clearResult(input?: EmptyPayload): Promise<AppStateSnapshot>;
  setTheme(input: ThemeSetInput): Promise<void>;
  /** Only used for dropped files; resolves a File to its local path inside preload. */
  pathForFile(file: File): string;
  onState(listener: (state: AppStateSnapshot) => void): () => void;
  onOpenSettings(listener: () => void): () => void;
}

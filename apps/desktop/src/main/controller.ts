import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import {
  type AdapterFacts,
  buildPlan,
  type DeviceIdentity,
  EtherLinkError,
  FileTrustStore,
  isLinkLocalIpv6,
  loadOrCreateIdentity,
  type OfferDecision,
  type OfferInfo,
  type PairingInfo,
  type PlatformFacts,
  type ReceiveProgress,
  Receiver,
  type ReceiveSummary,
  type SendProgress,
  type SleepInhibitor,
  scanPath as scanFilesystem,
  sendTransfer,
  type TransferPlan,
  UdpDiscoveryService,
} from "@etherlink/engine";
import {
  type AdapterInfo,
  formatLinkSpeed,
  isFirewallRulePresent,
  listAdapters,
} from "@etherlink/platform-win";
import { DEFAULT_TRANSFER_PORT, PROTOCOL_VERSION } from "@etherlink/protocol";
import type { SettingsUpdateInput } from "../shared/ipc.js";
import { problemFromError } from "../shared/problem.js";
import type {
  AdapterView,
  AppPhase,
  AppStateSnapshot,
  DesktopSettingsView,
  IncomingOfferView,
  LocalDeviceView,
  PairingPromptView,
  PeerView,
  ProblemView,
  ProgressView,
  SendReviewView,
  SkippedFileView,
  TransferSummaryView,
  TrustedDeviceView,
} from "../shared/state.js";
import { idlePhase } from "../shared/state.js";
import type { DesktopSettingsStore } from "./settings.js";

export interface ControllerDeps {
  dataDir: string;
  defaultReceiveDir: string;
  port?: number;
  settingsStore: DesktopSettingsStore;
  sleepInhibitor: SleepInhibitor;
  listAdapters?: () => Promise<AdapterInfo[]>;
  firewallCheck?: () => Promise<boolean | null>;
  setLaunchAtLogin?: (enabled: boolean) => void;
  notify?: (title: string, body: string) => void;
  onState?: (snapshot: AppStateSnapshot) => void;
  log?: (line: string) => void;
}

interface PendingPlan {
  plan: TransferPlan;
  sourcePath: string;
  review: SendReviewView;
}

interface ActiveSend {
  controller: AbortController;
  peer: PeerView;
  planId: string;
  promise: Promise<void>;
}

interface ActiveReceive {
  sessionId: string;
  peerName: string;
}

interface PendingPairing {
  resolve: (confirm: boolean) => void;
  role: "sender" | "receiver";
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function adapterView(adapter: AdapterInfo): AdapterView {
  const bare = adapter.linkLocalAddresses.find((address) => isLinkLocalIpv6(address));
  const address =
    bare && adapter.interfaceIndex !== null ? `${bare}%${adapter.interfaceIndex}` : (bare ?? null);
  return {
    name: adapter.name,
    interfaceIndex: adapter.interfaceIndex,
    address,
    linkSpeedBps: adapter.linkSpeedBps,
    linkSpeedLabel: formatLinkSpeed(adapter.linkSpeedBps),
    isWired: adapter.isWired,
    isVirtual: adapter.isVirtual,
  };
}

export class AppController {
  private readonly deps: ControllerDeps;
  private readonly port: number;
  private identity!: DeviceIdentity;
  private trustStore!: FileTrustStore;
  private deviceName = "";
  private settings: DesktopSettingsView;

  private adaptersRaw: AdapterInfo[] = [];
  private adapterViews: AdapterView[] = [];
  private adapterSignature: string | null = null;
  private discoveryAdapterSignature = "";

  private peers: PeerView[] = [];
  private selectedPeerId: string | null = null;
  private pairingPrompt: PairingPromptView | null = null;
  private incomingOffer: IncomingOfferView | null = null;
  private sendReview: SendReviewView | null = null;
  private progress: ProgressView | null = null;
  private summary: TransferSummaryView | null = null;
  private problem: ProblemView | null = null;
  private phase: AppPhase = "searching";

  private readonly pendingPlans = new Map<string, PendingPlan>();
  private readonly pendingPairings = new Map<string, PendingPairing>();
  private readonly pendingOffers = new Map<string, (decision: OfferDecision) => void>();
  private pairingCounter = 0;

  private receiver: Receiver | null = null;
  private discovery: UdpDiscoveryService | null = null;
  private boundPort = DEFAULT_TRANSFER_PORT;
  private generation = 0;
  private closed = false;

  private activeSend: ActiveSend | null = null;
  private activeReceive: ActiveReceive | null = null;
  private pendingReceivePeerName: string | null = null;
  private lastCompletedPath: string | null = null;
  private listenFailureCode: string | null = null;
  private firewallPresent: boolean | null = null;
  private warnings: string[] = [];
  private readonly logLines: string[] = [];

  private pollTimer: NodeJS.Timeout | null = null;
  private adapterTimer: NodeJS.Timeout | null = null;
  private receiveReconnectTimer: NodeJS.Timeout | null = null;

  constructor(deps: ControllerDeps) {
    this.deps = deps;
    this.port = deps.port ?? DEFAULT_TRANSFER_PORT;
    this.boundPort = this.port;
    this.settings = deps.settingsStore.values;
  }

  async initialize(): Promise<void> {
    this.identity = await loadOrCreateIdentity(this.deps.dataDir);
    this.trustStore = await FileTrustStore.open(this.deps.dataDir);
    this.deviceName = (this.trustStore.deviceName ?? os.hostname() ?? "Windows PC").slice(0, 255);
    if (this.deps.settingsStore.warning) this.addWarning(this.deps.settingsStore.warning);

    await this.loadAdapters();
    await this.startReceiverAndDiscovery();
    this.refreshNoAdapterProblem();

    this.pollTimer = setInterval(() => this.poll(), 1_000);
    this.pollTimer.unref();
    this.adapterTimer = setInterval(() => void this.pollAdapters(), 5_000);
    this.adapterTimer.unref();

    void (this.deps.firewallCheck ?? isFirewallRulePresent)().then(
      (present) => {
        this.firewallPresent = present;
        this.emit();
      },
      () => undefined,
    );

    this.emit();
  }

  getSnapshot(): AppStateSnapshot {
    return this.snapshot();
  }

  getRevealPath(): string | null {
    return this.lastCompletedPath;
  }

  selectPeer(deviceId: string): AppStateSnapshot {
    if (this.activeSend || this.activeReceive || this.pairingPrompt || this.incomingOffer) {
      throw new Error("Finish the current transfer before changing the peer.");
    }
    if (!this.peers.some((peer) => peer.deviceId === deviceId)) {
      throw new Error("That peer is no longer visible. Check the cable and try again.");
    }
    this.selectedPeerId = deviceId;
    this.emit();
    return this.snapshot();
  }

  async scanPath(inputPath: string, renameInvalid?: boolean): Promise<SendReviewView> {
    if (this.activeSend || this.activeReceive || this.pairingPrompt || this.incomingOffer) {
      throw new Error("Finish or cancel the current transfer before choosing new files.");
    }
    const sourcePath = path.resolve(inputPath);
    const scan = await scanFilesystem(sourcePath);
    const policy = renameInvalid ?? this.settings.renameInvalid;
    const plan = buildPlan(scan, { invalidNames: policy ? "rename" : "skip" });

    const skippedMap = new Map<string, SkippedFileView>();
    for (const item of plan.skipped) {
      skippedMap.set(`${item.relativePath}|${item.reason}`, {
        path: item.relativePath,
        reason: item.reason,
      });
    }
    for (const item of scan.problems) {
      if (item.kind === "invalid-name") continue;
      const reason = item.detail ? `${item.kind}:${item.detail}` : item.kind;
      skippedMap.set(`${item.relativePath}|${reason}`, {
        path: item.relativePath,
        reason,
      });
    }

    const planId = randomUUID();
    const review: SendReviewView = {
      planId,
      sourcePath,
      rootName: plan.rootName,
      fileCount: plan.files.length,
      totalBytes: plan.totalBytes,
      renamed: plan.renamed,
      skipped: [...skippedMap.values()],
    };
    this.pendingPlans.set(planId, { plan, sourcePath, review });
    if (this.pendingPlans.size > 5) {
      const oldest = this.pendingPlans.keys().next().value;
      if (oldest) this.pendingPlans.delete(oldest);
    }
    this.sendReview = review;
    this.summary = null;
    this.problem = null;
    this.progress = null;
    this.emit();
    return review;
  }

  sendBegin(planId: string): AppStateSnapshot {
    if (this.activeSend || this.activeReceive || this.pairingPrompt || this.incomingOffer) {
      throw new Error("Finish or cancel the current transfer first.");
    }
    const pending = this.pendingPlans.get(planId);
    if (!pending) throw new Error("The selected files are no longer ready. Choose them again.");
    if (pending.plan.files.length === 0) throw new Error("Nothing to send.");
    const peer = this.peers.find((item) => item.deviceId === this.selectedPeerId);
    if (!peer) {
      this.sendReview = null;
      this.problem = problemFromError({ code: "peer_not_found" }, { direction: "send" });
      this.emit();
      return this.snapshot();
    }

    const controller = new AbortController();
    const active: ActiveSend = {
      controller,
      peer,
      planId,
      promise: Promise.resolve(),
    };
    this.activeSend = active;
    this.sendReview = null;
    this.summary = null;
    this.problem = null;
    this.progress = {
      direction: "send",
      sessionId: "",
      peerName: peer.deviceName,
      currentFile: null,
      filesDone: 0,
      totalFiles: pending.plan.files.length,
      bytesDone: 0,
      totalBytes: pending.plan.totalBytes,
      speedBytesPerSec: 0,
      etaSeconds: null,
      resumedFiles: 0,
      linkSpeedBps: peer.linkSpeedBps,
      reconnecting: null,
    };
    active.promise = this.runSend(pending.plan, peer, planId, active);
    this.emit();
    return this.snapshot();
  }

  async cancelTransfer(): Promise<void> {
    for (const [id, pending] of [...this.pendingPairings.entries()]) {
      if (pending.role === "sender") {
        this.pendingPairings.delete(id);
        if (this.pairingPrompt?.requestId === id) this.pairingPrompt = null;
        pending.resolve(false);
      }
    }
    if (this.activeSend) this.activeSend.controller.abort();
    if (this.activeReceive && this.receiver) {
      const wasActive = this.receiver.hasActiveSession();
      const cancelled = await this.receiver.cancelActive().catch(() => false);
      if (cancelled && !wasActive) {
        this.clearReceiveReconnectTimer();
        this.activeReceive = null;
        this.progress = null;
        this.problem = problemFromError({ code: "cancelled", message: "cancelled by user" });
      }
    }
    this.emit();
  }

  offerRespond(sessionId: string, decision: OfferDecision): void {
    const resolver = this.pendingOffers.get(sessionId);
    if (!resolver) throw new Error("This incoming offer is no longer active.");
    resolver(decision);
  }

  pairingRespond(requestId: string, confirm: boolean): void {
    const pending = this.pendingPairings.get(requestId);
    if (!pending) return;
    this.pendingPairings.delete(requestId);
    if (this.pairingPrompt?.requestId === requestId) this.pairingPrompt = null;
    pending.resolve(confirm);
    this.emit();
  }

  async updateSettings(input: SettingsUpdateInput): Promise<AppStateSnapshot> {
    if (
      this.activeSend ||
      this.activeReceive ||
      this.pairingPrompt ||
      this.incomingOffer ||
      this.sendReview
    ) {
      throw new Error("Finish the current transfer before changing settings.");
    }
    let restart = false;
    const next = { ...this.settings };
    if (input.deviceName !== undefined && input.deviceName !== this.deviceName) {
      await this.trustStore.setDeviceName(input.deviceName);
      this.deviceName = input.deviceName;
      restart = true;
    }
    if (input.receiveDir !== undefined) {
      const resolved = path.resolve(input.receiveDir);
      if (resolved !== next.receiveDir) {
        next.receiveDir = resolved;
        restart = true;
      }
    }
    if (input.launchAtLogin !== undefined && input.launchAtLogin !== next.launchAtLogin) {
      next.launchAtLogin = input.launchAtLogin;
      this.deps.setLaunchAtLogin?.(input.launchAtLogin);
    }
    if (input.renameInvalid !== undefined) next.renameInvalid = input.renameInvalid;
    if (input.hideOnBlur !== undefined) next.hideOnBlur = input.hideOnBlur;

    const changed =
      next.receiveDir !== this.settings.receiveDir ||
      next.launchAtLogin !== this.settings.launchAtLogin ||
      next.renameInvalid !== this.settings.renameInvalid ||
      next.hideOnBlur !== this.settings.hideOnBlur;
    if (changed) {
      this.settings = await this.deps.settingsStore.update(next);
    }
    if (restart) await this.restartReceiverAndDiscovery();
    this.emit();
    return this.snapshot();
  }

  async setTrustAutoAccept(deviceId: string, autoAccept: boolean): Promise<AppStateSnapshot> {
    await this.trustStore.setAutoAccept(deviceId, autoAccept);
    this.emit();
    return this.snapshot();
  }

  clearResult(): AppStateSnapshot {
    if (this.activeSend || this.activeReceive || this.pairingPrompt || this.incomingOffer) {
      throw new Error("Finish or cancel the current transfer first.");
    }
    if (this.sendReview) {
      this.pendingPlans.delete(this.sendReview.planId);
      this.sendReview = null;
    }
    this.summary = null;
    this.problem = null;
    this.progress = null;
    this.emit();
    return this.snapshot();
  }

  diagnostics(): Record<string, unknown> {
    return {
      generatedAt: new Date().toISOString(),
      app: "EtherLink desktop",
      protocolVersion: PROTOCOL_VERSION,
      phase: this.phase,
      local: {
        deviceId: this.identity.deviceId,
        deviceName: this.deviceName,
        receiveDir: this.settings.receiveDir,
        fingerprint: this.identity.fingerprint,
      },
      settings: this.settings,
      adapters: this.adapterViews,
      peers: this.peers,
      trustedDevices: this.trustedDevices(),
      firewallPresent: this.firewallPresent,
      warnings: this.warnings,
      problem: this.problem,
      logTail: this.logLines.slice(-200),
    };
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.generation++;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.adapterTimer) {
      clearInterval(this.adapterTimer);
      this.adapterTimer = null;
    }
    this.clearReceiveReconnectTimer();
    for (const [sessionId, resolver] of [...this.pendingOffers.entries()]) {
      this.pendingOffers.delete(sessionId);
      try {
        resolver("decline");
      } catch {
        // ignore
      }
    }
    for (const [id, pending] of [...this.pendingPairings.entries()]) {
      this.pendingPairings.delete(id);
      try {
        pending.resolve(false);
      } catch {
        // ignore
      }
    }
    this.pairingPrompt = null;
    this.incomingOffer = null;
    const send = this.activeSend;
    send?.controller.abort();
    const discovery = this.discovery;
    this.discovery = null;
    if (discovery) await discovery.stop().catch(() => {});
    const receiver = this.receiver;
    this.receiver = null;
    if (receiver) await receiver.close().catch(() => {});
    if (send) {
      await Promise.race([
        send.promise,
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2_000);
          timer.unref();
        }),
      ]);
    }
    this.activeSend = null;
    this.activeReceive = null;
  }

  private snapshot(): AppStateSnapshot {
    const local: LocalDeviceView = {
      deviceId: this.identity.deviceId,
      deviceName: this.deviceName,
      receiveDir: this.settings.receiveDir,
      fingerprint: this.identity.fingerprint,
    };
    return {
      phase: this.phase,
      local,
      peers: this.peers.map((peer) => ({ ...peer })),
      selectedPeerId: this.selectedPeerId,
      pairing: this.pairingPrompt ? { ...this.pairingPrompt } : null,
      incomingOffer: this.incomingOffer ? { ...this.incomingOffer } : null,
      sendReview: this.sendReview
        ? {
            ...this.sendReview,
            renamed: this.sendReview.renamed.map((item) => ({ ...item })),
            skipped: this.sendReview.skipped.map((item) => ({ ...item })),
          }
        : null,
      progress: this.progress
        ? {
            ...this.progress,
            reconnecting: this.progress.reconnecting ? { ...this.progress.reconnecting } : null,
          }
        : null,
      summary: this.summary
        ? { ...this.summary, skipped: this.summary.skipped.map((item) => ({ ...item })) }
        : null,
      problem: this.problem ? { ...this.problem } : null,
      adapters: this.adapterViews.map((adapter) => ({ ...adapter })),
      trustedDevices: this.trustedDevices(),
      settings: { ...this.settings },
      firewallPresent: this.firewallPresent,
      warnings: [...this.warnings],
      busy: Boolean(
        this.activeSend || this.activeReceive || this.pairingPrompt || this.incomingOffer,
      ),
      protocolVersion: PROTOCOL_VERSION,
    };
  }

  private trustedDevices(): TrustedDeviceView[] {
    return this.trustStore.listTrusted().map((record) => ({
      deviceId: record.deviceId,
      deviceName: record.deviceName,
      autoAccept: record.autoAccept,
      pairedAt: record.pairedAt,
    }));
  }

  private computePhase(): AppPhase {
    if (this.pairingPrompt) return "pairing";
    if (this.incomingOffer || this.sendReview) return "offered";
    if (this.summary) return "complete";
    if (this.activeSend || this.activeReceive) {
      return this.progress?.reconnecting ? "reconnecting" : "transferring";
    }
    if (this.problem) return "failed";
    return idlePhase(this.peers, this.selectedPeerId);
  }

  private emit(): void {
    this.phase = this.computePhase();
    if (this.closed) return;
    const snapshot = this.snapshot();
    try {
      this.deps.onState?.(snapshot);
    } catch (err) {
      this.log(`state listener failed: ${errorText(err)}`);
    }
  }

  private log(line: string): void {
    const stamped = `${new Date().toISOString()} ${line}`;
    this.logLines.push(stamped);
    if (this.logLines.length > 400) this.logLines.shift();
    this.deps.log?.(line);
  }

  private addWarning(message: string): void {
    if (!message) return;
    if (this.warnings.includes(message)) return;
    this.warnings.push(message);
    if (this.warnings.length > 20) this.warnings.shift();
  }

  private notify(title: string, body: string): void {
    try {
      this.deps.notify?.(title, body);
    } catch {
      // notifications are best effort
    }
  }

  private usableSignature(): string {
    return JSON.stringify(
      selectDiscoveryAdaptersFor(this.adaptersRaw).map((adapter) => ({
        name: adapter.name,
        interfaceIndex: adapter.interfaceIndex,
        linkLocalAddresses: [...adapter.linkLocalAddresses].sort(),
      })),
    );
  }

  private async loadAdapters(): Promise<boolean> {
    let next: AdapterInfo[];
    try {
      next = await (this.deps.listAdapters ?? listAdapters)();
    } catch (err) {
      this.addWarning(`Could not list network adapters: ${errorText(err)}`);
      return false;
    }
    const signature = JSON.stringify(
      next.map((adapter) => ({
        name: adapter.name,
        interfaceIndex: adapter.interfaceIndex,
        linkSpeedBps: adapter.linkSpeedBps,
        isWired: adapter.isWired,
        isVirtual: adapter.isVirtual,
        linkLocalAddresses: adapter.linkLocalAddresses,
      })),
    );
    if (signature === this.adapterSignature) return false;
    this.adapterSignature = signature;
    this.adaptersRaw = next;
    this.adapterViews = next.map(adapterView);
    return true;
  }

  private async pollAdapters(): Promise<void> {
    if (this.closed) return;
    const changed = await this.loadAdapters();
    if (this.closed) return;
    if (!changed) return;
    const nextDiscoverySignature = this.usableSignature();
    const discoveryChanged = nextDiscoverySignature !== this.discoveryAdapterSignature;
    if (discoveryChanged) {
      await this.restartDiscovery();
    }
    this.refreshNoAdapterProblem();
    this.refreshPeers(false);
    this.emit();
  }

  private refreshNoAdapterProblem(): void {
    const usable = selectDiscoveryAdaptersFor(this.adaptersRaw);
    const idle =
      !this.activeSend &&
      !this.activeReceive &&
      !this.pairingPrompt &&
      !this.incomingOffer &&
      !this.sendReview &&
      !this.summary;
    if (usable.length === 0) {
      if (idle && (!this.problem || this.problem.code === "no_adapter")) {
        this.problem = problemFromError({
          code: "no_adapter",
          message: "No wired Ethernet adapter.",
        });
      }
    } else if (this.problem?.code === "no_adapter") {
      this.problem = null;
    }
  }

  private poll(): void {
    if (this.closed) return;
    this.refreshPeers(true);
  }

  private refreshPeers(shouldEmit: boolean): void {
    let infos: ReturnType<UdpDiscoveryService["peers"]> = [];
    try {
      infos = this.discovery?.peers() ?? [];
    } catch {
      infos = [];
    }
    const views: PeerView[] = infos
      .map((peer) => {
        const adapter = this.adaptersRaw.find(
          (item) => item.interfaceIndex === peer.interfaceIndex,
        );
        const speed = adapter?.linkSpeedBps ?? null;
        return {
          deviceId: peer.deviceId,
          deviceName: peer.deviceName,
          address: peer.address,
          interfaceIndex: peer.interfaceIndex,
          transferPort: peer.transferPort,
          linkSpeedBps: speed,
          linkSpeedLabel: formatLinkSpeed(speed),
          isWired: adapter?.isWired ?? true,
          trusted: this.trustStore?.findByDeviceId(peer.deviceId) != null,
        };
      })
      .sort(
        (a, b) => Number(b.isWired) - Number(a.isWired) || a.deviceName.localeCompare(b.deviceName),
      );

    const changed = JSON.stringify(views) !== JSON.stringify(this.peers);
    this.peers = views;

    const locked = Boolean(
      this.activeSend || this.activeReceive || this.pairingPrompt || this.incomingOffer,
    );
    let selectionChanged = false;
    if (!locked) {
      if (this.selectedPeerId && !views.some((peer) => peer.deviceId === this.selectedPeerId)) {
        this.selectedPeerId = null;
        selectionChanged = true;
      }
      if (!this.selectedPeerId && views.length > 0) {
        this.selectedPeerId = views[0]!.deviceId;
        selectionChanged = true;
      }
    }
    if (shouldEmit && (changed || selectionChanged)) this.emit();
  }

  private async startReceiverAndDiscovery(): Promise<void> {
    const generation = ++this.generation;
    this.boundPort = this.port;
    let receiver: Receiver | null = null;
    try {
      receiver = new Receiver({
        host: "::",
        port: this.port,
        receiveDir: this.settings.receiveDir,
        identity: this.identity,
        deviceName: this.deviceName,
        trustStore: this.trustStore,
        sleepInhibitor: this.deps.sleepInhibitor,
        onPair: (info) => this.askPairing(info),
        onOffer: (offer) => this.handleOffer(offer),
        onProgress: (progress) => this.handleReceiveProgress(progress),
      });
      const address = await receiver.listen();
      this.receiver = receiver;
      this.boundPort = address.port;
      if (this.listenFailureCode && this.problem?.code === this.listenFailureCode) {
        this.problem = null;
      }
      this.listenFailureCode = null;
    } catch (err) {
      if (receiver) await receiver.close().catch(() => {});
      this.receiver = null;
      const code = (err as NodeJS.ErrnoException).code;
      const problemCode = code === "EADDRINUSE" ? "port_in_use" : (code ?? "listen_failed");
      this.listenFailureCode = problemCode;
      this.problem = problemFromError({ code: problemCode, message: errorText(err) });
      this.log(`receiver listen failed: ${errorText(err)}`);
    }
    await this.startDiscovery();
    if (this.receiver) void this.runReceiveLoop(this.receiver, generation);
    this.emit();
  }

  private async startDiscovery(): Promise<void> {
    const old = this.discovery;
    if (old) {
      this.discovery = null;
      await old.stop().catch(() => {});
    }
    if (this.closed) return;
    this.warnings = [];
    this.discoveryAdapterSignature = this.usableSignature();
    const platform: PlatformFacts = {
      listAdapters: async (): Promise<AdapterFacts[]> => this.adaptersRaw,
    };
    const discovery = new UdpDiscoveryService({
      platform,
      deviceId: this.identity.deviceId,
      deviceName: this.deviceName,
      protocolVersion: PROTOCOL_VERSION,
      transferPort: this.boundPort,
      announce: this.receiver !== null,
      onWarning: (message) => this.addWarning(message),
    });
    this.discovery = discovery;
    try {
      await discovery.start();
    } catch (err) {
      this.addWarning(`Discovery could not start: ${errorText(err)}`);
    }
    this.refreshPeers(false);
  }

  private async restartDiscovery(): Promise<void> {
    await this.startDiscovery();
    if (!this.closed) this.emit();
  }

  private async restartReceiverAndDiscovery(): Promise<void> {
    this.generation++;
    this.clearReceiveReconnectTimer();
    const oldDiscovery = this.discovery;
    this.discovery = null;
    if (oldDiscovery) await oldDiscovery.stop().catch(() => {});
    const oldReceiver = this.receiver;
    this.receiver = null;
    if (oldReceiver) await oldReceiver.close().catch(() => {});
    if (this.closed) return;
    await this.startReceiverAndDiscovery();
  }

  private askPairing(info: PairingInfo): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    if (this.pairingPrompt) {
      this.addWarning("Another pairing prompt is already open; a second one was declined.");
      return Promise.resolve(false);
    }
    const requestId = `pair-${++this.pairingCounter}`;
    return new Promise<boolean>((resolve) => {
      this.pendingPairings.set(requestId, { resolve, role: info.role });
      this.pairingPrompt = {
        requestId,
        role: info.role,
        code: info.code,
        peerDeviceId: info.peerDeviceId,
        peerDeviceName: info.peerDeviceName,
      };
      this.emit();
      this.notify(
        "Pairing code",
        `Code ${info.code}. Check that it matches on ${info.peerDeviceName}.`,
      );
    });
  }

  private handleOffer(offer: OfferInfo): Promise<OfferDecision> {
    if (this.closed) return Promise.resolve("decline");
    if (this.activeSend || this.activeReceive || this.incomingOffer || this.sendReview) {
      this.addWarning(
        `Declined incoming transfer from ${offer.deviceName} because another transfer is active.`,
      );
      return Promise.resolve("decline");
    }
    this.summary = null;
    this.problem = null;
    this.progress = null;
    this.incomingOffer = {
      offerId: offer.sessionId,
      sessionId: offer.sessionId,
      deviceId: offer.deviceId,
      deviceName: offer.deviceName,
      fileCount: offer.fileCount,
      totalBytes: offer.totalBytes,
      topLevelName: offer.topLevelName,
      destinationDir: offer.destinationDir,
      destinationPath: path.join(offer.destinationDir, offer.topLevelName),
      freeBytes: offer.freeBytes,
    };
    this.emit();
    this.notify("Incoming transfer", `${offer.deviceName} wants to send ${offer.fileCount} files.`);

    return new Promise<OfferDecision>((resolvePromise) => {
      const answer = (decision: OfferDecision): void => {
        if (!this.pendingOffers.has(offer.sessionId)) return;
        this.pendingOffers.delete(offer.sessionId);
        if (this.incomingOffer?.sessionId === offer.sessionId) this.incomingOffer = null;
        if (decision === "accept" || decision === "always_accept") {
          this.pendingReceivePeerName = offer.deviceName;
          this.activeReceive = { sessionId: offer.sessionId, peerName: offer.deviceName };
          this.progress = {
            direction: "receive",
            sessionId: offer.sessionId,
            peerName: offer.deviceName,
            currentFile: null,
            filesDone: 0,
            totalFiles: offer.fileCount,
            bytesDone: 0,
            totalBytes: offer.totalBytes,
            speedBytesPerSec: 0,
            etaSeconds: null,
            resumedFiles: 0,
            linkSpeedBps: this.linkSpeedForPeerName(offer.deviceName),
            reconnecting: null,
          };
        }
        resolvePromise(decision);
        this.emit();
      };
      this.pendingOffers.set(offer.sessionId, answer);
    });
  }

  private handleReceiveProgress(progress: ReceiveProgress): void {
    if (this.closed) return;
    this.clearReceiveReconnectTimer();
    const peerName =
      this.activeReceive?.peerName ??
      this.pendingReceivePeerName ??
      this.incomingOffer?.deviceName ??
      this.peers[0]?.deviceName ??
      "the other laptop";
    if (!this.activeReceive) {
      this.activeReceive = { sessionId: progress.sessionId, peerName };
    } else {
      this.activeReceive.sessionId = progress.sessionId;
    }
    this.summary = null;
    this.problem = null;
    this.progress = {
      direction: "receive",
      sessionId: progress.sessionId,
      peerName,
      currentFile: progress.currentFile,
      filesDone: progress.filesDone,
      totalFiles: progress.totalFiles,
      bytesDone: progress.bytesDone,
      totalBytes: progress.totalBytes,
      speedBytesPerSec: progress.speedBytesPerSec,
      etaSeconds: progress.etaSeconds,
      resumedFiles: progress.resumedFiles,
      linkSpeedBps: this.linkSpeedForPeerName(peerName),
      reconnecting: null,
    };
    this.emit();
  }

  private linkSpeedForPeerName(peerName: string): number | null {
    const peer =
      this.peers.find((item) => item.deviceName === peerName) ??
      this.peers.find((item) => item.deviceId === this.selectedPeerId) ??
      this.peers[0];
    if (peer) return peer.linkSpeedBps;
    return (
      this.adaptersRaw.find((adapter) => adapter.isWired && !adapter.isVirtual)?.linkSpeedBps ??
      null
    );
  }

  private clearReceiveReconnectTimer(): void {
    if (this.receiveReconnectTimer) {
      clearTimeout(this.receiveReconnectTimer);
      this.receiveReconnectTimer = null;
    }
  }

  private scheduleReceiveReconnectTimeout(generation: number): void {
    this.clearReceiveReconnectTimer();
    this.receiveReconnectTimer = setTimeout(() => {
      this.receiveReconnectTimer = null;
      if (this.closed || generation !== this.generation) return;
      if (!this.activeReceive || !this.progress?.reconnecting) return;
      const peerName = this.activeReceive.peerName;
      this.activeReceive = null;
      this.progress = null;
      this.problem = problemFromError(
        { code: "connection_closed", message: "The sender did not reconnect within 2 minutes." },
        { direction: "receive", peerName },
      );
      this.emit();
    }, 125_000);
    this.receiveReconnectTimer.unref();
  }

  private async runReceiveLoop(receiver: Receiver, generation: number): Promise<void> {
    for (;;) {
      let summary: ReceiveSummary;
      try {
        summary = await receiver.nextSession();
      } catch (err) {
        if (this.closed || generation !== this.generation) return;
        const code = err instanceof EtherLinkError ? err.code : "unknown";
        if (code === "closed") return;
        if (code === "declined") {
          this.incomingOffer = null;
          this.progress = null;
          this.activeReceive = null;
          this.pendingReceivePeerName = null;
          this.emit();
          continue;
        }
        if (code === "connection_closed" || code === "idle_timeout") {
          if (this.activeReceive) {
            const peerName = this.activeReceive.peerName;
            if (this.progress) {
              this.progress = {
                ...this.progress,
                reconnecting: { attempt: null, delayMs: null, error: errorText(err) },
              };
            }
            this.scheduleReceiveReconnectTimeout(generation);
            this.log(`receiving connection lost (${peerName}); waiting for reconnect`);
            this.emit();
            continue;
          }
          this.emit();
          continue;
        }
        this.clearReceiveReconnectTimer();
        const peerName =
          this.activeReceive?.peerName ?? this.pendingReceivePeerName ?? "the other laptop";
        this.activeReceive = null;
        this.progress = null;
        this.incomingOffer = null;
        this.pendingReceivePeerName = null;
        this.summary = null;
        this.problem = problemFromError(err, { direction: "receive", peerName });
        this.log(`receiving failed [${code}]: ${errorText(err)}`);
        this.emit();
        continue;
      }

      if (this.closed || generation !== this.generation) return;
      this.clearReceiveReconnectTimer();
      const peerName =
        summary.deviceName ||
        this.activeReceive?.peerName ||
        this.pendingReceivePeerName ||
        "the other laptop";
      const destinationPath = path.join(summary.destinationDir, summary.topLevelName);
      this.lastCompletedPath = destinationPath;
      this.activeReceive = null;
      this.incomingOffer = null;
      this.sendReview = null;
      this.pendingReceivePeerName = null;
      this.progress = null;
      this.problem = null;
      this.summary = {
        direction: "receive",
        sessionId: summary.sessionId,
        peerName,
        topLevelName: summary.topLevelName,
        filesVerified: summary.filesVerified,
        filesSkipped: summary.skippedFiles,
        resumedFiles: summary.resumedFiles,
        reconnects: 0,
        bytes: summary.bytesVerified,
        durationMs: summary.durationMs,
        destinationPath,
        skipped: [],
      };
      this.log(
        `received ${summary.filesVerified} files (${summary.bytesVerified} bytes) from ${peerName}`,
      );
      this.emit();
      this.notify("Transfer complete", `All files from ${peerName} are verified.`);
    }
  }

  private async runSend(
    plan: TransferPlan,
    peer: PeerView,
    planId: string,
    active: ActiveSend,
  ): Promise<void> {
    try {
      const summary = await sendTransfer({
        host: peer.address,
        port: peer.transferPort,
        identity: this.identity,
        deviceName: this.deviceName,
        trustStore: this.trustStore,
        sleepInhibitor: this.deps.sleepInhibitor,
        plan,
        signal: active.controller.signal,
        onPair: (info) => this.askPairing(info),
        onReconnect: (info) => {
          if (this.closed || this.activeSend !== active) return;
          const base = this.progress ?? {
            direction: "send" as const,
            sessionId: "",
            peerName: peer.deviceName,
            currentFile: null,
            filesDone: 0,
            totalFiles: plan.files.length,
            bytesDone: 0,
            totalBytes: plan.totalBytes,
            speedBytesPerSec: 0,
            etaSeconds: null,
            resumedFiles: 0,
            linkSpeedBps: peer.linkSpeedBps,
            reconnecting: null,
          };
          this.progress = {
            ...base,
            reconnecting: {
              attempt: info.attempt,
              delayMs: info.delayMs,
              error: info.error,
            },
          };
          this.log(
            `send connection lost (${info.error}); retry ${info.attempt} in ${info.delayMs} ms`,
          );
          this.emit();
        },
        onProgress: (progress: SendProgress) => {
          if (this.closed || this.activeSend !== active) return;
          this.progress = {
            direction: "send",
            sessionId: progress.sessionId,
            peerName: peer.deviceName,
            currentFile: progress.currentFile,
            filesDone: progress.filesDone,
            totalFiles: progress.totalFiles,
            bytesDone: progress.bytesDone,
            totalBytes: progress.totalBytes,
            speedBytesPerSec: progress.speedBytesPerSec,
            etaSeconds: progress.etaSeconds,
            resumedFiles: progress.resumedFiles,
            linkSpeedBps: peer.linkSpeedBps,
            reconnecting: null,
          };
          this.emit();
        },
      });
      if (this.closed || this.activeSend !== active) return;
      this.activeSend = null;
      this.progress = null;
      this.problem = null;
      this.summary = {
        direction: "send",
        sessionId: summary.sessionId,
        peerName: peer.deviceName,
        topLevelName: summary.topLevelName,
        filesVerified: summary.filesSent,
        filesSkipped: summary.filesSkipped,
        resumedFiles: summary.resumedFiles,
        reconnects: summary.reconnects,
        bytes: summary.bytesSent,
        durationMs: summary.durationMs,
        destinationPath: null,
        skipped: summary.skipped.map((item) => ({ path: item.path, reason: item.reason })),
      };
      this.log(
        `sent ${summary.filesSent} files (${summary.bytesSent} bytes) to ${peer.deviceName}; all verified`,
      );
      this.emit();
      this.notify("Transfer complete", `All files sent to ${peer.deviceName} are verified.`);
    } catch (err) {
      if (this.closed || this.activeSend !== active) return;
      this.activeSend = null;
      this.progress = null;
      this.summary = null;
      this.problem = problemFromError(err, { direction: "send", peerName: peer.deviceName });
      this.log(`send failed: ${errorText(err)}`);
      this.emit();
    } finally {
      this.pendingPlans.delete(planId);
    }
  }
}

// Kept local so the controller only uses read-only adapter facts.
function selectDiscoveryAdaptersFor(adapters: readonly AdapterInfo[]): AdapterFacts[] {
  const usable: AdapterFacts[] = [];
  for (const adapter of adapters) {
    if (adapter.isVirtual) continue;
    if (typeof adapter.interfaceIndex !== "number" || adapter.interfaceIndex <= 0) continue;
    if (!adapter.linkLocalAddresses.some((address) => isLinkLocalIpv6(address))) continue;
    usable.push(adapter);
  }
  return usable;
}

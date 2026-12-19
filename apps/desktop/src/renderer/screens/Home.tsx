import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import type { AppStateSnapshot, PeerView } from "../../shared/state.js";
import { runAction, useUi } from "../store.js";
import {
  Button,
  CableIcon,
  CheckIcon,
  FileIcon,
  FolderIcon,
  GlassCard,
  LaptopIcon,
  Pill,
  ShieldIcon,
} from "../ui.js";

function PeerCard({ peer, connected }: { peer: PeerView | null; connected: boolean }) {
  if (!peer) {
    return (
      <GlassCard className="flex min-h-[212px] flex-col items-center justify-center p-6 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-black/[0.04] text-subtle">
          <LaptopIcon className="h-7 w-7" />
        </div>
        <p className="text-[15px] font-semibold text-ink">Waiting for a peer</p>
        <p className="mt-1 max-w-[220px] text-sm leading-relaxed text-muted">
          Open EtherLink on the other laptop and plug in the Ethernet cable.
        </p>
      </GlassCard>
    );
  }

  const slow = peer.linkSpeedBps !== null && peer.linkSpeedBps <= 100_000_000;

  return (
    <GlassCard
      className={`flex min-h-[212px] flex-col justify-between p-6 transition-colors ${
        connected ? "ring-1 ring-good/20" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 text-accent-strong">
          <LaptopIcon className="h-7 w-7" />
        </div>
        {peer.trusted ? (
          <Pill tone="good">
            <ShieldIcon className="h-3.5 w-3.5" />
            Paired
          </Pill>
        ) : (
          <Pill tone="warn">New device</Pill>
        )}
      </div>
      <div className="mt-4">
        <p className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">
          Other laptop
        </p>
        <p
          className="mt-1 truncate text-xl font-semibold tracking-tight text-ink"
          title={peer.deviceName}
        >
          {peer.deviceName}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm text-muted">
            <CableIcon className="h-4 w-4" />
            {peer.linkSpeedLabel}
          </span>
          {slow && <Pill tone="warn">Slow link</Pill>}
        </div>
      </div>
    </GlassCard>
  );
}

function ConnectionLine({ connected, searching }: { connected: boolean; searching: boolean }) {
  return (
    <div className="relative flex min-h-[80px] items-center justify-center md:min-h-[212px]">
      <div className="absolute inset-x-0 top-1/2 hidden h-px -translate-y-1/2 bg-line/80 md:block" />
      {connected ? (
        <>
          <motion.div
            className="absolute inset-x-0 top-1/2 hidden h-[3px] -translate-y-1/2 rounded-full bg-gradient-to-r from-accent/20 via-good to-accent/20 md:block"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            style={{ originX: 0 }}
          />
          <motion.div
            className="relative z-10 flex h-11 w-11 items-center justify-center rounded-full border border-good/25 bg-white text-good shadow-[0_8px_20px_rgba(20,122,54,0.16)]"
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 260, damping: 20 }}
          >
            <CheckIcon className="h-5 w-5" />
          </motion.div>
        </>
      ) : searching ? (
        <>
          <motion.div
            className="absolute inset-x-0 top-1/2 hidden h-[2px] -translate-y-1/2 overflow-hidden md:block"
            aria-hidden="true"
          >
            <motion.div
              className="h-full w-28 rounded-full bg-gradient-to-r from-transparent via-accent/70 to-transparent"
              initial={{ x: "-120%" }}
              animate={{ x: "520%" }}
              transition={{ duration: 1.7, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
            />
          </motion.div>
          <div className="relative z-10 flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white text-muted shadow-sm">
            <motion.span
              className="h-2.5 w-2.5 rounded-full bg-accent"
              animate={{ scale: [1, 1.35, 1], opacity: [0.55, 1, 0.55] }}
              transition={{ duration: 1.4, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
            />
          </div>
        </>
      ) : (
        <div className="relative z-10 flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white text-muted shadow-sm">
          <CableIcon className="h-5 w-5" />
        </div>
      )}
    </div>
  );
}

export function HomeScreen({ state }: { state: AppStateSnapshot }) {
  const [dragging, setDragging] = useState(false);
  const detailsOpen = useUi((store) => store.detailsOpen);
  const toggleDetails = useUi((store) => store.toggleDetails);
  const showToast = useUi((store) => store.showToast);

  const selected =
    state.peers.find((peer) => peer.deviceId === state.selectedPeerId) ?? state.peers[0] ?? null;
  const connected = selected !== null && selected.deviceId === state.selectedPeerId;
  const searching = selected === null;
  const wiredAdapters = state.adapters.filter((adapter) => !adapter.isVirtual);
  const hasAdapter = wiredAdapters.length > 0;
  const slow = selected?.linkSpeedBps != null && selected.linkSpeedBps <= 100_000_000;

  const choose = async (kind: "file" | "folder"): Promise<void> => {
    await runAction(() => window.etherlink.pick({ kind }));
  };

  useEffect(() => {
    const hasFiles = (event: globalThis.DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");

    const onDragOver = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = selected ? "copy" : "none";
      if (selected) setDragging(true);
    };

    const onDragLeave = (event: globalThis.DragEvent): void => {
      if (event.relatedTarget === null) setDragging(false);
    };

    const onDrop = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      if (!selected) {
        showToast("Wait for the other laptop to connect first.");
        return;
      }
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0) return;
      if (files.length > 1) {
        showToast("Drop one file or one folder at a time.");
        return;
      }
      let localPath = "";
      try {
        localPath = window.etherlink.pathForFile(files[0]!);
      } catch {
        localPath = "";
      }
      if (!localPath) {
        showToast("Could not read the dropped item. Use Send files or Send folder instead.");
        return;
      }
      void runAction(() => window.etherlink.scanPath({ path: localPath }));
    };

    const onDragEnd = (): void => setDragging(false);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", onDragEnd);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", onDragEnd);
    };
  }, [selected, showToast]);

  return (
    <div className="mx-auto w-full max-w-5xl px-8 pt-8 pb-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div aria-live="polite">
          <h1 className="text-[34px] leading-tight font-semibold tracking-tight text-ink">
            {connected
              ? `Connected to ${selected.deviceName}`
              : searching
                ? "Looking for the other laptop"
                : "Choose a laptop"}
          </h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
            {connected
              ? "Encrypted with TLS 1.3. Nothing lands on a disk without acceptance."
              : "Plug in the Ethernet cable. EtherLink finds the other laptop on its own."}
          </p>
        </div>
        {selected && (
          <div className="flex items-center gap-2">
            <Pill tone={connected ? "good" : "info"}>
              <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-good" : "bg-accent"}`} />
              {connected ? "Connected" : "Found"}
            </Pill>
            <Pill
              tone={
                selected.linkSpeedBps !== null && selected.linkSpeedBps <= 100_000_000
                  ? "warn"
                  : "neutral"
              }
            >
              {selected.linkSpeedLabel}
            </Pill>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-[minmax(0,1fr)_112px_minmax(0,1fr)]">
        <GlassCard className="flex min-h-[212px] flex-col justify-between p-6">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 text-accent-strong">
            <LaptopIcon className="h-7 w-7" />
          </div>
          <div className="mt-4">
            <p className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">
              This laptop
            </p>
            <p
              className="mt-1 truncate text-xl font-semibold tracking-tight text-ink"
              title={state.local.deviceName}
            >
              {state.local.deviceName}
            </p>
            <p className="mt-2 text-sm text-muted">Ready to receive</p>
          </div>
        </GlassCard>

        <ConnectionLine connected={connected} searching={searching} />

        <PeerCard peer={selected} connected={connected} />
      </div>

      {state.peers.length > 1 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-muted">Send to:</span>
          {state.peers.map((peer) => {
            const active = peer.deviceId === state.selectedPeerId;
            return (
              <button
                key={peer.deviceId}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  void runAction(() => window.etherlink.selectPeer({ deviceId: peer.deviceId }));
                }}
                className={`min-h-11 cursor-pointer rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? "border-accent bg-accent text-white"
                    : "border-line bg-white/80 text-ink hover:bg-white"
                }`}
              >
                {peer.deviceName} · {peer.linkSpeedLabel}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={toggleDetails}
          aria-expanded={detailsOpen}
          className="min-h-11 cursor-pointer rounded-full px-3 text-sm font-medium text-accent hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {detailsOpen ? "Hide details" : "Show details"}
        </button>
        {!hasAdapter && (
          <span className="text-sm font-medium text-warn">
            No wired Ethernet adapter found. Plug in the cable.
          </span>
        )}
      </div>

      {detailsOpen && (
        <GlassCard className="mt-2 grid gap-4 p-5 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold tracking-wide text-subtle uppercase">This device</p>
            <dl className="mt-2 space-y-1.5 text-muted">
              <div className="flex justify-between gap-3">
                <dt>Device ID</dt>
                <dd className="truncate font-mono text-xs text-ink" title={state.local.deviceId}>
                  {state.local.deviceId}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Receive folder</dt>
                <dd className="truncate text-ink" title={state.local.receiveDir}>
                  {state.local.receiveDir}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Protocol</dt>
                <dd className="text-ink">v{state.protocolVersion}</dd>
              </div>
            </dl>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-subtle uppercase">
              Peer details
            </p>
            {selected ? (
              <dl className="mt-2 space-y-1.5 text-muted">
                <div className="flex justify-between gap-3">
                  <dt>Address</dt>
                  <dd className="truncate font-mono text-xs text-ink" title={selected.address}>
                    {selected.address}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Port</dt>
                  <dd className="text-ink">{selected.transferPort}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Device ID</dt>
                  <dd className="truncate font-mono text-xs text-ink" title={selected.deviceId}>
                    {selected.deviceId}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-2 text-muted">No peer discovered yet.</p>
            )}
          </div>
          <div className="sm:col-span-2">
            <p className="text-xs font-semibold tracking-wide text-subtle uppercase">
              Ethernet adapters
            </p>
            {wiredAdapters.length === 0 ? (
              <p className="mt-2 text-muted">
                No wired Ethernet adapter with an IPv6 link-local address was found.
              </p>
            ) : (
              <ul className="mt-2 space-y-1 text-muted">
                {wiredAdapters.map((adapter) => (
                  <li key={adapter.name} className="flex flex-wrap justify-between gap-2">
                    <span className="text-ink">{adapter.name}</span>
                    <span className="font-mono text-xs">
                      {adapter.address ?? "no link-local"} · {adapter.linkSpeedLabel}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </GlassCard>
      )}

      {slow && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-warn/20 bg-warn/8 px-4 py-3 text-sm text-warn">
          <CableIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Slow link ({selected?.linkSpeedLabel}). Transfers will be slow. Use a gigabit cable and
            port for full speed.
          </p>
        </div>
      )}

      {state.firewallPresent === false && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-line bg-white/70 px-4 py-3 text-sm text-muted">
          <ShieldIcon className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          <p>
            The EtherLink firewall rule is not found. Incoming transfers may be blocked on this
            laptop until the installer adds it.
          </p>
        </div>
      )}

      <div
        className={`mt-5 flex flex-col items-center justify-center rounded-[28px] border-2 border-dashed px-8 py-10 text-center transition-all duration-200 ${
          dragging
            ? "scale-[1.01] border-accent bg-accent/8"
            : selected
              ? "border-line bg-white/55 hover:border-accent/40 hover:bg-white/75"
              : "border-line/70 bg-white/35"
        }`}
      >
        <div
          className={`flex h-16 w-16 items-center justify-center rounded-full transition-colors ${
            selected ? "bg-accent/10 text-accent-strong" : "bg-black/[0.04] text-subtle"
          }`}
        >
          <FolderIcon className="h-8 w-8" />
        </div>
        <p className="mt-4 text-lg font-semibold tracking-tight text-ink">
          {selected ? "Drop a file or folder here" : "Waiting for the other laptop…"}
        </p>
        <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">
          {selected
            ? "Or choose what to send. EtherLink scans it first and shows anything it will skip."
            : "The send buttons unlock when a laptop appears on the Ethernet cable."}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <Button variant="secondary" disabled={!selected} onClick={() => void choose("file")}>
            <FileIcon className="h-4 w-4" />
            Send files
          </Button>
          <Button variant="primary" disabled={!selected} onClick={() => void choose("folder")}>
            <FolderIcon className="h-4 w-4" />
            Send folder
          </Button>
        </div>
        {selected && state.peers.length > 0 && (
          <p className="mt-4 text-xs text-subtle">
            Destination: {selected.deviceName} · folder{" "}
            <span className="font-medium text-muted">{state.local.receiveDir}</span> on this laptop
            for incoming files
          </p>
        )}
      </div>
    </div>
  );
}

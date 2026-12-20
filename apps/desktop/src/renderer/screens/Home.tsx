import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AppStateSnapshot, PeerView } from "../../shared/state.js";
import { runAction, useUi } from "../store.js";
import {
  AlertIcon,
  Button,
  CableIcon,
  Card,
  ChevronDownIcon,
  EASE,
  FileIcon,
  FolderIcon,
  LaptopIcon,
  ProgressSlotButton,
  ShieldIcon,
  SPRING,
  SPRING_BOUNCY,
  SPRING_SOFT,
  StatusDot,
} from "../ui.js";

function LinkConnector({ connected, searching }: { connected: boolean; searching: boolean }) {
  return (
    <div className="relative flex h-16 items-center justify-center md:h-20" aria-hidden="true">
      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-ink/12" />
      {connected && (
        <motion.div
          className="absolute inset-x-0 top-1/2 h-px origin-left -translate-y-1/2 bg-ink/45"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.5, ease: EASE }}
        />
      )}
      {connected && (
        <>
          <span className="el-packet absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-accent" />
          <span className="el-packet el-packet-late absolute top-1/2 size-1 -translate-y-1/2 rounded-full bg-accent/70" />
        </>
      )}
      <motion.div
        key={connected ? "connected" : "waiting"}
        initial={{ scale: 0.88 }}
        animate={{ scale: 1 }}
        transition={SPRING_BOUNCY}
        className="relative z-10 flex items-center gap-2 rounded-[6px] border border-ink/10 bg-surface px-2 py-1.5"
      >
        <StatusDot tone={connected ? "good" : "muted"} live={searching} />
        <CableIcon className={`size-4 ${connected ? "text-accent" : "text-subtle"}`} />
        <StatusDot tone={connected ? "good" : "muted"} />
      </motion.div>
    </div>
  );
}

function PeerPicker({
  peers,
  selectedPeerId,
  onSelect,
}: {
  peers: PeerView[];
  selectedPeerId: string | null;
  onSelect: (deviceId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [box, setBox] = useState<{
    left: number;
    rightEdge: number;
    width: number;
  } | null>(null);

  const activeIndex = peers.findIndex((peer) => peer.deviceId === selectedPeerId);

  useLayoutEffect(() => {
    const update = (): void => {
      const container = containerRef.current;
      if (!container) return;
      const active = peers.find((peer) => peer.deviceId === selectedPeerId);
      const button = active ? buttonRefs.current.get(active.deviceId) : undefined;
      if (!button) return;
      const containerRect = container.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      const inset = container.clientLeft;
      const next = {
        left: buttonRect.left - containerRect.left - inset,
        rightEdge: buttonRect.right - containerRect.left - inset,
        width: container.clientWidth,
      };
      setBox((prev) =>
        prev &&
        prev.left === next.left &&
        prev.rightEdge === next.rightEdge &&
        prev.width === next.width
          ? prev
          : next,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    if (containerRef.current) observer.observe(containerRef.current);
    for (const button of buttonRefs.current.values()) observer.observe(button);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [peers, selectedPeerId]);

  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <span className="text-[13px] text-muted">Send to</span>
      <div
        ref={containerRef}
        className="relative inline-flex rounded-[10px] border border-ink/10 bg-raised p-1"
      >
        {box && activeIndex >= 0 && (
          <motion.span
            aria-hidden="true"
            initial={false}
            animate={{ left: box.left, right: box.width - box.rightEdge }}
            transition={SPRING}
            className="absolute top-1 bottom-1 rounded-[6px] border border-ink/10 bg-surface"
          />
        )}
        {peers.map((peer) => {
          const active = peer.deviceId === selectedPeerId;
          return (
            <button
              key={peer.deviceId}
              ref={(element) => {
                if (element) buttonRefs.current.set(peer.deviceId, element);
                else buttonRefs.current.delete(peer.deviceId);
              }}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(peer.deviceId)}
              className={`relative z-10 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[6px] px-3 text-sm font-medium transition-colors duration-150 ease-standard focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                active ? "text-ink" : "text-muted hover:text-ink"
              }`}
            >
              {peer.deviceName}
              <span className="font-mono text-xs font-normal text-subtle">
                {peer.linkSpeedLabel}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function HomeScreen({ state }: { state: AppStateSnapshot }) {
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState<"file" | "folder" | null>(null);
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
    if (scanning) return;
    setScanning(kind);
    try {
      await runAction(() => window.etherlink.pick({ kind }));
    } finally {
      setScanning(null);
    }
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
        showToast("Wait for the other laptop to connect first");
        return;
      }
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0) return;
      if (files.length > 1) {
        showToast("Drop one file or one folder at a time");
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
    <div className="flex flex-1 flex-col">
      <div className="mx-auto my-auto w-full max-w-5xl px-8 py-6">
        <div className="flex flex-wrap items-end justify-between gap-4" aria-live="polite">
          <div>
            <h1 className="font-display text-[34px] leading-[1.08] font-semibold tracking-[-0.025em] text-ink">
              {connected
                ? `Connected to ${selected.deviceName}`
                : searching
                  ? "Looking for the other laptop"
                  : "Choose a laptop"}
            </h1>
            <p className="mt-1.5 max-w-2xl text-[15px] leading-6 text-muted">
              {connected
                ? "Encrypted with TLS 1.3. Nothing lands on a disk without acceptance."
                : searching
                  ? "Plug in the Ethernet cable. EtherLink finds the other laptop on its own."
                  : "Pick the other laptop on the cable. Drop a file or folder when you are ready."}
            </p>
          </div>
          {selected ? (
            <div className="flex items-center gap-3 text-[13px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <StatusDot tone={connected ? "good" : "accent"} live={!connected} />
                {connected ? "Connected" : "Found"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CableIcon className="size-4" />
                {selected.linkSpeedLabel}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[13px] text-muted">
              <StatusDot tone="accent" live />
              <span>Searching Ethernet</span>
            </div>
          )}
        </div>

        <Card className="mt-6 p-6">
          <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-[minmax(0,1fr)_112px_minmax(0,1fr)] md:gap-6">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13px] text-muted">
                <LaptopIcon className="size-4 text-subtle" />
                This laptop
              </div>
              <p
                className="font-display mt-2 truncate text-[22px] leading-7 font-semibold tracking-[-0.01em] text-ink"
                title={state.local.deviceName}
              >
                {state.local.deviceName}
              </p>
              <p className="mt-1 text-sm text-muted">Listening for incoming transfers</p>
            </div>

            <LinkConnector connected={connected} searching={searching} />

            {selected ? (
              <div className="min-w-0 md:text-right">
                <div className="flex items-center gap-2 text-[13px] text-muted md:justify-end">
                  <LaptopIcon className="size-4 text-subtle" />
                  Other laptop
                </div>
                <p
                  className="font-display mt-2 truncate text-[22px] leading-7 font-semibold tracking-[-0.01em] text-ink"
                  title={selected.deviceName}
                >
                  {selected.deviceName}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted md:justify-end">
                  <span className="inline-flex items-center gap-1.5">
                    {selected.trusted ? (
                      <>
                        <ShieldIcon className="size-4 text-good" />
                        Paired device
                      </>
                    ) : (
                      "New device"
                    )}
                  </span>
                  {slow && (
                    <span className="inline-flex items-center gap-1.5 text-warn">
                      <AlertIcon className="size-4" />
                      Slow link
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="min-w-0 md:text-right">
                <div className="flex items-center gap-2 text-[13px] text-muted md:justify-end">
                  <LaptopIcon className="size-4 text-subtle" />
                  Other laptop
                </div>
                <p className="font-display mt-2 text-[22px] leading-7 font-semibold tracking-[-0.01em] text-subtle">
                  Not found yet
                </p>
                <p className="mt-1 text-sm text-muted md:ml-auto md:max-w-[260px]">
                  Open EtherLink there and plug in the Ethernet cable.
                </p>
              </div>
            )}
          </div>
        </Card>

        {state.peers.length > 1 && (
          <PeerPicker
            peers={state.peers}
            selectedPeerId={state.selectedPeerId}
            onSelect={(deviceId) => {
              void runAction(() => window.etherlink.selectPeer({ deviceId }));
            }}
          />
        )}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleDetails}
            aria-expanded={detailsOpen}
            className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-[8px] px-2 -ml-2 text-sm font-medium text-accent transition-colors duration-150 ease-standard hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {detailsOpen ? "Hide details" : "Show details"}
            <ChevronDownIcon
              className={`size-4 transition-transform duration-150 ease-standard ${detailsOpen ? "rotate-180" : ""}`}
            />
          </button>
          {!hasAdapter && (
            <span className="inline-flex items-center gap-1.5 text-[13px] text-warn">
              <AlertIcon className="size-4" />
              No wired Ethernet adapter found. Plug in the cable.
            </span>
          )}
        </div>

        <AnimatePresence initial={false}>
          {detailsOpen && (
            <motion.div
              key="details"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ height: SPRING_SOFT, opacity: { duration: 0.18, ease: EASE } }}
              className="overflow-hidden"
            >
              <div className="mt-1 grid gap-5 border-t border-ink/10 pt-4 text-sm sm:grid-cols-3">
                <div>
                  <p className="text-[13px] font-medium text-muted">This device</p>
                  <dl className="mt-2 space-y-1.5 text-muted">
                    <div className="flex justify-between gap-3">
                      <dt className="shrink-0 whitespace-nowrap">Device ID</dt>
                      <dd
                        className="min-w-0 truncate font-mono text-xs text-ink"
                        title={state.local.deviceId}
                      >
                        {state.local.deviceId}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="shrink-0 whitespace-nowrap">Receive folder</dt>
                      <dd className="min-w-0 truncate text-ink" title={state.local.receiveDir}>
                        {state.local.receiveDir}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="shrink-0 whitespace-nowrap">Protocol</dt>
                      <dd className="font-mono text-xs text-ink">v{state.protocolVersion}</dd>
                    </div>
                  </dl>
                </div>
                <div>
                  <p className="text-[13px] font-medium text-muted">Peer details</p>
                  {selected ? (
                    <dl className="mt-2 space-y-1.5 text-muted">
                      <div className="flex justify-between gap-3">
                        <dt className="shrink-0 whitespace-nowrap">Address</dt>
                        <dd
                          className="min-w-0 truncate font-mono text-xs text-ink"
                          title={selected.address}
                        >
                          {selected.address}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="shrink-0 whitespace-nowrap">Port</dt>
                        <dd className="font-mono text-xs text-ink">{selected.transferPort}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="shrink-0 whitespace-nowrap">Device ID</dt>
                        <dd
                          className="min-w-0 truncate font-mono text-xs text-ink"
                          title={selected.deviceId}
                        >
                          {selected.deviceId}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-2 text-muted">No peer discovered yet.</p>
                  )}
                </div>
                <div>
                  <p className="text-[13px] font-medium text-muted">Network adapters</p>
                  {wiredAdapters.length === 0 ? (
                    <p className="mt-2 leading-5 text-muted">
                      No wired Ethernet adapter with an IPv6 link-local address was found.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-muted">
                      {wiredAdapters.map((adapter) => (
                        <li key={adapter.name}>
                          <p className="text-ink">{adapter.name}</p>
                          <p className="font-mono text-xs text-subtle">
                            {adapter.address ?? "no link-local"} · {adapter.linkSpeedLabel}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {slow && selected && (
          <p className="mt-3 flex items-start gap-2 text-sm text-warn">
            <AlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              Slow link ({selected.linkSpeedLabel}). Transfers will be slow. Use a gigabit cable and
              port for full speed.
            </span>
          </p>
        )}

        {state.firewallPresent === false && (
          <p className="mt-2 flex items-start gap-2 text-sm text-muted">
            <ShieldIcon className="mt-0.5 size-4 shrink-0 text-warn" />
            <span>
              The EtherLink firewall rule is not found. Incoming transfers may be blocked on this
              laptop until the installer adds it.
            </span>
          </p>
        )}

        <motion.div
          animate={{ scale: dragging ? 1.008 : 1 }}
          transition={SPRING}
          className={`group mt-3 flex flex-col gap-5 rounded-[12px] border border-dashed px-6 py-5 transition-colors duration-150 ease-standard sm:flex-row sm:items-center sm:justify-between ${
            dragging
              ? "border-accent bg-accent/5"
              : selected
                ? "border-line bg-surface"
                : "border-ink/12 bg-surface/70"
          }`}
        >
          <div className="flex min-w-0 items-start gap-3.5">
            <FolderIcon
              className={`mt-0.5 size-5 shrink-0 transition-transform duration-500 ease-spring group-hover:-translate-y-0.5 ${
                selected ? "text-accent" : "text-subtle"
              }`}
            />
            <div className="min-w-0">
              <p className="text-[17px] leading-6 font-medium text-ink">
                {selected ? "Drop a file or folder here" : "Waiting for the other laptop"}
              </p>
              <p className="mt-1 max-w-md text-sm leading-5 text-muted">
                {selected
                  ? "Or choose what to send. EtherLink scans it first and shows anything it will skip."
                  : "The send buttons unlock when a laptop appears on the Ethernet cable."}
              </p>
              {selected && (
                <p className="mt-1.5 truncate text-xs text-subtle" title={state.local.receiveDir}>
                  Incoming files save to {state.local.receiveDir}
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={!selected || scanning !== null}
              onClick={() => void choose("file")}
            >
              <FileIcon className="size-4" />
              Send files
            </Button>
            <ProgressSlotButton
              busy={scanning === "folder"}
              busyLabel="Scanning folder"
              variant="primary"
              disabled={!selected || scanning !== null}
              magnetic
              onClick={() => void choose("folder")}
            >
              <FolderIcon className="size-4 transition-transform duration-500 ease-spring group-hover:-translate-y-0.5" />
              Send folder
            </ProgressSlotButton>
          </div>
        </motion.div>
      </div>
    </div>
  );
}

import { motion } from "framer-motion";
import { useState } from "react";
import {
  formatBytes,
  formatEta,
  formatLinkSpeedText,
  formatSpeed,
  progressPercent,
} from "../../shared/format.js";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction } from "../store.js";
import { Button, CableIcon, DownloadIcon, GlassCard, UploadIcon } from "../ui.js";

export function TransferScreen({ state }: { state: AppStateSnapshot }) {
  const progress = state.progress;
  const [cancelling, setCancelling] = useState(false);

  if (!progress) {
    return (
      <div className="mx-auto flex w-full max-w-2xl items-center justify-center px-8 pt-20">
        <GlassCard className="w-full p-8 text-center">
          <p className="text-lg font-semibold text-ink">Starting transfer…</p>
          <p className="mt-2 text-sm text-muted">Preparing files.</p>
        </GlassCard>
      </div>
    );
  }

  const sending = progress.direction === "send";
  const percent =
    progress.totalBytes > 0
      ? progressPercent(progress.bytesDone, progress.totalBytes)
      : progressPercent(progress.filesDone, progress.totalFiles);
  const waiting =
    sending &&
    progress.bytesDone === 0 &&
    progress.filesDone === 0 &&
    progress.resumedFiles === 0 &&
    progress.speedBytesPerSec === 0 &&
    !progress.reconnecting;
  const reconnecting = progress.reconnecting;
  const linkLabel = progress.linkSpeedBps ? formatLinkSpeedText(progress.linkSpeedBps) : null;

  const cancel = async (): Promise<void> => {
    if (cancelling) return;
    setCancelling(true);
    const result = await runAction(() => window.etherlink.cancelTransfer());
    if (result === undefined) setCancelling(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col px-8 pt-9 pb-12">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">
            {sending ? "Sending" : "Receiving"}
          </p>
          <h1 className="mt-1.5 text-[30px] leading-tight font-semibold tracking-tight text-ink">
            {sending ? `Sending to ${progress.peerName}` : `Receiving from ${progress.peerName}`}
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            {reconnecting
              ? "The cable may have been unplugged. Keep both apps open."
              : "Each file is verified with SHA-256 before it is kept."}
          </p>
        </div>
        <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-accent/10 p-3 text-accent-strong">
          {sending ? <UploadIcon className="h-6 w-6" /> : <DownloadIcon className="h-6 w-6" />}
        </div>
      </div>

      <GlassCard className="p-7">
        {reconnecting && (
          <motion.div
            className="mb-6 flex items-start gap-3 rounded-2xl border border-warn/25 bg-warn/8 px-4 py-3.5 text-sm text-warn"
            role="status"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <motion.span
              className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-warn"
              animate={{ opacity: [0.35, 1, 0.35] }}
              transition={{ duration: 1.2, repeat: Number.POSITIVE_INFINITY }}
            />
            <div>
              <p className="font-semibold">
                {reconnecting.attempt !== null
                  ? "Connection lost. Reconnecting…"
                  : "Connection lost. Waiting for the sender to reconnect…"}
              </p>
              <p className="mt-0.5 text-warn/90">
                {reconnecting.attempt !== null && reconnecting.delayMs !== null
                  ? `Attempt ${reconnecting.attempt}, next try in ${(reconnecting.delayMs / 1000).toFixed(1)} s. Completed files are kept.`
                  : "Completed files are kept. The transfer continues when the link is back."}
              </p>
            </div>
          </motion.div>
        )}

        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-[52px] leading-none font-semibold tracking-tight text-ink tabular-nums">
              {percent}%
            </p>
            <p className="mt-2 text-sm text-muted">
              {progress.filesDone} of {progress.totalFiles} files ·{" "}
              {formatBytes(progress.bytesDone)} of {formatBytes(progress.totalBytes)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
              {formatSpeed(progress.speedBytesPerSec)}
            </p>
            <p className="mt-1 text-sm text-muted">
              {linkLabel ? `on a ${linkLabel} link` : "current speed"}
            </p>
          </div>
        </div>

        <div
          className="mt-5 h-3 w-full overflow-hidden rounded-full bg-line/50"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={sending ? "Sending progress" : "Receiving progress"}
        >
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-accent to-[#2f9bff]"
            initial={false}
            animate={{ width: `${percent}%` }}
            transition={{ duration: 0.25, ease: "easeOut" }}
          />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-sm">
          <p
            className="min-w-0 flex-1 truncate text-muted"
            title={progress.currentFile ?? undefined}
          >
            {waiting
              ? `Waiting for ${progress.peerName} to accept…`
              : progress.currentFile
                ? progress.currentFile
                : "Preparing…"}
          </p>
          <div className="flex items-center gap-2">
            {progress.resumedFiles > 0 && (
              <span className="rounded-full bg-good/10 px-3 py-1 text-xs font-semibold text-good">
                {progress.resumedFiles} already verified
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-subtle">
              <CableIcon className="h-3.5 w-3.5" />
              {formatEta(progress.etaSeconds)}
            </span>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-subtle">
            {sending
              ? "Keep both laptops awake and the cable connected. Cancel keeps completed files."
              : "Cancel keeps completed files and removes the partial file."}
          </p>
          <Button variant="secondary" disabled={cancelling} onClick={() => void cancel()}>
            {cancelling ? "Cancelling…" : "Cancel transfer"}
          </Button>
        </div>
      </GlassCard>
    </div>
  );
}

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
import { AlertIcon, Card, HoldButton, SPRING } from "../ui.js";

export function TransferScreen({ state }: { state: AppStateSnapshot }) {
  const progress = state.progress;
  const [cancelling, setCancelling] = useState(false);

  if (!progress) {
    return (
      <div className="flex flex-1 flex-col">
        <div className="mx-auto my-auto w-full max-w-2xl px-8 py-8">
          <Card className="p-7">
            <p className="text-[17px] font-medium text-ink">Starting transfer</p>
            <p className="mt-1 text-sm text-muted">Preparing files.</p>
          </Card>
        </div>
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
    <div className="flex flex-1 flex-col">
      <div className="mx-auto my-auto w-full max-w-3xl px-8 py-8">
        <div className="mb-5">
          <p className="text-[13px] text-muted">{sending ? "Sending" : "Receiving"}</p>
          <h1 className="font-display mt-1 text-[30px] leading-[1.12] font-semibold tracking-[-0.025em] text-ink">
            {sending ? `Sending to ${progress.peerName}` : `Receiving from ${progress.peerName}`}
          </h1>
          <p className="mt-1.5 text-sm leading-5 text-muted">
            {reconnecting
              ? "The cable may have been unplugged. Keep both apps open."
              : "Each file is verified with SHA-256 before it is kept."}
          </p>
        </div>

        <Card className="p-7">
          {reconnecting && (
            <div
              className="mb-6 flex items-start gap-2.5 border-b border-ink/10 pb-5 text-sm text-warn"
              role="status"
            >
              <AlertIcon className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-medium">
                  {reconnecting.attempt !== null
                    ? "Connection lost. Reconnecting."
                    : "Connection lost. Waiting for the sender to reconnect."}
                </p>
                <p className="mt-0.5 leading-5 text-warn/90">
                  {reconnecting.attempt !== null && reconnecting.delayMs !== null
                    ? `Attempt ${reconnecting.attempt}, next try in ${(reconnecting.delayMs / 1000).toFixed(1)} s. Completed files are kept.`
                    : "Completed files are kept. The transfer continues when the link is back."}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-display text-[52px] leading-none font-semibold tracking-[-0.03em] text-ink tabular-nums">
                {percent}%
              </p>
              <p className="mt-2 text-sm text-muted tabular-nums">
                {progress.filesDone} of {progress.totalFiles} files ·{" "}
                {formatBytes(progress.bytesDone)} of {formatBytes(progress.totalBytes)}
              </p>
            </div>
            <div className="text-right">
              <p className="font-mono text-[22px] leading-7 font-medium text-ink tabular-nums">
                {formatSpeed(progress.speedBytesPerSec)}
              </p>
              <p className="mt-0.5 text-[13px] text-muted">
                {linkLabel ? `on a ${linkLabel} link` : "current speed"}
              </p>
            </div>
          </div>

          <div
            className="mt-5 h-2 w-full overflow-hidden rounded-full bg-raised"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label={sending ? "Sending progress" : "Receiving progress"}
          >
            <motion.div
              className="h-full w-full origin-left rounded-full bg-accent"
              initial={false}
              animate={{ scaleX: Math.max(percent / 100, 0.001) }}
              transition={SPRING}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
            <p
              className="min-w-0 flex-1 truncate text-muted"
              title={progress.currentFile ?? undefined}
            >
              {waiting
                ? `Waiting for ${progress.peerName} to accept`
                : progress.currentFile
                  ? progress.currentFile
                  : "Preparing"}
            </p>
            <div className="flex items-center gap-3 text-[13px] text-subtle tabular-nums">
              {progress.resumedFiles > 0 && (
                <span className="text-good">{progress.resumedFiles} already verified</span>
              )}
              <span>{formatEta(progress.etaSeconds)}</span>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-5">
            <p className="text-[13px] leading-5 text-subtle">
              Hold to cancel. Completed files stay saved
              {sending ? "" : " and the partial file is removed"}.
            </p>
            <HoldButton
              onConfirm={() => void cancel()}
              disabled={cancelling}
              label={cancelling ? "Cancelling" : "Hold to cancel"}
              holdingLabel="Keep holding"
            />
          </div>
        </Card>
      </div>
    </div>
  );
}

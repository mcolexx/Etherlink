import { useState } from "react";
import { formatBytes, readableReason } from "../../shared/format.js";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction } from "../store.js";
import {
  AlertIcon,
  ArrowRightIcon,
  Button,
  CableIcon,
  DownloadIcon,
  FolderIcon,
  GlassCard,
  Pill,
  ShieldIcon,
  UploadIcon,
} from "../ui.js";

export function IncomingOfferScreen({ state }: { state: AppStateSnapshot }) {
  const offer = state.incomingOffer!;
  const [submitting, setSubmitting] = useState(false);
  const trusted = state.trustedDevices.some((device) => device.deviceId === offer.deviceId);
  const enoughSpace = offer.freeBytes >= offer.totalBytes;

  const respond = async (decision: "accept" | "decline" | "always_accept"): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    const result = await runAction(() =>
      window.etherlink.offerRespond({ sessionId: offer.sessionId, decision }),
    );
    if (result === undefined) setSubmitting(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center px-8 pt-10 pb-12">
      <GlassCard className="w-full p-8">
        <div className="flex items-start gap-5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent-strong">
            <DownloadIcon className="h-7 w-7" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">
                Incoming transfer
              </p>
              {trusted && (
                <Pill tone="good">
                  <ShieldIcon className="h-3.5 w-3.5" />
                  Paired device
                </Pill>
              )}
            </div>
            <h1 className="mt-1.5 text-2xl leading-snug font-semibold tracking-tight text-ink">
              {offer.deviceName} wants to send {offer.fileCount} files
            </h1>
            <p className="mt-2 text-[15px] text-muted">
              Nothing is written until you accept. Every file is checked with SHA-256 before it is
              kept.
            </p>
          </div>
        </div>

        <div className="mt-7 grid gap-3 rounded-2xl bg-canvas/80 p-4 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold tracking-wide text-subtle uppercase">Save to</p>
            <p className="mt-1 break-all text-ink">{offer.destinationPath}</p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-subtle uppercase">Size</p>
            <p className="mt-1 text-ink">
              {formatBytes(offer.totalBytes)} · {offer.fileCount} files
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-subtle uppercase">Free space</p>
            <p className="mt-1 text-ink">{formatBytes(offer.freeBytes)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-subtle uppercase">Top folder</p>
            <p className="mt-1 flex items-center gap-1.5 text-ink">
              <FolderIcon className="h-4 w-4 text-muted" />
              {offer.topLevelName}
            </p>
          </div>
        </div>

        {!enoughSpace && (
          <p className="mt-4 flex items-center gap-2 text-sm font-medium text-danger">
            <AlertIcon className="h-4 w-4" />
            Not enough free space in this folder.
          </p>
        )}

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            disabled={submitting || !enoughSpace}
            onClick={() => void respond("accept")}
          >
            Accept
          </Button>
          <Button
            variant="secondary"
            disabled={submitting || !enoughSpace}
            onClick={() => void respond("always_accept")}
          >
            Always accept from this device
          </Button>
          <Button variant="ghost" disabled={submitting} onClick={() => void respond("decline")}>
            Decline
          </Button>
        </div>
        <p className="mt-3 text-xs text-subtle">
          “Always accept” can be changed later in Settings. Leave “Always accept” off for new
          devices you do not know.
        </p>
      </GlassCard>
    </div>
  );
}

export function SendReviewScreen({ state }: { state: AppStateSnapshot }) {
  const review = state.sendReview!;
  const [submitting, setSubmitting] = useState(false);
  const peer = state.peers.find((item) => item.deviceId === state.selectedPeerId) ?? null;
  const slow = peer?.linkSpeedBps != null && peer.linkSpeedBps <= 100_000_000;
  const skippedCount = review.skipped.length;
  const renamedCount = review.renamed.length;

  const send = async (): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    const result = await runAction(() => window.etherlink.sendBegin({ planId: review.planId }));
    if (result === undefined) setSubmitting(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col px-8 pt-8 pb-12">
      <div className="mb-5">
        <p className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">
          Review before sending
        </p>
        <h1 className="mt-1.5 text-[30px] leading-tight font-semibold tracking-tight text-ink">
          Send {review.rootName}
        </h1>
        <p className="mt-2 text-[15px] text-muted">
          Nothing is sent until you press Send. The other laptop will ask its owner to accept.
        </p>
      </div>

      <GlassCard className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="flex min-w-0 items-start gap-4">
            <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-accent/10 p-3 text-accent-strong">
              <UploadIcon className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold text-ink" title={review.rootName}>
                {review.rootName}
              </p>
              <p className="mt-0.5 truncate text-sm text-muted" title={review.sourcePath}>
                {review.sourcePath}
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-2xl font-semibold tracking-tight text-ink">
              {formatBytes(review.totalBytes)}
            </p>
            <p className="mt-0.5 text-sm text-muted">
              {review.fileCount} {review.fileCount === 1 ? "file" : "files"}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-canvas/80 px-4 py-3">
          <div className="flex items-center gap-2 text-sm text-muted">
            <ArrowRightIcon className="h-4 w-4" />
            {peer ? (
              <span>
                To <span className="font-semibold text-ink">{peer.deviceName}</span>
              </span>
            ) : (
              <span className="text-warn">No laptop connected yet</span>
            )}
          </div>
          {peer && (
            <div className="flex items-center gap-2">
              <Pill tone={slow ? "warn" : "neutral"}>
                <CableIcon className="h-3.5 w-3.5" />
                {peer.linkSpeedLabel}
              </Pill>
              {peer.trusted ? (
                <Pill tone="good">
                  <ShieldIcon className="h-3.5 w-3.5" />
                  Paired
                </Pill>
              ) : (
                <Pill tone="warn">Code pairing next</Pill>
              )}
            </div>
          )}
        </div>

        {(skippedCount > 0 || renamedCount > 0) && (
          <div className="mt-5 rounded-2xl border border-line/80 bg-white/60 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <AlertIcon className="h-4 w-4 text-warn" />
              <p className="text-sm font-semibold text-ink">Skipped and renamed files</p>
              {skippedCount > 0 && <Pill tone="warn">{skippedCount} skipped</Pill>}
              {renamedCount > 0 && <Pill tone="info">{renamedCount} renamed</Pill>}
            </div>
            <div className="mt-3 max-h-52 space-y-2 overflow-y-auto pr-1 text-sm">
              {review.renamed.map((item) => (
                <div
                  key={`${item.from}-${item.to}`}
                  className="flex flex-wrap items-baseline gap-2 rounded-xl bg-canvas/80 px-3 py-2"
                >
                  <span className="text-xs font-semibold text-accent-strong">RENAMED</span>
                  <span className="break-all text-ink">{item.from}</span>
                  <ArrowRightIcon className="h-3.5 w-3.5 text-subtle" />
                  <span className="break-all text-ink">{item.to}</span>
                  <span className="text-xs text-subtle">{readableReason(item.reason)}</span>
                </div>
              ))}
              {review.skipped.map((item) => (
                <div
                  key={`${item.path}-${item.reason}`}
                  className="flex flex-wrap items-baseline gap-2 rounded-xl bg-canvas/80 px-3 py-2"
                >
                  <span className="text-xs font-semibold text-warn">SKIPPED</span>
                  <span className="break-all text-ink">{item.path}</span>
                  <span className="text-xs text-subtle">{readableReason(item.reason)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {slow && (
          <p className="mt-4 flex items-start gap-2 text-sm text-warn">
            <CableIcon className="mt-0.5 h-4 w-4 shrink-0" />
            Slow link ({peer?.linkSpeedLabel}). Transfers will be slow; a gigabit cable and port are
            needed for full speed.
          </p>
        )}

        {review.fileCount === 0 && (
          <p className="mt-4 flex items-start gap-2 text-sm font-medium text-danger">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            Nothing to send. All items were skipped.
          </p>
        )}

        <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="ghost"
            onClick={() => void runAction(() => window.etherlink.clearResult())}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={submitting || !peer || review.fileCount === 0}
            onClick={() => void send()}
          >
            <ArrowRightIcon className="h-4 w-4" />
            {peer ? `Send to ${peer.deviceName}` : "Send"}
          </Button>
        </div>
      </GlassCard>
    </div>
  );
}

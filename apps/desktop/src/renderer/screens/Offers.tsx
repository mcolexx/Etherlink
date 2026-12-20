import { useState } from "react";
import { formatBytes, readableReason } from "../../shared/format.js";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction } from "../store.js";
import {
  AlertIcon,
  ArrowRightIcon,
  Button,
  CableIcon,
  Card,
  DownloadIcon,
  FolderIcon,
  ProgressSlotButton,
  ShieldIcon,
  Tag,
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
    <div className="flex flex-1 flex-col">
      <div className="mx-auto my-auto w-full max-w-2xl px-8 py-8">
        <Card className="p-7">
          <div className="flex items-start gap-3.5">
            <DownloadIcon className="mt-0.5 size-5 shrink-0 text-subtle" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                <span>Incoming transfer</span>
                {trusted && (
                  <span className="inline-flex items-center gap-1.5 text-good">
                    <ShieldIcon className="size-4" />
                    Paired device
                  </span>
                )}
              </div>
              <h1 className="font-display mt-1 text-[30px] leading-[1.12] font-semibold tracking-[-0.025em] text-ink">
                {offer.deviceName} wants to send {offer.fileCount}{" "}
                {offer.fileCount === 1 ? "file" : "files"}
              </h1>
              <p className="mt-2 text-[15px] leading-6 text-muted">
                Nothing is written until you accept. Every file is checked with SHA-256 before it is
                kept.
              </p>
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 border-t border-ink/10 text-sm">
            <dt className="border-b border-ink/8 py-2.5 text-muted">Save to</dt>
            <dd className="border-b border-ink/8 py-2.5 text-right break-all text-ink">
              {offer.destinationPath}
            </dd>
            <dt className="border-b border-ink/8 py-2.5 text-muted">Size</dt>
            <dd className="border-b border-ink/8 py-2.5 text-right text-ink tabular-nums">
              {formatBytes(offer.totalBytes)} · {offer.fileCount}{" "}
              {offer.fileCount === 1 ? "file" : "files"}
            </dd>
            <dt className="border-b border-ink/8 py-2.5 text-muted">Free space</dt>
            <dd className="border-b border-ink/8 py-2.5 text-right text-ink tabular-nums">
              {formatBytes(offer.freeBytes)}
            </dd>
            <dt className="py-2.5 text-muted">Top folder</dt>
            <dd className="flex items-center justify-end gap-1.5 py-2.5 text-ink">
              <FolderIcon className="size-4 text-subtle" />
              <span className="truncate">{offer.topLevelName}</span>
            </dd>
          </dl>

          {!enoughSpace && (
            <p className="mt-4 flex items-center gap-2 text-sm font-medium text-danger">
              <AlertIcon className="size-4 shrink-0" />
              Not enough free space in this folder.
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              magnetic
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
          <p className="mt-3 text-[13px] leading-5 text-subtle">
            Always accept can be changed later in Settings. Leave it off for devices you do not
            know.
          </p>
        </Card>
      </div>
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
    <div className="flex flex-1 flex-col">
      <div className="mx-auto my-auto w-full max-w-3xl px-8 py-8">
        <div className="mb-5">
          <p className="text-[13px] text-muted">Review before sending</p>
          <h1 className="font-display mt-1 text-[30px] leading-[1.12] font-semibold tracking-[-0.025em] text-ink">
            Send {review.rootName}
          </h1>
          <p className="mt-1.5 text-[15px] leading-6 text-muted">
            Nothing is sent until you press Send. The other laptop will ask its owner to accept.
          </p>
        </div>

        <Card className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3">
              <UploadIcon className="mt-0.5 size-5 shrink-0 text-subtle" />
              <div className="min-w-0">
                <p
                  className="truncate text-[17px] leading-6 font-medium text-ink"
                  title={review.rootName}
                >
                  {review.rootName}
                </p>
                <p className="truncate text-[13px] text-muted" title={review.sourcePath}>
                  {review.sourcePath}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono text-[22px] leading-7 font-medium text-ink tabular-nums">
                {formatBytes(review.totalBytes)}
              </p>
              <p className="text-[13px] text-muted">
                {review.fileCount} {review.fileCount === 1 ? "file" : "files"}
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-y border-ink/10 py-3 text-sm">
            <div className="flex items-center gap-2 text-muted">
              <ArrowRightIcon className="size-4" />
              {peer ? (
                <span>
                  To <span className="font-medium text-ink">{peer.deviceName}</span>
                </span>
              ) : (
                <span className="text-warn">No laptop connected yet</span>
              )}
            </div>
            {peer && (
              <div className="flex items-center gap-3 text-[13px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <CableIcon className="size-4" />
                  {peer.linkSpeedLabel}
                </span>
                {peer.trusted ? (
                  <span className="inline-flex items-center gap-1.5 text-good">
                    <ShieldIcon className="size-4" />
                    Paired
                  </span>
                ) : (
                  <span className="text-warn">Code pairing next</span>
                )}
              </div>
            )}
          </div>

          {(skippedCount > 0 || renamedCount > 0) && (
            <div className="mt-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <AlertIcon className="size-4 shrink-0 text-warn" />
                <p className="font-medium text-ink">Skipped and renamed files</p>
                <span className="font-mono text-xs text-subtle">
                  {skippedCount} skipped · {renamedCount} renamed
                </span>
              </div>
              <div className="mt-2 max-h-44 overflow-y-auto border-t border-ink/8 text-sm">
                {review.renamed.map((item) => (
                  <div
                    key={`${item.from}-${item.to}`}
                    className="grid grid-cols-[68px_minmax(0,1fr)] items-baseline gap-3 border-b border-ink/8 py-2"
                  >
                    <Tag>Renamed</Tag>
                    <div className="min-w-0">
                      <p className="break-all text-ink">
                        {item.from}
                        <span className="mx-1.5 text-subtle">to</span>
                        {item.to}
                      </p>
                      <p className="text-xs text-subtle">{readableReason(item.reason)}</p>
                    </div>
                  </div>
                ))}
                {review.skipped.map((item) => (
                  <div
                    key={`${item.path}-${item.reason}`}
                    className="grid grid-cols-[68px_minmax(0,1fr)] items-baseline gap-3 border-b border-ink/8 py-2"
                  >
                    <Tag tone="warn">Skipped</Tag>
                    <div className="min-w-0">
                      <p className="break-all text-ink">{item.path}</p>
                      <p className="text-xs text-subtle">{readableReason(item.reason)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {slow && (
            <p className="mt-4 flex items-start gap-2 text-sm text-warn">
              <CableIcon className="mt-0.5 size-4 shrink-0" />
              <span>
                Slow link ({peer?.linkSpeedLabel}). Transfers will be slow. A gigabit cable and port
                are needed for full speed.
              </span>
            </p>
          )}

          {review.fileCount === 0 && (
            <p className="mt-4 flex items-start gap-2 text-sm font-medium text-danger">
              <AlertIcon className="mt-0.5 size-4 shrink-0" />
              <span>Nothing to send. All items were skipped.</span>
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-5">
            <Button
              variant="ghost"
              onClick={() => void runAction(() => window.etherlink.clearResult())}
            >
              Cancel
            </Button>
            <ProgressSlotButton
              busy={submitting}
              busyLabel="Starting transfer"
              className="w-[216px]"
              disabled={submitting || !peer || review.fileCount === 0}
              onClick={() => void send()}
            >
              <ArrowRightIcon className="size-4 transition-transform duration-500 ease-spring group-hover:translate-x-0.5" />
              {peer ? `Send to ${peer.deviceName}` : "Send"}
            </ProgressSlotButton>
          </div>
        </Card>
      </div>
    </div>
  );
}

import { formatBytes, formatDuration, readableReason } from "../../shared/format.js";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction } from "../store.js";
import {
  AlertIcon,
  ArrowRightIcon,
  Button,
  CheckIcon,
  FolderIcon,
  GlassCard,
  Pill,
} from "../ui.js";

export function CompleteScreen({ state }: { state: AppStateSnapshot }) {
  const summary = state.summary!;
  const receiving = summary.direction === "receive";

  const done = async (): Promise<void> => {
    await runAction(() => window.etherlink.clearResult());
  };
  const reveal = async (): Promise<void> => {
    await runAction(() => window.etherlink.revealCompleted());
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col px-8 pt-10 pb-12">
      <GlassCard className="p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-good/10 text-good">
            <CheckIcon className="h-8 w-8" />
          </div>
          <p className="mt-5 text-xs font-semibold tracking-[0.16em] text-subtle uppercase">
            {receiving ? "Received" : "Sent"} · complete
          </p>
          <h1 className="mt-1.5 text-[30px] leading-tight font-semibold tracking-tight text-ink">
            All files verified
          </h1>
          <p className="mt-2 text-[15px] text-muted">
            {receiving
              ? `${summary.peerName} sent ${summary.topLevelName}. Every file passed SHA-256 verification.`
              : `${summary.topLevelName} arrived at ${summary.peerName}. Every file passed SHA-256 verification.`}
          </p>
        </div>

        <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl bg-canvas/85 p-4 text-center">
            <p className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
              {summary.filesVerified}
            </p>
            <p className="mt-1 text-xs font-medium text-subtle">files verified</p>
          </div>
          <div className="rounded-2xl bg-canvas/85 p-4 text-center">
            <p className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
              {formatBytes(summary.bytes)}
            </p>
            <p className="mt-1 text-xs font-medium text-subtle">total size</p>
          </div>
          <div className="rounded-2xl bg-canvas/85 p-4 text-center">
            <p className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
              {formatDuration(summary.durationMs)}
            </p>
            <p className="mt-1 text-xs font-medium text-subtle">time</p>
          </div>
          <div className="rounded-2xl bg-canvas/85 p-4 text-center">
            <p className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
              {summary.resumedFiles}
            </p>
            <p className="mt-1 text-xs font-medium text-subtle">already verified</p>
          </div>
        </div>

        {summary.direction === "send" && summary.reconnects > 0 && (
          <p className="mt-4 text-center text-sm text-muted">
            Recovered from {summary.reconnects} connection{" "}
            {summary.reconnects === 1 ? "drop" : "drops"} without restarting completed files.
          </p>
        )}

        {receiving && summary.destinationPath && (
          <div className="mt-5 flex items-center gap-3 rounded-2xl border border-line/70 bg-white/65 px-4 py-3">
            <FolderIcon className="h-5 w-5 shrink-0 text-accent-strong" />
            <p className="min-w-0 flex-1 break-all text-sm text-ink">{summary.destinationPath}</p>
            <button
              type="button"
              onClick={() => void reveal()}
              className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-accent hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Show in folder
            </button>
          </div>
        )}

        {(summary.filesSkipped > 0 || summary.skipped.length > 0) && (
          <div className="mt-5 rounded-2xl border border-line/80 bg-white/60 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <AlertIcon className="h-4 w-4 text-warn" />
              <p className="text-sm font-semibold text-ink">Skipped files</p>
              <Pill tone="warn">
                {summary.skipped.length > 0 ? summary.skipped.length : summary.filesSkipped} skipped
              </Pill>
            </div>
            {summary.skipped.length > 0 && (
              <div className="mt-3 max-h-44 space-y-2 overflow-y-auto pr-1 text-sm">
                {summary.skipped.map((item) => (
                  <div
                    key={`${item.path}-${item.reason}`}
                    className="flex flex-wrap items-baseline gap-2 rounded-xl bg-canvas/80 px-3 py-2"
                  >
                    <span className="break-all text-ink">{item.path}</span>
                    <span className="text-xs text-subtle">{readableReason(item.reason)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mt-7 flex justify-center gap-3">
          {receiving && (
            <Button variant="secondary" onClick={() => void reveal()}>
              <FolderIcon className="h-4 w-4" />
              Show in folder
            </Button>
          )}
          <Button variant="primary" onClick={() => void done()}>
            Done
          </Button>
        </div>
      </GlassCard>
    </div>
  );
}

export function ProblemScreen({ state }: { state: AppStateSnapshot }) {
  const problem = state.problem!;

  const home = async (): Promise<void> => {
    await runAction(() => window.etherlink.clearResult());
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col px-8 pt-10 pb-12">
      <GlassCard className="p-8">
        <div className="flex items-start gap-4">
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-full bg-warn/10 p-3 text-warn">
            <AlertIcon className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">
              Transfer stopped
            </p>
            <h1 className="mt-1.5 text-[26px] leading-tight font-semibold tracking-tight text-ink">
              {problem.title}
            </h1>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">{problem.message}</p>
          </div>
        </div>

        {problem.fix && (
          <div className="mt-6 rounded-2xl border border-accent/15 bg-accent/[0.06] p-4">
            <p className="text-xs font-semibold tracking-wide text-accent-strong uppercase">
              What to do
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-ink">{problem.fix}</p>
          </div>
        )}

        <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-subtle">
            Completed files stay saved. Partial files are removed.
          </p>
          <Button variant="primary" onClick={() => void home()}>
            Back to home
            <ArrowRightIcon className="h-4 w-4" />
          </Button>
        </div>
      </GlassCard>
    </div>
  );
}

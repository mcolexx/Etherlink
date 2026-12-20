import { formatBytes, formatDuration, readableReason } from "../../shared/format.js";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction } from "../store.js";
import { AlertIcon, Button, Card, FolderIcon, SuccessMark, Tag } from "../ui.js";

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
    <div className="flex flex-1 flex-col">
      <div className="mx-auto my-auto w-full max-w-xl px-8 py-8">
        <Card className="p-7">
          <div className="flex items-start gap-4">
            <SuccessMark />
            <div className="min-w-0">
              <p className="text-[13px] text-muted">
                {receiving ? "Received · complete" : "Sent · complete"}
              </p>
              <h1 className="font-display mt-1 text-[30px] leading-[1.12] font-semibold tracking-[-0.025em] text-ink">
                All files verified
              </h1>
              <p className="mt-2 text-[15px] leading-6 text-muted">
                {receiving
                  ? `${summary.peerName} sent ${summary.topLevelName}. Every file passed SHA-256 verification.`
                  : `${summary.topLevelName} arrived at ${summary.peerName}. Every file passed SHA-256 verification.`}
              </p>
            </div>
          </div>

          <dl className="mt-6 border-t border-ink/10 text-sm">
            <div className="flex items-baseline justify-between gap-4 border-b border-ink/8 py-2.5">
              <dt className="text-muted">Files verified</dt>
              <dd className="font-mono text-ink tabular-nums">{summary.filesVerified}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 border-b border-ink/8 py-2.5">
              <dt className="text-muted">Total size</dt>
              <dd className="font-mono text-ink tabular-nums">{formatBytes(summary.bytes)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 border-b border-ink/8 py-2.5">
              <dt className="text-muted">Time</dt>
              <dd className="font-mono text-ink tabular-nums">
                {formatDuration(summary.durationMs)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 border-b border-ink/8 py-2.5">
              <dt className="text-muted">Already verified</dt>
              <dd className="font-mono text-ink tabular-nums">{summary.resumedFiles}</dd>
            </div>
            {summary.direction === "send" && summary.reconnects > 0 && (
              <div className="flex items-baseline justify-between gap-4 border-b border-ink/8 py-2.5">
                <dt className="text-muted">Recovered connections</dt>
                <dd className="font-mono text-ink tabular-nums">{summary.reconnects}</dd>
              </div>
            )}
          </dl>

          {summary.direction === "send" && summary.reconnects > 0 && (
            <p className="mt-3 text-sm leading-5 text-muted">
              Recovered from {summary.reconnects} connection{" "}
              {summary.reconnects === 1 ? "drop" : "drops"} without restarting completed files.
            </p>
          )}

          {receiving && summary.destinationPath && (
            <div className="mt-5 flex items-center gap-3 border-t border-ink/10 pt-4">
              <FolderIcon className="size-4 shrink-0 text-subtle" />
              <p className="min-w-0 flex-1 break-all text-sm text-ink">{summary.destinationPath}</p>
              <Button variant="secondary" size="sm" onClick={() => void reveal()}>
                Show in folder
              </Button>
            </div>
          )}

          {(summary.filesSkipped > 0 || summary.skipped.length > 0) && (
            <div className="mt-5 border-t border-ink/10 pt-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <AlertIcon className="size-4 shrink-0 text-warn" />
                <p className="text-sm font-medium text-ink">Skipped files</p>
                <span className="font-mono text-xs text-subtle">
                  {summary.skipped.length > 0 ? summary.skipped.length : summary.filesSkipped}{" "}
                  skipped
                </span>
              </div>
              {summary.skipped.length > 0 && (
                <div className="mt-2 max-h-44 overflow-y-auto border-t border-ink/8 text-sm">
                  {summary.skipped.map((item) => (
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
              )}
            </div>
          )}

          <div className="mt-6 flex justify-end border-t border-ink/10 pt-5">
            <Button variant="primary" magnetic onClick={() => void done()}>
              Done
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

export function ProblemScreen({ state }: { state: AppStateSnapshot }) {
  const problem = state.problem!;

  const home = async (): Promise<void> => {
    await runAction(() => window.etherlink.clearResult());
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="mx-auto my-auto w-full max-w-xl px-8 py-8">
        <Card className="p-7">
          <div className="flex items-start gap-3.5">
            <AlertIcon className="mt-1 size-5 shrink-0 text-warn" />
            <div className="min-w-0">
              <p className="text-[13px] text-muted">Transfer stopped</p>
              <h1 className="font-display mt-1 text-[30px] leading-[1.12] font-semibold tracking-[-0.025em] text-ink">
                {problem.title}
              </h1>
              <p className="mt-2 text-[15px] leading-6 text-muted">{problem.message}</p>
            </div>
          </div>

          {problem.fix && (
            <div className="mt-5 border-t border-ink/10 pt-4">
              <p className="text-[13px] font-medium text-ink">What to do</p>
              <p className="mt-1 text-sm leading-6 text-muted">{problem.fix}</p>
            </div>
          )}

          <div className="mt-6 flex justify-end border-t border-ink/10 pt-5">
            <Button variant="primary" magnetic onClick={() => void home()}>
              Back to home
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

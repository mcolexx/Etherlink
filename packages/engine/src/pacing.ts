import { setTimeout as sleep } from "node:timers/promises";

export interface WritePacingOptions {
  /** Writes slower than this per chunk trigger a pause. Default 10 ms. */
  targetWriteMs?: number;
  /** Upper bound for the pause after one slow write. Default 100 ms. */
  maxDelayMs?: number;
  /** Test hook; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Adaptive receiver write pacing. Normal fast writes add no delay. When a
 * write takes longer than the target, pause for part of the excess so the
 * drive can drain its cache instead of being flooded by the next chunk.
 * This helps consumer SSDs (especially QLC) keep steady write speed after
 * their fast cache fills.
 */
export class WritePacer {
  private readonly targetWriteMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: WritePacingOptions = {}) {
    this.targetWriteMs = Math.max(0, options.targetWriteMs ?? 10);
    this.maxDelayMs = Math.max(0, options.maxDelayMs ?? 100);
    this.sleep =
      options.sleep ??
      (async (ms: number) => {
        await sleep(ms);
      });
  }

  /** Pause after a write that took durationMs, so the next write does not pile on. */
  async afterWrite(durationMs: number): Promise<void> {
    const excess = durationMs - this.targetWriteMs;
    if (excess <= 0) return;
    const delay = Math.min(this.maxDelayMs, Math.max(1, Math.round(excess)));
    if (delay > 0) await this.sleep(delay);
  }
}

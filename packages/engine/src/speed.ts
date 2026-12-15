/** Rolling-window speed and ETA calculation. */
export class SpeedMeter {
  private samples: Array<{ at: number; bytes: number }> = [];
  private readonly windowMs: number;

  constructor(windowMs = 5_000) {
    this.windowMs = windowMs;
  }

  /** Record cumulative bytes transferred at a point in time. */
  record(totalBytes: number, now = Date.now()): void {
    const last = this.samples[this.samples.length - 1];
    if (last && last.at === now) {
      last.bytes = totalBytes;
    } else if (!last || totalBytes >= last.bytes) {
      this.samples.push({ at: now, bytes: totalBytes });
    } else {
      this.samples = [{ at: now, bytes: totalBytes }];
    }
    while (this.samples.length > 2 && now - this.samples[0]!.at > this.windowMs) {
      this.samples.shift();
    }
  }

  bytesPerSecond(): number {
    if (this.samples.length < 2) return 0;
    const first = this.samples[0]!;
    const last = this.samples[this.samples.length - 1]!;
    const elapsed = (last.at - first.at) / 1000;
    if (elapsed <= 0) return 0;
    return Math.max(0, (last.bytes - first.bytes) / elapsed);
  }

  etaSeconds(remainingBytes: number): number | null {
    const speed = this.bytesPerSecond();
    if (speed <= 0) return null;
    return Math.max(0, remainingBytes / speed);
  }
}

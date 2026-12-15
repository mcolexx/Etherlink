import { describe, expect, it } from "vitest";
import { SpeedMeter } from "../src/index.js";

describe("SpeedMeter", () => {
  it("returns 0 before there are two samples", () => {
    const meter = new SpeedMeter();
    expect(meter.bytesPerSecond()).toBe(0);
    meter.record(0, 1000);
    expect(meter.bytesPerSecond()).toBe(0);
    expect(meter.etaSeconds(100)).toBeNull();
  });

  it("computes speed over a rolling window", () => {
    const meter = new SpeedMeter(5000);
    meter.record(0, 1000);
    meter.record(1_000_000, 2000);
    expect(meter.bytesPerSecond()).toBe(1_000_000);
    meter.record(2_000_000, 3000);
    expect(meter.bytesPerSecond()).toBe(1_000_000);
  });

  it("forgets samples older than the window", () => {
    const meter = new SpeedMeter(2000);
    meter.record(0, 0);
    meter.record(10_000_000, 1000);
    // 10 MB/s over the first second, then a slow second.
    meter.record(10_500_000, 2000);
    meter.record(11_000_000, 6000);
    // Old samples at t=0 and t=1000 are dropped; window only has t=2000..6000.
    expect(meter.bytesPerSecond()).toBeCloseTo((11_000_000 - 10_500_000) / 4, 5);
  });

  it("computes ETA from the current speed", () => {
    const meter = new SpeedMeter();
    meter.record(0, 0);
    meter.record(10_000_000, 1000);
    expect(meter.bytesPerSecond()).toBe(10_000_000);
    expect(meter.etaSeconds(30_000_000)).toBeCloseTo(3, 5);
  });

  it("resets when the counter goes backwards", () => {
    const meter = new SpeedMeter();
    meter.record(5000, 1000);
    meter.record(1000, 2000);
    expect(meter.bytesPerSecond()).toBe(0);
  });
});

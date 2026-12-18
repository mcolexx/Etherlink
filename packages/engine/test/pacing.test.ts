import { describe, expect, it } from "vitest";
import { WritePacer } from "../src/index.js";

describe("WritePacer", () => {
  it("adds no delay for writes at or below the target", async () => {
    const delays: number[] = [];
    const pacer = new WritePacer({
      targetWriteMs: 10,
      maxDelayMs: 100,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    await pacer.afterWrite(1);
    await pacer.afterWrite(10);
    expect(delays).toEqual([]);
  });

  it("pauses for the excess write time, capped at maxDelayMs", async () => {
    const delays: number[] = [];
    const pacer = new WritePacer({
      targetWriteMs: 10,
      maxDelayMs: 50,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    await pacer.afterWrite(35);
    await pacer.afterWrite(500);
    expect(delays).toEqual([25, 50]);
  });

  it("uses defaults that do not slow down fast writes", async () => {
    const pacer = new WritePacer();
    await expect(pacer.afterWrite(1)).resolves.toBeUndefined();
  });
});

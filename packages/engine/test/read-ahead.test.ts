import type { FileHandle } from "node:fs/promises";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readChunksAhead } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("readChunksAhead", () => {
  it("yields a file in ordered chunks", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "etherlink-readahead-"));
    tempDirs.push(dir);
    const file = path.join(dir, "data.bin");
    await fs.writeFile(file, "abcdefghij");
    const handle = await fs.open(file, "r");
    const chunks: string[] = [];
    try {
      for await (const chunk of readChunksAhead(handle, 3)) {
        chunks.push(chunk.toString());
      }
    } finally {
      await handle.close();
    }
    expect(chunks).toEqual(["abc", "def", "ghi", "j"]);
  });

  it("starts the next read before yielding the current chunk", async () => {
    const reads: number[] = [];
    const total = Buffer.from("abcdefgh");
    const handle = {
      read: async (buffer: Buffer, _offset: number, length: number, position: number) => {
        reads.push(position);
        const slice = total.subarray(position, position + length);
        slice.copy(buffer);
        return { bytesRead: slice.length, buffer };
      },
    } as unknown as FileHandle;
    const chunks: Buffer[] = [];
    const gen = readChunksAhead(handle, 4);
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(reads).toEqual([0, 4]);
    chunks.push(first.value as Buffer);
    const second = await gen.next();
    expect(second.done).toBe(false);
    expect(reads).toEqual([0, 4, 8]);
    chunks.push(second.value as Buffer);
    const third = await gen.next();
    expect(third.done).toBe(true);
    expect(Buffer.concat(chunks).toString()).toBe("abcdefgh");
  });
});

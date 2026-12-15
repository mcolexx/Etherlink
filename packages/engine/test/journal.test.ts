import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JournalStore } from "../src/index.js";

const tempDirs: string[] = [];

async function makeTemp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "etherlink-journal-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("JournalStore", () => {
  it("records entries per session and loads them sorted by index", async () => {
    const dir = await makeTemp();
    const store = JournalStore.forSession(dir, "session-abc");
    expect(store.filePath).toContain(".etherlink-journal-session-abc.json");
    expect(store.load()).toBeNull();

    store.record("session-abc", {
      index: 2,
      originalPath: "Folder/c.txt",
      finalPath: "Folder/c.txt",
      sha256: "c".repeat(64),
      size: 3,
    });
    store.record("session-abc", {
      index: 0,
      originalPath: "Folder/a.txt",
      finalPath: "Folder/a (1).txt",
      sha256: "a".repeat(64),
      size: 1,
    });
    // Writing the same index again replaces the entry instead of duplicating it.
    store.record("session-abc", {
      index: 0,
      originalPath: "Folder/a.txt",
      finalPath: "Folder/a (2).txt",
      sha256: "a".repeat(64),
      size: 1,
    });

    const loaded = store.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.sessionId).toBe("session-abc");
    expect(loaded!.entries.map((e) => e.index)).toEqual([0, 2]);
    expect(loaded!.entries[0]!.finalPath).toBe("Folder/a (2).txt");
    expect(loaded!.entries[1]!.sha256).toBe("c".repeat(64));
  });

  it("a new session starts from an empty journal", async () => {
    const dir = await makeTemp();
    const store = JournalStore.forSession(dir, "session-one");
    store.record("session-one", {
      index: 0,
      originalPath: "F/a.txt",
      finalPath: "F/a.txt",
      sha256: "a".repeat(64),
      size: 1,
    });
    const loaded = JournalStore.forSession(dir, "session-two").load();
    expect(loaded).toBeNull();
  });

  it("clears the journal file", async () => {
    const dir = await makeTemp();
    const store = JournalStore.forSession(dir, "session-clear");
    store.record("session-clear", {
      index: 0,
      originalPath: "F/a.txt",
      finalPath: "F/a.txt",
      sha256: "a".repeat(64),
      size: 1,
    });
    store.clear();
    expect(store.load()).toBeNull();
    store.clear(); // clearing twice is fine
  });

  it("returns null for a corrupt journal instead of throwing", async () => {
    const dir = await makeTemp();
    const store = JournalStore.forSession(dir, "session-bad");
    await fs.writeFile(store.filePath, "{not valid json", "utf8");
    expect(store.load()).toBeNull();
  });

  it("sanitizes the session id used in the file name", async () => {
    const dir = await makeTemp();
    const store = JournalStore.forSession(dir, "../../evil/session");
    expect(path.dirname(store.filePath)).toBe(dir);
  });
});

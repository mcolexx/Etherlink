import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlan, scanPath } from "../src/index.js";

const tempDirs: string[] = [];

async function makeTemp(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("scanPath", () => {
  it("scans a folder recursively with forward-slash paths under the root name", async () => {
    const base = await makeTemp("etherlink-scan-");
    const source = path.join(base, "My Folder");
    await fs.mkdir(path.join(source, "sub", "deeper"), { recursive: true });
    await fs.writeFile(path.join(source, "a.txt"), "hello");
    await fs.writeFile(path.join(source, "sub", "b.bin"), Buffer.alloc(1000, 1));
    await fs.writeFile(path.join(source, "sub", "deeper", "데이터.txt"), "unicode");
    await fs.writeFile(path.join(source, "zero.txt"), "");

    const result = await scanPath(source);
    expect(result.rootName).toBe("My Folder");
    expect(result.entries.map((e) => e.relativePath)).toEqual([
      "My Folder/a.txt",
      "My Folder/sub/b.bin",
      "My Folder/sub/deeper/데이터.txt",
      "My Folder/zero.txt",
    ]);
    expect(result.entries.map((e) => e.index)).toEqual([0, 1, 2, 3]);
    expect(result.entries.find((e) => e.relativePath.endsWith("b.bin"))!.size).toBe(1000);
    expect(result.totalBytes).toBe(5 + 1000 + 7 + 0);
    expect(result.problems).toEqual([]);
    for (const entry of result.entries) {
      expect(entry.relativePath.includes("\\")).toBe(false);
    }
  });

  it("scans a single file", async () => {
    const base = await makeTemp("etherlink-scan-file-");
    const file = path.join(base, "single.txt");
    await fs.writeFile(file, "abc");
    const result = await scanPath(file);
    expect(result.rootName).toBe("single.txt");
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]!.relativePath).toBe("single.txt");
    expect(result.totalBytes).toBe(3);
  });

  it("skips and reports symlinks (when the OS allows creating one)", async () => {
    const base = await makeTemp("etherlink-scan-link-");
    const source = path.join(base, "Folder");
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, "real.txt"), "real");
    const linkPath = path.join(source, "link.txt");
    let created = false;
    try {
      await fs.symlink(path.join(source, "real.txt"), linkPath, "file");
      created = true;
    } catch {
      created = false;
    }
    if (!created) return; // Windows without developer mode cannot create symlinks
    const result = await scanPath(source);
    expect(result.entries.map((e) => e.relativePath)).toEqual(["Folder/real.txt"]);
    expect(result.problems).toEqual([
      expect.objectContaining({ kind: "symlink", relativePath: "Folder/link.txt" }),
    ]);
  });

  it("builds a plan that feeds the transfer with sequential indices", async () => {
    const base = await makeTemp("etherlink-scan-plan-");
    const source = path.join(base, "Folder");
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, "one.txt"), "1");
    await fs.writeFile(path.join(source, "two.txt"), "22");
    const scan = await scanPath(source);
    const plan = buildPlan(scan, { invalidNames: "skip" });
    expect(plan.files.map((f) => f.index)).toEqual([0, 1]);
    expect(plan.totalBytes).toBe(3);
  });
});

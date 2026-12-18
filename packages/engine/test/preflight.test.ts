import { describe, expect, it } from "vitest";
import { buildPlan, type ScanResult } from "../src/index.js";

function entry(index: number, relativePath: string, size: number) {
  return {
    index,
    absPath: `C:/src/${relativePath}`,
    relativePath,
    size,
    mtimeMs: 1000 + index,
  };
}

function scan(entries: ReturnType<typeof entry>[]): ScanResult {
  return {
    rootAbs: "C:/src",
    rootName: "Folder",
    entries,
    problems: [],
    totalBytes: entries.reduce((sum, e) => sum + e.size, 0),
  };
}

const sample = scan([
  entry(0, "Folder/a.txt", 10),
  entry(1, "Folder/A.TXT", 20),
  entry(2, "Folder/CON.txt", 30),
  entry(3, "Folder/bad?.txt", 40),
  entry(4, "Folder/ok.txt", 50),
  entry(5, "Folder/.. leading.txt", 60),
]);

describe("buildPlan", () => {
  it("skips invalid names and auto-renames case-insensitive duplicates", () => {
    const plan = buildPlan(sample, { invalidNames: "skip" });
    expect(plan.files.map((f) => f.relativePath)).toEqual([
      "Folder/a.txt",
      "Folder/A (1).TXT",
      "Folder/ok.txt",
      "Folder/.. leading.txt",
    ]);
    expect(plan.files.map((f) => f.index)).toEqual([0, 1, 2, 3]);
    expect(plan.skipped.map((s) => s.relativePath)).toEqual(["Folder/CON.txt", "Folder/bad?.txt"]);
    expect(plan.skipped[0]!.reason).toContain("reserved-name");
    expect(plan.skipped[1]!.reason).toContain("forbidden-char");
    expect(plan.renamed).toEqual([
      { from: "Folder/A.TXT", to: "Folder/A (1).TXT", reason: "duplicate" },
    ]);
    expect(plan.totalBytes).toBe(10 + 20 + 50 + 60);
    expect(plan.rootName).toBe("Folder");
  });

  it("renames invalid names when asked", () => {
    const plan = buildPlan(sample, { invalidNames: "rename" });
    expect(plan.files.map((f) => f.relativePath)).toEqual([
      "Folder/a.txt",
      "Folder/A (1).TXT",
      "Folder/CON_.txt",
      "Folder/bad_.txt",
      "Folder/ok.txt",
      "Folder/.. leading.txt",
    ]);
    expect(plan.skipped).toEqual([]);
    expect(plan.files.filter((f) => f.renamed).map((f) => f.relativePath)).toEqual([
      "Folder/A (1).TXT",
      "Folder/CON_.txt",
      "Folder/bad_.txt",
    ]);
    expect(plan.totalBytes).toBe(210);
  });

  it("resolves a collision between a sanitized name and a real file", () => {
    const s = scan([entry(0, "Folder/CON.txt", 1), entry(1, "Folder/CON_.txt", 2)]);
    const plan = buildPlan(s, { invalidNames: "rename" });
    expect(plan.files.map((f) => f.relativePath)).toEqual([
      "Folder/CON_.txt",
      "Folder/CON_ (1).txt",
    ]);
    expect(plan.renamed.map((r) => r.reason)).toEqual(["invalid-name:reserved-name", "duplicate"]);
  });

  it("never rejects a whole batch for one bad name", () => {
    const s = scan([
      entry(0, "Folder/bad?.txt", 1),
      entry(1, "Folder/CON", 2),
      entry(2, "Folder/good.txt", 3),
      entry(3, 'Folder/quo"te.txt', 4),
    ]);
    const plan = buildPlan(s, { invalidNames: "skip" });
    expect(plan.files).toHaveLength(1);
    expect(plan.files[0]!.relativePath).toBe("Folder/good.txt");
    expect(plan.skipped).toHaveLength(3);
    expect(plan.totalBytes).toBe(3);
  });

  it("normalizes NFD names to NFC and reports the rename", () => {
    const nfd = "Folder/cafe\u0301.txt";
    const plan = buildPlan(scan([entry(0, nfd, 1)]), { invalidNames: "skip" });
    expect(plan.files).toHaveLength(1);
    expect(plan.files[0]!.relativePath).toBe("Folder/caf\u00e9.txt");
    expect(plan.renamed).toEqual([
      { from: nfd, to: "Folder/caf\u00e9.txt", reason: "unicode-normalized" },
    ]);
  });

  it("handles Unicode duplicates and keeps the first spelling", () => {
    const nfc = "Folder/caf\u00e9.txt";
    const nfd = "Folder/cafe\u0301.txt";
    const plan = buildPlan(scan([entry(0, nfc, 1), entry(1, nfd, 2)]), { invalidNames: "skip" });
    expect(plan.files).toHaveLength(2);
    expect(plan.files[0]!.relativePath).toBe(nfc);
    expect(plan.renamed).toHaveLength(1);
    expect(plan.renamed[0]!.reason).toBe("duplicate");
    expect(plan.files[1]!.relativePath).not.toBe(nfd);
    expect(plan.files[1]!.relativePath.toLowerCase()).not.toBe(nfc.toLowerCase());
  });
});

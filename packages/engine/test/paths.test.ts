import { describe, expect, it } from "vitest";
import {
  diskPath,
  findDuplicatePaths,
  fsPath,
  isReservedName,
  PathSafetyError,
  resolveSafePath,
  sanitizeRelativePath,
  sanitizeSegment,
  toExtendedPath,
  validateRelativePath,
} from "../src/index.js";

describe("validateRelativePath: valid paths", () => {
  const valid = [
    "a.txt",
    "Folder/sub/file.txt",
    "Folder/photo (1).jpg",
    "데이터/파일.txt",
    "Folder/日本語 ファイル.pdf",
    "a..b",
    " leading-space.txt",
    "trailing-space-inside .txt",
    "archive.tar.gz",
    ".gitignore",
    "COM0.txt",
    "LPT10.txt",
    "console.txt",
    "Folder/COM1folder/x.txt",
    "a".repeat(255),
  ];
  for (const path of valid) {
    it(`accepts ${JSON.stringify(path.slice(0, 60))}`, () => {
      expect(validateRelativePath(path)).toEqual({ ok: true });
    });
  }
});

describe("validateRelativePath: invalid paths", () => {
  const cases: Array<[string, string]> = [
    ["", "empty"],
    ["/etc/passwd", "leading-slash"],
    ["C:file.txt", "drive-letter"],
    ["C:/Windows/system32", "drive-letter"],
    ["a\\b.txt", "backslash"],
    ["\\\\server\\share", "backslash"],
    ["Folder/file\u0000.txt", "null-byte"],
    ["Folder/file\u001f.txt", "control-char"],
    ["Folder/file\u007f.txt", "control-char"],
    ["Folder//file.txt", "empty-segment"],
    ["Folder/", "empty-segment"],
    [".", "dot-segment"],
    ["..", "dot-segment"],
    ["Folder/../secret.txt", "dot-segment"],
    ["Folder/./file.txt", "dot-segment"],
    ["Folder/a<b.txt", "forbidden-char"],
    ["Folder/a>b.txt", "forbidden-char"],
    ['Folder/a"b.txt', "forbidden-char"],
    ["Folder/a|b.txt", "forbidden-char"],
    ["Folder/a?b.txt", "forbidden-char"],
    ["Folder/a*b.txt", "forbidden-char"],
    ["Folder/trailing-dot.", "trailing-dot-or-space"],
    ["Folder/trailing-space ", "trailing-dot-or-space"],
    ["Folder/dir./file.txt", "trailing-dot-or-space"],
    ["Folder/dir /file.txt", "trailing-dot-or-space"],
    ["CON", "reserved-name"],
    ["Folder/con.txt", "reserved-name"],
    ["Folder/PRN.log", "reserved-name"],
    ["Folder/Aux.tar.gz", "reserved-name"],
    ["Folder/NUL.txt", "reserved-name"],
    ["Folder/COM1", "reserved-name"],
    ["Folder/com9.txt", "reserved-name"],
    ["Folder/LPT1", "reserved-name"],
    ["lpt9.log", "reserved-name"],
    [`Folder/${"a".repeat(256)}`, "segment-too-long"],
  ];
  for (const [path, reason] of cases) {
    it(`rejects ${JSON.stringify(path.slice(0, 40))} as ${reason}`, () => {
      const result = validateRelativePath(path);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe(reason);
    });
  }
});

describe("reserved names", () => {
  it("detects reserved device names case-insensitively", () => {
    for (const name of [
      "CON",
      "con",
      "Con.txt",
      "PRN",
      "AUX",
      "NUL",
      "COM1",
      "com9.txt",
      "LPT1.log",
    ]) {
      expect(isReservedName(name), name).toBe(true);
    }
    for (const name of [
      "COM0",
      "COM10",
      "LPT0",
      "LPT10",
      "CONSOLE",
      "auxiliary.txt",
      "nul_",
      "a.CON",
    ]) {
      expect(isReservedName(name), name).toBe(false);
    }
  });
});

describe("case-insensitive duplicates", () => {
  it("finds duplicates ignoring case", () => {
    const duplicates = findDuplicatePaths([
      "Folder/Photo.JPG",
      "Folder/photo.jpg",
      "Folder/other.jpg",
    ]);
    expect(duplicates).toEqual([
      { path: "Folder/photo.jpg", duplicateOf: "Folder/Photo.JPG", index: 1 },
    ]);
  });

  it("treats NFC and NFD forms of the same name as duplicates", () => {
    const nfc = "Folder/caf\u00e9.txt";
    const nfd = "Folder/cafe\u0301.txt";
    expect(nfc).not.toBe(nfd);
    const duplicates = findDuplicatePaths([nfc, nfd]);
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]!.index).toBe(1);
  });

  it("returns nothing for distinct paths", () => {
    expect(findDuplicatePaths(["a/x.txt", "b/x.txt", "a/y.txt"])).toEqual([]);
  });
});

describe("sanitize", () => {
  it("fixes reserved names but keeps the extension", () => {
    expect(sanitizeSegment("CON")).toBe("CON_");
    expect(sanitizeSegment("con.txt")).toBe("con_.txt");
    expect(sanitizeSegment("COM1.tar.gz")).toBe("COM1_.tar.gz");
  });

  it("replaces forbidden characters and trims trailing dots and spaces", () => {
    expect(sanitizeSegment("a<b>c:d|e?f*g.txt")).toBe("a_b_c_d_e_f_g.txt");
    expect(sanitizeSegment("trail. . ")).toBe("trail");
    expect(sanitizeSegment("...")).toBe("_");
    expect(sanitizeSegment("")).toBe("_");
  });

  it("removes control characters and normalizes to NFC", () => {
    expect(sanitizeSegment("bad\u0000name\u001f.txt")).toBe("badname.txt");
    expect(sanitizeSegment("cafe\u0301.txt")).toBe("caf\u00e9.txt");
  });

  it("sanitizes every segment of a relative path", () => {
    expect(sanitizeRelativePath("Folder/CON.txt/a?b/c.")).toBe("Folder/CON_.txt/a_b/c");
  });

  it("keeps already valid paths unchanged", () => {
    for (const path of ["Folder/a.txt", "Folder/photo (1).jpg", "데이터/파일.txt"]) {
      expect(sanitizeRelativePath(path)).toBe(path);
    }
  });
});

describe("resolveSafePath", () => {
  const root = process.platform === "win32" ? "C:\\EtherLink\\Received" : "/tmp/etherlink-received";

  it("resolves a valid path inside the root", () => {
    const target = resolveSafePath(root, "Folder/sub/file.txt");
    expect(target.startsWith(root)).toBe(true);
    expect(target.endsWith("file.txt")).toBe(true);
  });

  for (const bad of [
    "",
    "../outside.txt",
    "Folder/../../outside.txt",
    "/abs/path",
    "C:/x",
    "a\\b",
    "NUL.txt",
    "Folder/file.",
  ]) {
    it(`throws PathSafetyError for ${JSON.stringify(bad)}`, () => {
      expect(() => resolveSafePath(root, bad)).toThrow(PathSafetyError);
    });
  }
});

describe("toExtendedPath", () => {
  it("prefixes Windows drive paths", () => {
    expect(toExtendedPath("C:/very/long/path/file.txt")).toBe(
      "\\\\?\\C:\\very\\long\\path\\file.txt",
    );
  });
  it("handles UNC paths", () => {
    expect(toExtendedPath("\\\\server\\share\\file.txt")).toBe(
      "\\\\?\\UNC\\server\\share\\file.txt",
    );
  });
  it("does not double-prefix", () => {
    expect(toExtendedPath("\\\\?\\C:\\x")).toBe("\\\\?\\C:\\x");
  });
});

describe("diskPath and fsPath", () => {
  const root = process.platform === "win32" ? "C:\\EtherLink\\Received" : "/tmp/etherlink-received";
  const longRel = `Folder/${"a".repeat(100)}/${"b".repeat(100)}/${"c".repeat(100)}/file.txt`;

  it("adds the extended prefix on Windows when the absolute path is long", () => {
    const result = diskPath(root, longRel);
    if (process.platform === "win32") expect(result.startsWith("\\\\?\\")).toBe(true);
    else expect(result).toBe(resolveSafePath(root, longRel));
  });

  it("keeps short paths unchanged and leaves non-Windows paths alone", () => {
    expect(fsPath(root)).toBe(root);
    expect(diskPath(root, "Folder/short.txt")).toBe(resolveSafePath(root, "Folder/short.txt"));
  });

  it("still rejects unsafe paths", () => {
    expect(() => diskPath(root, "../escape.txt")).toThrow(PathSafetyError);
  });
});

import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { findDuplicatePaths, fsPath, validateRelativePath } from "./paths.js";

export interface ScanEntry {
  index: number;
  absPath: string;
  relativePath: string;
  size: number;
  mtimeMs: number;
}

export type ScanProblemKind = "symlink" | "unreadable" | "invalid-name" | "duplicate";

export interface ScanProblem {
  kind: ScanProblemKind;
  relativePath: string;
  absPath: string;
  detail?: string;
}

export interface ScanResult {
  rootAbs: string;
  rootName: string;
  entries: ScanEntry[];
  problems: ScanProblem[];
  totalBytes: number;
}

function errnoCode(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" ? code : "unknown";
}

/**
 * Scan a file or folder. The returned entries are regular, readable files with
 * forward-slash relative paths that include the top-level name. Symlinks are
 * skipped and reported. Problems never reject the whole scan.
 */
export async function scanPath(rootAbsInput: string): Promise<ScanResult> {
  const rootAbs = path.resolve(rootAbsInput);
  const rootStat = await fs.lstat(fsPath(rootAbs));
  if (rootStat.isSymbolicLink()) throw new Error("cannot send a symbolic link");
  const rootName = path.basename(rootAbs);
  if (!rootName) throw new Error("cannot send a filesystem root");

  const entries: ScanEntry[] = [];
  const problems: ScanProblem[] = [];
  let totalBytes = 0;

  const addFile = async (absPath: string, relativePath: string): Promise<void> => {
    let stat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      stat = await fs.lstat(fsPath(absPath));
    } catch (err) {
      problems.push({ kind: "unreadable", relativePath, absPath, detail: errnoCode(err) });
      return;
    }
    if (stat.isSymbolicLink()) {
      problems.push({ kind: "symlink", relativePath, absPath });
      return;
    }
    if (!stat.isFile()) return;
    try {
      const handle = await fs.open(fsPath(absPath), "r");
      await handle.close();
    } catch (err) {
      problems.push({ kind: "unreadable", relativePath, absPath, detail: errnoCode(err) });
      return;
    }
    const validation = validateRelativePath(relativePath);
    if (!validation.ok) {
      problems.push({
        kind: "invalid-name",
        relativePath,
        absPath,
        detail: validation.reason ?? "invalid-name",
      });
    }
    entries.push({
      index: entries.length,
      absPath,
      relativePath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
    totalBytes += stat.size;
  };

  if (rootStat.isFile()) {
    await addFile(rootAbs, rootName);
  } else if (rootStat.isDirectory()) {
    const walk = async (dirAbs: string, relPrefix: string): Promise<void> => {
      let dirents: Dirent[];
      try {
        dirents = await fs.readdir(fsPath(dirAbs), { withFileTypes: true });
      } catch (err) {
        problems.push({
          kind: "unreadable",
          relativePath: relPrefix,
          absPath: dirAbs,
          detail: errnoCode(err),
        });
        return;
      }
      const sorted = [...dirents].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const dirent of sorted) {
        const abs = path.join(dirAbs, dirent.name);
        const rel = `${relPrefix}/${dirent.name}`;
        if (dirent.isSymbolicLink()) {
          problems.push({ kind: "symlink", relativePath: rel, absPath: abs });
          continue;
        }
        if (dirent.isDirectory()) {
          await walk(abs, rel);
          continue;
        }
        if (dirent.isFile()) {
          await addFile(abs, rel);
        }
      }
    };
    await walk(rootAbs, rootName);
  } else {
    throw new Error("path is neither a file nor a directory");
  }

  for (const duplicate of findDuplicatePaths(entries.map((e) => e.relativePath))) {
    const entry = entries[duplicate.index]!;
    problems.push({
      kind: "duplicate",
      relativePath: duplicate.path,
      absPath: entry.absPath,
      detail: `duplicate of ${duplicate.duplicateOf}`,
    });
  }

  return { rootAbs, rootName, entries, problems, totalBytes };
}

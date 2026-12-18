import { candidateName } from "./collision.js";
import { normalizeRelativePath, sanitizeRelativePath, validateRelativePath } from "./paths.js";
import type { ScanResult } from "./scanner.js";

export type InvalidNamePolicy = "skip" | "rename";

export interface PlannedFile {
  index: number;
  absPath: string;
  relativePath: string;
  size: number;
  mtimeMs: number;
  originalRelativePath: string;
  renamed: boolean;
}

export interface SkippedFile {
  absPath: string;
  relativePath: string;
  reason: string;
}

export interface RenamedFile {
  from: string;
  to: string;
  reason: string;
}

export interface TransferPlan {
  rootName: string;
  files: PlannedFile[];
  skipped: SkippedFile[];
  renamed: RenamedFile[];
  totalBytes: number;
}

function caseKey(relativePath: string): string {
  return relativePath.normalize("NFC").toLowerCase();
}

/**
 * Turn a scan into a transfer plan. Invalid Windows names are skipped or
 * renamed per policy. Case-insensitive duplicates are auto-renamed
 * Explorer-style ("photo (1).jpg"). One bad name never rejects the batch.
 */
export function buildPlan(
  scan: ScanResult,
  options: { invalidNames: InvalidNamePolicy },
): TransferPlan {
  const files: PlannedFile[] = [];
  const skipped: SkippedFile[] = [];
  const renamed: RenamedFile[] = [];
  const taken = new Set<string>();
  let totalBytes = 0;

  for (const entry of scan.entries) {
    let relativePath = normalizeRelativePath(entry.relativePath);
    let renameReason: string | null =
      relativePath !== entry.relativePath ? "unicode-normalized" : null;
    const validation = validateRelativePath(relativePath);
    if (!validation.ok) {
      const reason = `invalid-name:${validation.reason ?? "invalid"}`;
      if (options.invalidNames === "skip") {
        skipped.push({ absPath: entry.absPath, relativePath, reason });
        continue;
      }
      relativePath = sanitizeRelativePath(relativePath);
      const afterSanitize = validateRelativePath(relativePath);
      if (!afterSanitize.ok) {
        skipped.push({
          absPath: entry.absPath,
          relativePath,
          reason: `invalid-name:${afterSanitize.reason ?? "invalid"}`,
        });
        continue;
      }
      renameReason = reason;
    }

    if (taken.has(caseKey(relativePath))) {
      const slash = relativePath.lastIndexOf("/");
      const dir = slash === -1 ? "" : relativePath.slice(0, slash + 1);
      const name = slash === -1 ? relativePath : relativePath.slice(slash + 1);
      let attempt = 1;
      let candidate = `${dir}${candidateName(name, attempt)}`;
      while (taken.has(caseKey(candidate))) {
        attempt++;
        candidate = `${dir}${candidateName(name, attempt)}`;
      }
      relativePath = candidate;
      renameReason = "duplicate";
    }

    if (renameReason !== null && relativePath !== entry.relativePath) {
      renamed.push({ from: entry.relativePath, to: relativePath, reason: renameReason });
    }
    taken.add(caseKey(relativePath));
    files.push({
      index: files.length,
      absPath: entry.absPath,
      relativePath,
      size: entry.size,
      mtimeMs: entry.mtimeMs,
      originalRelativePath: entry.relativePath,
      renamed: relativePath !== entry.relativePath,
    });
    totalBytes += entry.size;
  }

  return { rootName: normalizeRelativePath(scan.rootName), files, skipped, renamed, totalBytes };
}

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fsPath } from "./paths.js";

/** Receiver-side resume journal: verified files of one session. */
export interface JournalEntry {
  index: number;
  originalPath: string;
  finalPath: string;
  sha256: string;
  size: number;
}

export interface JournalData {
  version: 1;
  sessionId: string;
  entries: JournalEntry[];
}

function isValidEntry(value: unknown): value is JournalEntry {
  if (value === null || typeof value !== "object") return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.index === "number" &&
    Number.isInteger(e.index) &&
    e.index >= 0 &&
    typeof e.originalPath === "string" &&
    typeof e.finalPath === "string" &&
    typeof e.sha256 === "string" &&
    typeof e.size === "number" &&
    e.size >= 0
  );
}

/**
 * Small JSON journal stored next to the received files. Written atomically
 * (temp + fsync + rename) after every committed file.
 */
export class JournalStore {
  readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  static forSession(receiveDir: string, sessionId: string): JournalStore {
    const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
    return new JournalStore(path.join(receiveDir, `.etherlink-journal-${safeSession}.json`));
  }

  load(): JournalData | null {
    try {
      const raw = fs.readFileSync(fsPath(this.filePath), "utf8");
      const data = JSON.parse(raw) as Partial<JournalData> | null;
      if (data?.version !== 1 || typeof data.sessionId !== "string") return null;
      if (!Array.isArray(data.entries)) return null;
      return {
        version: 1,
        sessionId: data.sessionId,
        entries: data.entries.filter(isValidEntry),
      };
    } catch {
      return null;
    }
  }

  save(data: JournalData): void {
    const target = fsPath(this.filePath);
    const temp = `${target}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
    const fd = fs.openSync(temp, "w");
    try {
      fs.writeSync(fd, JSON.stringify(data));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, target);
  }

  record(sessionId: string, entry: JournalEntry): void {
    const existing = this.load();
    const entries =
      existing && existing.sessionId === sessionId
        ? existing.entries.filter((e) => e.index !== entry.index)
        : [];
    entries.push(entry);
    entries.sort((a, b) => a.index - b.index);
    this.save({ version: 1, sessionId, entries });
  }

  clear(): void {
    try {
      fs.unlinkSync(fsPath(this.filePath));
    } catch {
      // already gone
    }
  }
}

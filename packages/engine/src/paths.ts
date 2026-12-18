import path from "node:path";
import { PathSafetyError } from "./errors.js";

/**
 * Path-safety rules from section 2 of the brief.
 * Relative paths on the wire always use forward slashes and include the
 * top-level folder name, e.g. "Photos/2024/img.jpg".
 */

export type PathProblem =
  | "empty"
  | "null-byte"
  | "leading-slash"
  | "drive-letter"
  | "backslash"
  | "control-char"
  | "empty-segment"
  | "dot-segment"
  | "forbidden-char"
  | "trailing-dot-or-space"
  | "reserved-name"
  | "segment-too-long";

export interface PathValidation {
  ok: boolean;
  reason?: PathProblem;
  segment?: string;
}

export const MAX_SEGMENT_BYTES = 255;

const FORBIDDEN_CHARS = /[<>:"|?*]/;
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** True for ASCII control characters (0x00–0x1F) and DEL (0x7F). */
function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function stripControlChars(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) out += text[i];
  }
  return out;
}

/** True for Windows reserved device names: CON, PRN, AUX, NUL, COM1-9, LPT1-9 (case-insensitive, with or without extension). */
export function isReservedName(segment: string): boolean {
  const trimmed = segment.replace(/[. ]+$/, "");
  const stem = trimmed.split(".")[0] ?? "";
  return RESERVED_NAMES.test(stem);
}

/** Validate one relative path. Returns ok:false with a reason for any rule broken. */
export function validateRelativePath(input: string): PathValidation {
  if (input.length === 0) return { ok: false, reason: "empty" };
  if (input.includes("\u0000")) return { ok: false, reason: "null-byte" };
  if (input.startsWith("/")) return { ok: false, reason: "leading-slash" };
  if (/^[A-Za-z]:/.test(input)) return { ok: false, reason: "drive-letter" };
  if (input.includes("\\")) return { ok: false, reason: "backslash" };
  if (hasControlChar(input)) return { ok: false, reason: "control-char" };

  const segments = input.split("/");
  for (const segment of segments) {
    if (segment.length === 0) return { ok: false, reason: "empty-segment", segment };
    if (segment === "." || segment === "..") return { ok: false, reason: "dot-segment", segment };
    if (FORBIDDEN_CHARS.test(segment)) return { ok: false, reason: "forbidden-char", segment };
    if (hasControlChar(segment)) return { ok: false, reason: "control-char", segment };
    if (/[. ]$/.test(segment)) return { ok: false, reason: "trailing-dot-or-space", segment };
    if (isReservedName(segment)) return { ok: false, reason: "reserved-name", segment };
    if (Buffer.byteLength(segment, "utf8") > MAX_SEGMENT_BYTES) {
      return { ok: false, reason: "segment-too-long", segment };
    }
  }
  return { ok: true };
}

/** Normalize a relative path to Unicode NFC (macOS hands out NFD names). */
export function normalizeRelativePath(input: string): string {
  return input.normalize("NFC");
}

export interface DuplicatePath {
  path: string;
  duplicateOf: string;
  index: number;
}

/**
 * Find paths that collide case-insensitively (Windows file systems are
 * case-insensitive). The first occurrence is kept; later ones are duplicates.
 */
export function findDuplicatePaths(paths: readonly string[]): DuplicatePath[] {
  const seen = new Map<string, string>();
  const duplicates: DuplicatePath[] = [];
  for (let index = 0; index < paths.length; index++) {
    const original = paths[index]!;
    const key = original.normalize("NFC").toLowerCase();
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, original);
    } else {
      duplicates.push({ path: original, duplicateOf: first, index });
    }
  }
  return duplicates;
}

/** Make one path segment valid for Windows. Deterministic, never returns an empty string. */
export function sanitizeSegment(segment: string): string {
  let out = stripControlChars(segment.normalize("NFC")).replace(/[<>:"|?*\\]/g, "_");
  out = out.replace(/[. ]+$/, "");
  if (out.length === 0) out = "_";
  if (isReservedName(out)) {
    const dot = out.indexOf(".");
    out = dot === -1 ? `${out}_` : `${out.slice(0, dot)}_${out.slice(dot)}`;
  }
  if (Buffer.byteLength(out, "utf8") > MAX_SEGMENT_BYTES) {
    const chars = Array.from(out);
    while (Buffer.byteLength(out, "utf8") > MAX_SEGMENT_BYTES && chars.length > 1) {
      chars.pop();
      out = chars.join("");
    }
  }
  return out;
}

/** Sanitize every segment of a relative path, keeping the "/" separators. */
export function sanitizeRelativePath(relativePath: string): string {
  return relativePath
    .split("/")
    .map((segment) => sanitizeSegment(segment))
    .join("/");
}

/**
 * Resolve a wire relative path under a root directory and prove the result
 * stays inside that root. Throws PathSafetyError on any violation.
 */
export function resolveSafePath(rootAbs: string, relativePath: string): string {
  const validation = validateRelativePath(relativePath);
  if (!validation.ok) {
    throw new PathSafetyError(
      `unsafe relative path (${validation.reason ?? "invalid"}): ${JSON.stringify(relativePath)}`,
    );
  }
  const root = path.resolve(rootAbs);
  const target = path.resolve(root, ...relativePath.split("/"));
  const rel = path.relative(root, target);
  if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new PathSafetyError(`path escapes the destination root: ${JSON.stringify(relativePath)}`);
  }
  return target;
}

/**
 * Convert an absolute Windows path to the extended-length form (\\?\C:\...)
 * so paths over 260 characters work without LongPathsEnabled.
 */
export function toExtendedPath(absPath: string): string {
  if (absPath.startsWith("\\\\?\\")) return absPath;
  const win = absPath.replace(/\//g, "\\");
  if (win.startsWith("\\\\")) return `\\\\?\\UNC\\${win.slice(2)}`;
  return `\\\\?\\${win}`;
}

/** Add the Windows extended-length prefix when an absolute path is long enough to need it. */
export function fsPath(absPath: string): string {
  if (absPath.startsWith("\\\\?\\")) return absPath;
  if (process.platform !== "win32") return absPath;
  if (absPath.length < 260) return absPath;
  return toExtendedPath(absPath);
}

/** Join a relative wire path onto a root, on disk, using the extended form on Windows when long. */
export function diskPath(rootAbs: string, relativePath: string): string {
  return fsPath(resolveSafePath(rootAbs, relativePath));
}

import fs from "node:fs/promises";
import path from "node:path";
import { fsPath } from "./paths.js";

/** Free bytes available at (or above) the given path, using statfs. */
export async function getFreeBytes(targetPath: string): Promise<number> {
  let current = path.resolve(targetPath);
  for (;;) {
    try {
      const stats = await fs.statfs(fsPath(current));
      return Number(stats.bavail) * Number(stats.bsize);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
      const parent = path.dirname(current);
      if (parent === current) return 0;
      current = parent;
    }
  }
}

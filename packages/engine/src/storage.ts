import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";

/** Write a private file atomically: temp file in the same directory, then rename. */
export async function writeFileAtomic(
  filePath: string,
  content: string,
  mode = 0o600,
): Promise<void> {
  const tempPath = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    await fs.writeFile(tempPath, content, { encoding: "utf8", mode });
    await fs.rename(tempPath, filePath);
  } catch (err) {
    await fs.unlink(tempPath).catch(() => {});
    throw err;
  }
}

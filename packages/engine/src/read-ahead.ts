import type { FileHandle } from "node:fs/promises";

/**
 * Read a file in chunks, starting the next disk read before the current chunk
 * is handed to the caller, so socket writes and disk reads overlap.
 */
export async function* readChunksAhead(
  handle: FileHandle,
  chunkSize: number,
): AsyncGenerator<Buffer> {
  const size = Math.max(1, chunkSize);
  const readAt = (position: number) => {
    const buffer = Buffer.allocUnsafe(size);
    return handle.read(buffer, 0, size, position).then(({ bytesRead }) => ({
      data: bytesRead === size ? buffer : buffer.subarray(0, bytesRead),
      bytesRead,
    }));
  };
  let position = 0;
  let pending = readAt(0);
  try {
    for (;;) {
      const current = await pending;
      if (current.bytesRead === 0) return;
      position += current.bytesRead;
      pending = readAt(position);
      yield current.data;
    }
  } finally {
    // Let any in-flight read settle before the caller closes the file handle.
    await pending.catch(() => {});
  }
}

import { open, stat } from "node:fs/promises";

export interface FileState {
  offset: number;
  /** bytes of an incomplete trailing line, kept until its newline arrives */
  carry: Buffer;
}

export const newFileState = (): FileState => ({ offset: 0, carry: Buffer.alloc(0) });

export interface ReadResult {
  /** bytes actually read from disk in this call */
  bytesRead: number;
  /** file shrank: caller must discard aggregates built from it and re-read from 0 */
  truncated: boolean;
}

const CHUNK = 1024 * 1024;
const NL = 0x0a;

/**
 * Reads only the bytes appended since the last call and feeds complete lines to onLine.
 * Splits on raw 0x0A so multi-byte UTF-8 characters cut at a chunk edge stay intact.
 */
export async function readAppended(
  path: string,
  state: FileState,
  onLine: (line: string) => void,
): Promise<ReadResult> {
  const { size } = await stat(path);
  if (size < state.offset) return { bytesRead: 0, truncated: true };
  if (size === state.offset) return { bytesRead: 0, truncated: false };

  const fh = await open(path, "r");
  let bytesRead = 0;
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    while (state.offset < size) {
      const want = Math.min(CHUNK, size - state.offset);
      const { bytesRead: n } = await fh.read(buf, 0, want, state.offset);
      if (n <= 0) break;
      bytesRead += n;
      state.offset += n;
      let data = state.carry.length ? Buffer.concat([state.carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      let start = 0;
      let idx: number;
      while ((idx = data.indexOf(NL, start)) !== -1) {
        if (idx > start) onLine(data.toString("utf8", start, idx));
        start = idx + 1;
      }
      // copy: buf is reused on the next iteration
      state.carry = Buffer.from(data.subarray(start));
      data = Buffer.alloc(0);
    }
  } finally {
    await fh.close();
  }
  return { bytesRead, truncated: false };
}

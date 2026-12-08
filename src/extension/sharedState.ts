import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WarnMemory } from "./resourceWarning";

// State shared by every VS Code window of this user (the "already warned" memory and the scan lock). It lives in a
// JSON file in the extension's global storage and is updated read-modify-write under a mkdir lock, because Memento
// (globalState) is cached per extension host and is not guaranteed to be live across windows.

export interface SharedFile {
  warn: WarnMemory;
  scanLock?: { by: string; until: number };
}

const LOCK_STALE_MS = 10_000;
const LOCK_ATTEMPTS = 40;
const LOCK_WAIT_MS = 25;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function sanitize(raw: unknown): SharedFile {
  const out: SharedFile = { warn: {} };
  if (typeof raw !== "object" || raw === null) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.warn === "object" && r.warn !== null && !Array.isArray(r.warn)) {
    for (const [k, v] of Object.entries(r.warn)) {
      const e = v as Record<string, unknown> | null;
      if (e && typeof e.percent === "number" && typeof e.at === "number" && (e.level === "warn" || e.level === "critical")) {
        out.warn[k] = { level: e.level, percent: e.percent, at: e.at, ignored: e.ignored === true };
      }
    }
  }
  const l = r.scanLock as Record<string, unknown> | undefined;
  if (l && typeof l.by === "string" && typeof l.until === "number") out.scanLock = { by: l.by, until: l.until };
  return out;
}

export class FileSharedState {
  private readonly file: string;
  private readonly lockDir: string;

  constructor(
    private readonly dir: string,
    private readonly now: () => number,
  ) {
    this.file = join(dir, "state.json");
    this.lockDir = join(dir, "lock");
  }

  /** Read-modify-write under the lock; a call that changes nothing skips the lock and the write. If the lock cannot be
   *  taken in about a second, fn still runs on the current content and its result is returned, but nothing is written
   *  (a warning must never be blocked by the lock). fn must be pure: it can run twice. */
  async update<T>(fn: (s: SharedFile) => { next: SharedFile; result: T }): Promise<T> {
    // Fast path for the common tick: when fn would change nothing there is no need to lock or write (fn must be pure,
    // it is run again under the lock when a change is needed). A change always goes through the lock, where the file
    // is re-read, so two windows racing for the same notification or scan cannot both win.
    const seen = await this.read();
    const first = fn(seen);
    if (JSON.stringify(first.next) === JSON.stringify(seen)) return first.result;
    await mkdir(this.dir, { recursive: true }).catch(() => undefined);
    const locked = await this.acquire();
    try {
      const { next, result } = fn(await this.read());
      if (locked) await this.write(next);
      return result;
    } finally {
      if (locked) await rm(this.lockDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async read(): Promise<SharedFile> {
    try {
      return sanitize(JSON.parse(await readFile(this.file, "utf8")));
    } catch {
      return { warn: {} };
    }
  }

  private async write(s: SharedFile): Promise<void> {
    const tmp = `${this.file}.${process.pid}.${this.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(s));
    for (let i = 0; ; i++) {
      try {
        await rename(tmp, this.file);
        return;
      } catch (e) {
        if (i >= 5) {
          await rm(tmp, { force: true }).catch(() => undefined);
          throw e;
        }
        await sleep(20);
      }
    }
  }

  private async acquire(): Promise<boolean> {
    for (let i = 0; i < LOCK_ATTEMPTS; i++) {
      try {
        await mkdir(this.lockDir);
        return true;
      } catch {
        try {
          const st = await stat(this.lockDir);
          if (this.now() - st.mtimeMs > LOCK_STALE_MS) await rm(this.lockDir, { recursive: true, force: true });
        } catch {
          // the lock vanished between mkdir and stat: just retry
        }
        await sleep(LOCK_WAIT_MS);
      }
    }
    return false;
  }
}

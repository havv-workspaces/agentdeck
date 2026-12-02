import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { Scanner } from "./scanner";

export interface WatchHandle {
  dispose(): void;
}

/**
 * fs.watch (recursive, debounced) plus a polling fallback: fs.watch can drop events,
 * and sessions/*.json status changes must be noticed too. Calls onChange only when
 * the scan actually changed something.
 */
export function startWatching(
  scanner: Scanner,
  onChange: () => void,
  opts: { debounceMs?: number; pollMs?: number } = {},
): WatchHandle {
  const debounceMs = opts.debounceMs ?? 300;
  const pollMs = opts.pollMs ?? 5000;
  let timer: NodeJS.Timeout | undefined;
  let disposed = false;
  const watchers: FSWatcher[] = [];

  const run = async () => {
    if (disposed) return;
    try {
      if (await scanner.scan()) onChange();
    } catch {
      // keep going; next tick retries
    }
  };
  const kick = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, debounceMs);
  };

  for (const sub of ["projects", "sessions"]) {
    try {
      const w = watch(join(scanner.claudeDir, sub), { recursive: true }, kick);
      w.on("error", () => undefined);
      watchers.push(w);
    } catch {
      // directory missing or recursive watch unsupported: polling covers it
    }
  }
  const poll = setInterval(() => void run(), pollMs);
  void run();

  return {
    dispose() {
      disposed = true;
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      for (const w of watchers) w.close();
    },
  };
}

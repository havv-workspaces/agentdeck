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
  opts: { debounceMs?: number; pollMs?: number; hiddenPollMs?: number; isVisible?: () => boolean } = {},
): WatchHandle {
  const debounceMs = opts.debounceMs ?? 300;
  const pollMs = opts.pollMs ?? 5000;
  const hiddenPollMs = opts.hiddenPollMs ?? 30_000;
  let timer: NodeJS.Timeout | undefined;
  let pollTimer: NodeJS.Timeout | undefined;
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
  // Adaptive poll: pollMs while a view is visible, hiddenPollMs otherwise (no isVisible = always pollMs).
  const schedule = () => {
    if (disposed) return;
    const visible = opts.isVisible ? opts.isVisible() : true;
    pollTimer = setTimeout(() => {
      void run().finally(schedule);
    }, visible ? pollMs : Math.max(pollMs, hiddenPollMs));
  };
  schedule();
  void run();

  return {
    dispose() {
      disposed = true;
      if (pollTimer) clearTimeout(pollTimer);
      if (timer) clearTimeout(timer);
      for (const w of watchers) w.close();
    },
  };
}

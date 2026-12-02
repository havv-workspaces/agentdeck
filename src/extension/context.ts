import type { ContextInfo } from "../shared/protocol";

// DEFAULTS ARE UNVERIFIED: thresholds and window sizes are not present in the jsonl data.
// They are user-configurable (agentdeck.contextThresholds / agentdeck.contextWindows).
export const DEFAULT_THRESHOLDS = { compact: 70, warn: 85 };
export const DEFAULT_WINDOWS: Record<string, number> = { default: 1000000 };

export interface ContextSettings {
  thresholds: { compact: number; warn: number };
  windows: Record<string, number>;
}

export function normalizeContextSettings(raw: {
  thresholds?: unknown;
  windows?: unknown;
}): ContextSettings {
  const t = (raw.thresholds ?? {}) as Record<string, unknown>;
  const pos = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : d);
  let compact = pos(t.compact, DEFAULT_THRESHOLDS.compact);
  let warn = pos(t.warn, DEFAULT_THRESHOLDS.warn);
  if (warn < compact) warn = compact;
  const windows: Record<string, number> = { ...DEFAULT_WINDOWS };
  if (raw.windows && typeof raw.windows === "object") {
    for (const [k, v] of Object.entries(raw.windows as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) windows[k] = v;
    }
  }
  compact = Math.min(compact, 100);
  return { thresholds: { compact, warn: Math.min(warn, 100) }, windows };
}

/** Longest key contained in the model name wins ("sonnet-5" matches "claude-sonnet-5-..."); else windows.default. */
export function windowMatch(model: string, windows: Record<string, number>): { window: number; assumed: boolean } {
  let best = "";
  for (const k of Object.keys(windows)) {
    if (k !== "default" && k && model.includes(k) && k.length > best.length) best = k;
  }
  if (best) return { window: windows[best]!, assumed: false };
  return { window: windows.default ?? DEFAULT_WINDOWS.default!, assumed: true };
}

export const windowFor = (model: string, windows: Record<string, number>): number => windowMatch(model, windows).window;

export function contextInfo(used: number, model: string, s: ContextSettings): ContextInfo {
  const { window, assumed } = windowMatch(model, s.windows);
  const percent = (used / window) * 100;
  const level = percent >= s.thresholds.warn ? "warn" : percent >= s.thresholds.compact ? "compact" : "ok";
  return { used, window, percent, level, windowAssumed: assumed };
}

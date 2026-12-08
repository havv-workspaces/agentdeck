// Resource warnings: pure decision logic (RAM and fixed drives over a threshold). No vscode import, no I/O.
// Anti-nag rules: warn once on crossing, re-warn only after +MIN_PERCENT_STEP points or the cooldown, and clear a
// resource only when it falls HYSTERESIS points below its threshold (so 74/76 oscillation warns once).

export interface ResourceSettings {
  enabled: boolean;
  ramPercent: number;
  diskPercent: number;
  criticalPercent: number;
  cooldownMinutes: number;
  /** drives not monitored, as "C:" */
  excludeDrives: string[];
}

export const RESOURCE_DEFAULTS: ResourceSettings = {
  enabled: true,
  ramPercent: 75,
  diskPercent: 75,
  criticalPercent: 90,
  cooldownMinutes: 30,
  excludeDrives: [],
};

export const HYSTERESIS = 5;
export const MIN_PERCENT_STEP = 5;
const MAX_DRIVES = 26;

export type Level = "ok" | "warn" | "critical";

export interface Sample {
  /** "ram" or "disk:C:" */
  id: string;
  kind: "ram" | "disk";
  label: string;
  usedPercent: number;
}

export interface WarnState {
  level: Level;
  /** percent at the last notification */
  percent: number;
  /** time of the last notification (ms) */
  at: number;
  ignored: boolean;
}
export type WarnMemory = Record<string, WarnState>;

export interface Alert {
  id: string;
  kind: "ram" | "disk";
  label: string;
  level: "warn" | "critical";
  percent: number;
}

const clampInt = (v: unknown, lo: number, hi: number, d: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;

export function normalizeResourceSettings(raw: Partial<Record<keyof ResourceSettings, unknown>>): ResourceSettings {
  const d = RESOURCE_DEFAULTS;
  const ramPercent = clampInt(raw.ramPercent, 1, 100, d.ramPercent);
  const diskPercent = clampInt(raw.diskPercent, 1, 100, d.diskPercent);
  const criticalPercent = Math.max(clampInt(raw.criticalPercent, 1, 100, d.criticalPercent), ramPercent, diskPercent);
  const drives = new Set<string>();
  if (Array.isArray(raw.excludeDrives)) {
    for (const v of raw.excludeDrives) {
      if (typeof v === "string" && /^[A-Za-z]:$/.test(v)) drives.add(v.toUpperCase());
      if (drives.size >= MAX_DRIVES) break;
    }
  }
  return {
    enabled: raw.enabled === false ? false : true,
    ramPercent,
    diskPercent,
    criticalPercent,
    cooldownMinutes: clampInt(raw.cooldownMinutes, 1, 10080, d.cooldownMinutes),
    excludeDrives: [...drives],
  };
}

const rank = (l: Level): number => (l === "ok" ? 0 : l === "warn" ? 1 : 2);

export interface Decision {
  /** what to notify now */
  toShow: Alert[];
  /** everything currently over its threshold (for colouring), notified or not */
  alerts: Alert[];
  memory: WarnMemory;
}

export function decideResourceWarnings(samples: Sample[], s: ResourceSettings, memory: WarnMemory, now: number): Decision {
  const toShow: Alert[] = [];
  const alerts: Alert[] = [];
  const next: WarnMemory = {};
  for (const sample of samples) {
    if (sample.kind === "disk" && s.excludeDrives.includes(sample.label.toUpperCase())) continue;
    const threshold = sample.kind === "ram" ? s.ramPercent : s.diskPercent;
    const pct = sample.usedPercent;
    const prev = memory[sample.id];
    const level: Level = pct >= s.criticalPercent ? "critical" : pct >= threshold ? "warn" : "ok";
    if (level === "ok") {
      // Inside the hysteresis band the state is kept (no alert, no new notification); below it, forgotten.
      if (prev && pct >= threshold - HYSTERESIS) next[sample.id] = prev;
      continue;
    }
    const alert: Alert = { id: sample.id, kind: sample.kind, label: sample.label, level, percent: pct };
    alerts.push(alert);
    if (!prev) {
      toShow.push(alert);
      next[sample.id] = { level, percent: pct, at: now, ignored: false };
    } else if (prev.ignored) {
      next[sample.id] = prev;
    } else if (rank(level) > rank(prev.level) || pct >= prev.percent + MIN_PERCENT_STEP || now - prev.at >= s.cooldownMinutes * 60_000) {
      toShow.push(alert);
      next[sample.id] = { level, percent: pct, at: now, ignored: false };
    } else {
      // Still over, nothing to say: remember the current level so a later climb back up counts as an escalation.
      next[sample.id] = { ...prev, level };
    }
  }
  return { toShow, alerts, memory: next };
}

/** Silences one resource until it falls below its threshold (the entry is dropped then). */
export function ignoreAlert(memory: WarnMemory, id: string): WarnMemory {
  const cur = memory[id];
  return cur ? { ...memory, [id]: { ...cur, ignored: true } } : { ...memory };
}

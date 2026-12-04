import { idleMinutesSince, isBusyStatus } from "../shared/idle";
import type { IdleHandoffConfig, ResolvedDir } from "./handoff/resolver";

// Idle-session warning: pure decision logic + a small orchestrator with injected effects (no vscode import,
// no network, never runs claude). Reads only numbers/status plus handoff file NAMES and mtimes.

export interface IdleSettings {
  enabled: boolean;
  idleMinutes: number;
  /** 0 = follow the plugin's remindAt */
  threshold: number;
  recentMinutes: number;
  cooldownMinutes: number;
}

/** Slash command copied by the "Copy" button (skill `handoff` of the session-handoff plugin). */
export const HANDOFF_COMMAND = "/session-handoff:handoff";

export const IDLE_DEFAULTS: IdleSettings = { enabled: true, idleMinutes: 15, threshold: 0, recentMinutes: 60, cooldownMinutes: 60 };
/** A session is warned again only after its context grew by at least this many percentage points. */
export const MIN_PERCENT_STEP = 5;

const clampInt = (v: unknown, lo: number, hi: number, d: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;

export function normalizeIdleSettings(raw: Partial<Record<keyof IdleSettings, unknown>>): IdleSettings {
  const t = raw.threshold;
  return {
    enabled: raw.enabled === false ? false : true,
    idleMinutes: clampInt(raw.idleMinutes, 1, 1440, IDLE_DEFAULTS.idleMinutes),
    threshold: typeof t === "number" && Number.isFinite(t) && t >= 1 && t <= 100 ? t : 0,
    recentMinutes: clampInt(raw.recentMinutes, 1, 10080, IDLE_DEFAULTS.recentMinutes),
    cooldownMinutes: clampInt(raw.cooldownMinutes, 1, 10080, IDLE_DEFAULTS.cooldownMinutes),
  };
}

export interface Candidate {
  sessionId: string;
  alive: boolean;
  status: string;
  /** epoch ms of the latest known activity */
  lastActivity: number;
  /** context usage percent; null when unknown */
  percent: number | null;
  /** display label "Name (id8)": local UI only */
  label: string;
  cwd: string;
}

export interface WarnState {
  lastAt: number;
  lastPercent: number;
}

/** Cheap checks that need no I/O: enabled, alive, not busy, idle long enough, percent known. */
export function idleNow(c: Candidate, s: IdleSettings, now: number): number | null {
  if (!s.enabled || !c.alive || c.percent === null || isBusyStatus(c.status)) return null;
  const m = idleMinutesSince(c.lastActivity, now);
  return m >= s.idleMinutes ? m : null;
}

/** Anti-nag: per-session cooldown, "ignore this session", and a required context growth since the last warning. */
export function allowedByHistory(percent: number, s: IdleSettings, state: WarnState | undefined, dismissed: boolean, now: number): boolean {
  if (dismissed) return false;
  if (!state) return true;
  if (now - state.lastAt < s.cooldownMinutes * 60000) return false;
  return percent >= state.lastPercent + MIN_PERCENT_STEP;
}

export type RecentState = "recent" | "none" | "unknown";

export interface WarnRequest {
  sessionId: string;
  label: string;
  percent: number;
  idleMin: number;
  /** true when the handoff folder could not be determined */
  unknownDir: boolean;
}
export type WarnChoice = "open" | "copy" | "ignore" | undefined;

export interface IdleDeps {
  now(): number;
  settings(): IdleSettings;
  pluginConfig(cwd: string): Promise<IdleHandoffConfig>;
  resolveDir(cwd: string, cfg: IdleHandoffConfig): ResolvedDir;
  recent(dir: string, now: number, recentMs: number): Promise<"recent" | "none">;
  /** shows the notification; resolves with the clicked button (undefined = closed) */
  show(req: WarnRequest): Promise<WarnChoice>;
  onChoice(choice: Exclude<WarnChoice, undefined>, req: WarnRequest): void;
}

export class IdleMonitor {
  private readonly state = new Map<string, WarnState>();
  private readonly dismissed = new Set<string>();
  private showing = false;

  constructor(private readonly d: IdleDeps) {}

  /** Call periodically with the current sessions. At most one notification is open at a time. */
  async check(sessions: Candidate[]): Promise<WarnRequest | null> {
    const now = this.d.now();
    const live = new Set(sessions.filter((s) => s.alive).map((s) => s.sessionId));
    for (const id of [...this.state.keys()]) if (!live.has(id)) this.state.delete(id);
    for (const id of [...this.dismissed]) if (!live.has(id)) this.dismissed.delete(id); // "ignore" lasts until the session ends
    if (this.showing) return null;
    const s = this.d.settings();

    const ordered = [...sessions].sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0));
    for (const c of ordered) {
      const idleMin = idleNow(c, s, now);
      if (idleMin === null || c.percent === null) continue;
      if (!allowedByHistory(c.percent, s, this.state.get(c.sessionId), this.dismissed.has(c.sessionId), now)) continue;

      // I/O only for sessions that passed every cheap check
      let cfg: IdleHandoffConfig | null = null;
      let recent: RecentState = "unknown";
      let dir: ResolvedDir | null = null;
      if (c.cwd) {
        try {
          cfg = await this.d.pluginConfig(c.cwd);
          dir = this.d.resolveDir(c.cwd, cfg);
          recent = await this.d.recent(dir.dir, now, s.recentMinutes * 60000);
        } catch {
          recent = "unknown";
        }
      }
      const threshold = s.threshold > 0 ? s.threshold : (cfg?.remindAt ?? 70);
      if (c.percent < threshold || recent === "recent") continue;

      const req: WarnRequest = { sessionId: c.sessionId, label: c.label, percent: Math.round(c.percent), idleMin, unknownDir: recent === "unknown" };
      this.state.set(c.sessionId, { lastAt: now, lastPercent: c.percent });
      this.showing = true;
      void this.d
        .show(req)
        .then((choice) => {
          if (choice === "ignore") this.dismissed.add(c.sessionId);
          if (choice) this.d.onChoice(choice, req);
        })
        .catch(() => undefined)
        .finally(() => {
          this.showing = false;
        });
      return req;
    }
    return null;
  }
}

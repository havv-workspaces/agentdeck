// Idle detection shared by the host (warning) and the webview (badge). Pure, no I/O.
//
// A session is "busy" when sessions/*.json `status` says it is working a turn. Only "busy" has been seen on a
// real machine; the other names below are ASSUMED (unverified). Any other value (e.g. "idle", "waiting") is
// treated as not busy. The idle time is measured from the latest activity we know: max(updatedAt,
// statusUpdatedAt, newest assistant record timestamp).

const BUSY = new Set(["busy", "working", "running", "thinking", "processing", "generating", "streaming"]);

export const isBusyStatus = (status: string): boolean => BUSY.has(status.trim().toLowerCase());

/** Whole minutes since `lastActivity` (epoch ms); 0 when unknown (lastActivity <= 0) or in the future. */
export function idleMinutesSince(lastActivity: number, now: number): number {
  if (!(lastActivity > 0)) return 0;
  return Math.max(0, Math.floor((now - lastActivity) / 60000));
}

/** Badge rule for the webview: alive, not busy, and idle for at least `threshold` minutes (0 = feature off). */
export function idleBadgeMinutes(s: { alive: boolean; status: string; lastActivity: number }, now: number, threshold: number): number {
  if (threshold <= 0 || !s.alive || isBusyStatus(s.status)) return 0;
  const m = idleMinutesSince(s.lastActivity, now);
  return m >= threshold ? m : 0;
}

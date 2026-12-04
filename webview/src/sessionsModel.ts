import { isBusyStatus } from "../../src/shared/idle";
import type { SessionRow } from "../../src/shared/protocol";

// Pure view model for the session list (kept out of the component so it can be unit-tested).

export interface SessionGroups {
  /** alive sessions (pid still exists): busy first, then most recent activity */
  open: SessionRow[];
  /** closed sessions, most recent first; empty unless `includeClosed` */
  closed: SessionRow[];
}

/**
 * "Open" = the existing `alive` flag (the pid in sessions/*.json still exists), whatever the status text is.
 * Closed sessions are only listed when `includeClosed` is on; totals elsewhere still count them.
 */
export function groupSessions(rows: SessionRow[], includeClosed: boolean): SessionGroups {
  const byRecent = (a: SessionRow, b: SessionRow) => b.lastActivity - a.lastActivity;
  const open = rows.filter((s) => s.alive).sort((a, b) => Number(isBusyStatus(b.status)) - Number(isBusyStatus(a.status)) || byRecent(a, b));
  const closed = includeClosed ? rows.filter((s) => !s.alive).sort(byRecent) : [];
  return { open, closed };
}

/** The "window assumed" note is shown once, only when an OPEN session uses the default window. Returns that window or null. */
export function assumedWindowNote(open: SessionRow[]): number | null {
  const s = open.find((x) => x.context?.windowAssumed);
  return s?.context ? s.context.window : null;
}

export const shortSessionId = (id: string): string => id.slice(0, 8);

import { describe, expect, it } from "vitest";
import type { SessionRow } from "../src/shared/protocol";
import { assumedWindowNote, groupSessions, shortSessionId } from "../webview/src/sessionsModel";

const row = (id: string, over: Partial<SessionRow> = {}): SessionRow => ({
  sessionId: id,
  title: "",
  repo: "r",
  model: "m",
  status: "idle",
  alive: true,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUSD: 0,
  costEstimated: false,
  costPartial: false,
  context: null,
  lastActivity: 0,
  ...over,
});
const ctx = (assumed: boolean, window = 1_000_000) => ({ used: 1, window, percent: 50, level: "ok" as const, windowAssumed: assumed });

describe("session list model", () => {
  const rows = [
    row("closed-new", { alive: false, status: "ended", lastActivity: 900 }),
    row("idle-old", { lastActivity: 100 }),
    row("busy-old", { status: "busy", lastActivity: 50 }),
    row("idle-new", { lastActivity: 800 }),
    row("odd-status", { status: "zzz-unknown", lastActivity: 700 }), // alive pid with a strange status is still open
    row("closed-old", { alive: false, status: "", lastActivity: 10 }),
  ];

  it("lists only live sessions by default", () => {
    const g = groupSessions(rows, false);
    expect(g.open.map((s) => s.sessionId)).toEqual(["busy-old", "idle-new", "odd-status", "idle-old"]);
    expect(g.closed).toEqual([]);
  });

  it("closed sessions appear in their own group, most recent first, only when requested", () => {
    const g = groupSessions(rows, true);
    expect(g.open).toHaveLength(4);
    expect(g.closed.map((s) => s.sessionId)).toEqual(["closed-new", "closed-old"]);
  });

  it("order: busy first, then most recent activity", () => {
    const g = groupSessions([row("a", { lastActivity: 5 }), row("b", { status: "busy", lastActivity: 1 }), row("c", { lastActivity: 9 })], false);
    expect(g.open.map((s) => s.sessionId)).toEqual(["b", "c", "a"]);
  });

  it("does not mutate the input", () => {
    const copy = rows.map((r) => r.sessionId);
    groupSessions(rows, true);
    expect(rows.map((r) => r.sessionId)).toEqual(copy);
  });

  it("window-assumed note: once, only for open sessions using the default window", () => {
    const open = [row("a", { context: ctx(false) }), row("b", { context: ctx(true, 1_000_000) }), row("c", { context: ctx(true, 1_000_000) })];
    expect(assumedWindowNote(open)).toBe(1_000_000); // a single number = a single note for the whole list
    expect(assumedWindowNote([row("a", { context: ctx(false) }), row("n", { context: null })])).toBeNull();
    // a closed session with an assumed window does not trigger the note (it is not in `open`)
    const g = groupSessions([row("x", { alive: false, context: ctx(true) }), row("y", { context: ctx(false) })], true);
    expect(assumedWindowNote(g.open)).toBeNull();
  });

  it("short id", () => {
    expect(shortSessionId("0123456789abcdef")).toBe("01234567");
  });
});

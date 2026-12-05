import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { effectiveHandoffConfig, recentHandoff, resolveHandoffDir, safeSlug } from "../src/extension/handoff/resolver";
import {
  type Candidate,
  HANDOFF_COMMAND,
  IDLE_DEFAULTS,
  IdleMonitor,
  type IdleDeps,
  type IdleSettings,
  type WarnChoice,
  type WarnRequest,
  allowedByHistory,
  idleNow,
  normalizeIdleSettings,
} from "../src/extension/idleWarning";
import { validateSetting } from "../src/extension/settingsService";
import { idleBadgeMinutes, idleMinutesSince, isBusyStatus } from "../src/shared/idle";
import { tmpDir } from "./helpers";

const MIN = 60000;
const posix = (p: string) => p.replace(/\\/g, "/");

async function repo(root: string, ...parts: string[]): Promise<string> {
  const d = join(root, ...parts);
  await mkdir(join(d, ".git"), { recursive: true });
  return d;
}

describe("resolver mirrors the plugin's paths.ts", () => {
  it("slug", () => {
    expect(safeSlug("my repo!")).toBe("my-repo");
    expect(safeSlug("node/apps/agentdeck")).toBe("node-apps-agentdeck");
    expect(safeSlug("...")).toBe("project");
  });

  it("global default, ~/x, absolute, relative", async () => {
    const root = await tmpDir();
    const home = join(root, "home");
    const proj = await repo(root, "proj");
    const cwd = join(proj, "src");
    await mkdir(cwd, { recursive: true });
    const abs = join(root, "abs-handoffs");
    const cases: [string, boolean, string, boolean][] = [
      ["~/.claude/session-handoff", false, join(home, ".claude", "session-handoff", "proj"), true],
      ["~/x", false, join(home, "x", "proj"), true],
      ["~/x", true, join(home, "x", "proj"), true], // perSubmodule is irrelevant for global dirs
      [posix(abs), false, join(abs, "proj"), true],
      [".claude/handoff", false, join(proj, ".claude", "handoff"), false],
      ["docs/handoff", true, join(proj, "docs", "handoff"), false],
    ];
    for (const [handoffDir, perSubmodule, want, isGlobal] of cases) {
      const r = resolveHandoffDir(cwd, { handoffDir, perSubmodule }, home);
      expect(r.dir, `${handoffDir} ${perSubmodule}`).toBe(want);
      expect(r.global).toBe(isGlobal);
    }
  });

  it("submodule: perSubmodule inside/outside, global slug from the submodule path", async () => {
    const root = await tmpDir();
    const home = join(root, "home");
    const top = await repo(root, "workspaces");
    await writeFile(join(top, ".gitmodules"), '[submodule "a"]\n\tpath = node/apps/agentdeck\n\turl = x\n');
    const sub = await repo(top, "node", "apps", "agentdeck");
    const cwd = join(sub, "src");
    await mkdir(cwd, { recursive: true });
    const r1 = resolveHandoffDir(cwd, { handoffDir: "docs/handoff", perSubmodule: true }, home);
    expect(r1).toMatchObject({ isSubmodule: true, submodulePath: "node/apps/agentdeck", dir: join(sub, "docs", "handoff") });
    const r2 = resolveHandoffDir(cwd, { handoffDir: "docs/handoff", perSubmodule: false }, home);
    expect(r2.dir).toBe(join(top, "docs", "handoff"));
    const r3 = resolveHandoffDir(cwd, { handoffDir: "~/.claude/session-handoff", perSubmodule: false }, home);
    expect(r3.dir).toBe(join(home, ".claude", "session-handoff", "node-apps-agentdeck"));
    // a repo that is NOT listed in the parent's .gitmodules is its own root
    const other = await repo(top, "vendor", "lib");
    const r4 = resolveHandoffDir(other, { handoffDir: "~/.claude/session-handoff", perSubmodule: false }, home);
    expect(r4).toMatchObject({ isSubmodule: false, projectSlug: "lib" });
  });

  it("effective config: defaults < user < root repo < submodule; remindAt >= autoAt resets", async () => {
    const root = await tmpDir();
    const claudeHome = join(root, "claude");
    const top = await repo(root, "ws");
    await writeFile(join(top, ".gitmodules"), "[submodule a]\n\tpath = sub\n");
    const sub = await repo(top, "sub");
    await mkdir(claudeHome, { recursive: true });
    expect(await effectiveHandoffConfig(sub, claudeHome)).toEqual({ handoffDir: "~/.claude/session-handoff", perSubmodule: false, remindAt: 70 });
    await writeFile(join(claudeHome, "session-handoff.json"), JSON.stringify({ remindAt: 60, handoffDir: "~/u" }));
    expect((await effectiveHandoffConfig(sub, claudeHome)).remindAt).toBe(60);
    await mkdir(join(top, ".claude"), { recursive: true });
    await writeFile(join(top, ".claude", "session-handoff.json"), JSON.stringify({ remindAt: 55, perSubmodule: true }));
    expect((await effectiveHandoffConfig(sub, claudeHome)).remindAt).toBe(60); // project remindAt ignored (plugin 0.2.1)
    await mkdir(join(sub, ".claude"), { recursive: true });
    await writeFile(join(sub, ".claude", "session-handoff.json"), JSON.stringify({ handoffDir: "docs/handoff" }));
    expect(await effectiveHandoffConfig(sub, claudeHome)).toEqual({ handoffDir: "docs/handoff", perSubmodule: true, remindAt: 60 });
    await writeFile(join(claudeHome, "session-handoff.json"), JSON.stringify({ remindAt: 90, autoAt: 80 }));
    expect((await effectiveHandoffConfig(sub, claudeHome)).remindAt).toBe(70); // both reset like the plugin
    await writeFile(join(claudeHome, "session-handoff.json"), JSON.stringify({ remindAt: 60, handoffDir: "~/u" }));
    await writeFile(join(sub, ".claude", "session-handoff.json"), "{ broken");
    expect((await effectiveHandoffConfig(sub, claudeHome)).remindAt).toBe(60); // broken layer ignored
    await writeFile(join(sub, ".claude", "session-handoff.json"), JSON.stringify({ handoffDir: "~/.claude/commands", mode: "auto", remindAt: 1 }));
    expect(await effectiveHandoffConfig(sub, claudeHome)).toMatchObject({ handoffDir: "~/u", remindAt: 60 }); // malicious project file ignored
  });

  it("recentHandoff uses names and mtimes only", async () => {
    const dir = await tmpDir();
    const now = Date.now();
    expect(await recentHandoff(join(dir, "missing"), now, 60 * MIN)).toBe("none");
    expect(await recentHandoff(dir, now, 60 * MIN)).toBe("none");
    await writeFile(join(dir, "_shared.md"), "SENTINEL_SHARED");
    expect(await recentHandoff(dir, now, 60 * MIN)).toBe("none"); // _shared.md does not count
    await writeFile(join(dir, "notes.txt"), "SENTINEL_TXT");
    expect(await recentHandoff(dir, now, 60 * MIN)).toBe("none");
    const f = join(dir, "task-1.md");
    await writeFile(f, "SENTINEL_HANDOFF_BODY");
    expect(await recentHandoff(dir, now, 60 * MIN)).toBe("recent");
    const old = new Date(now - 3 * 3600_000);
    await utimes(f, old, old);
    expect(await recentHandoff(dir, now, 60 * MIN)).toBe("none");
    await writeFile(join(dir, "INDEX.md"), "SENTINEL_INDEX");
    expect(await recentHandoff(dir, now, 60 * MIN)).toBe("recent"); // INDEX.md counts
    expect(await recentHandoff(dir, now, 1)).toMatch(/recent|none/);
  });
});

describe("idle helpers and settings", () => {
  it("busy status, idle minutes, badge", () => {
    expect(isBusyStatus("busy")).toBe(true);
    expect(isBusyStatus(" Working ")).toBe(true);
    expect(isBusyStatus("idle")).toBe(false);
    expect(isBusyStatus("")).toBe(false);
    expect(idleMinutesSince(0, 1e9)).toBe(0);
    expect(idleMinutesSince(1000, 1000 + 90_000)).toBe(1);
    const now = 100 * MIN;
    expect(idleBadgeMinutes({ alive: true, status: "idle", lastActivity: now - 20 * MIN }, now, 15)).toBe(20);
    expect(idleBadgeMinutes({ alive: true, status: "busy", lastActivity: now - 20 * MIN }, now, 15)).toBe(0);
    expect(idleBadgeMinutes({ alive: false, status: "idle", lastActivity: now - 20 * MIN }, now, 15)).toBe(0);
    expect(idleBadgeMinutes({ alive: true, status: "idle", lastActivity: now - 5 * MIN }, now, 15)).toBe(0);
    expect(idleBadgeMinutes({ alive: true, status: "idle", lastActivity: now - 20 * MIN }, now, 0)).toBe(0);
  });

  it("normalizeIdleSettings clamps and defaults", () => {
    expect(normalizeIdleSettings({})).toEqual(IDLE_DEFAULTS);
    expect(normalizeIdleSettings({ idleMinutes: 99999, threshold: 150, recentMinutes: -3, cooldownMinutes: "x", enabled: false })).toEqual({
      enabled: false,
      idleMinutes: 1440,
      threshold: 0,
      recentMinutes: 1,
      cooldownMinutes: 60,
    });
    expect(normalizeIdleSettings({ threshold: 80 }).threshold).toBe(80);
  });

  it("webview setting writes are validated", () => {
    const ok = (k: string, v: unknown) => validateSetting(k, v).ok;
    expect(ok("idleWarning.enabled", false)).toBe(true);
    expect(ok("idleWarning.enabled", "no")).toBe(false);
    expect(ok("idleWarning.idleMinutes", 15)).toBe(true);
    expect(ok("idleWarning.idleMinutes", 0)).toBe(false);
    expect(ok("idleWarning.idleMinutes", 1441)).toBe(false);
    expect(ok("idleWarning.idleMinutes", 1.5)).toBe(false);
    expect(ok("idleWarning.threshold", 0)).toBe(true);
    expect(ok("idleWarning.threshold", 100)).toBe(true);
    expect(ok("idleWarning.threshold", 101)).toBe(false);
    expect(ok("idleWarning.recentMinutes", 60)).toBe(true);
    expect(ok("idleWarning.cooldownMinutes", 0)).toBe(false);
    expect(ok("idleWarning.other", 1)).toBe(false);
  });
});

describe("decision logic (fake clock)", () => {
  const S: IdleSettings = { ...IDLE_DEFAULTS };
  const cand = (over: Partial<Candidate> = {}): Candidate => ({
    sessionId: "s1",
    alive: true,
    status: "idle",
    lastActivity: 0,
    percent: 80,
    label: "Fix bug (s1abcdef)",
    cwd: "/w/p",
    ...over,
  });

  it("idleNow: enabled, alive, not busy, idle long enough, percent known", () => {
    const now = 1000 * MIN;
    const c = cand({ lastActivity: now - 20 * MIN });
    expect(idleNow(c, S, now)).toBe(20);
    expect(idleNow(c, { ...S, enabled: false }, now)).toBeNull();
    expect(idleNow({ ...c, alive: false }, S, now)).toBeNull();
    expect(idleNow({ ...c, status: "busy" }, S, now)).toBeNull();
    expect(idleNow({ ...c, percent: null }, S, now)).toBeNull();
    expect(idleNow({ ...c, lastActivity: now - 14 * MIN }, S, now)).toBeNull();
    expect(idleNow({ ...c, lastActivity: now - 15 * MIN }, S, now)).toBe(15);
  });

  it("allowedByHistory: cooldown, +5 points, dismissed", () => {
    const st = { lastAt: 0, lastPercent: 80 };
    expect(allowedByHistory(90, S, undefined, false, 0)).toBe(true);
    expect(allowedByHistory(90, S, st, false, 30 * MIN)).toBe(false); // cooldown
    expect(allowedByHistory(82, S, st, false, 61 * MIN)).toBe(false); // grew < 5
    expect(allowedByHistory(85, S, st, false, 61 * MIN)).toBe(true);
    expect(allowedByHistory(99, S, st, true, 999 * MIN)).toBe(false); // dismissed
  });

  function harness(over: { cfg?: { remindAt: number }; recent?: "recent" | "none"; throws?: boolean; settings?: Partial<IdleSettings> } = {}) {
    let now = 1_000_000 * MIN;
    const shown: WarnRequest[] = [];
    const resolvers: ((c: WarnChoice) => void)[] = [];
    const chosen: string[] = [];
    let settings = { ...S, ...over.settings };
    const deps: IdleDeps = {
      now: () => now,
      settings: () => settings,
      pluginConfig: async () => {
        if (over.throws) throw new Error("boom SENTINEL_CFG");
        return { handoffDir: "~/.claude/session-handoff", perSubmodule: false, remindAt: over.cfg?.remindAt ?? 70 };
      },
      resolveDir: (cwd) => ({ scopeRoot: cwd, rootRepo: cwd, isSubmodule: false, global: true, projectSlug: "p", dir: "/h/p" }),
      recent: async () => over.recent ?? "none",
      show: (req) => {
        shown.push(req);
        return new Promise<WarnChoice>((r) => resolvers.push(r));
      },
      onChoice: (c) => void chosen.push(c),
    };
    const m = new IdleMonitor(deps);
    const tick = async (cs: Candidate[]) => {
      const r = await m.check(cs);
      await Promise.resolve();
      return r;
    };
    const answer = async (c: WarnChoice) => {
      resolvers.shift()?.(c);
      await new Promise((r) => setTimeout(r, 0));
    };
    return { m, tick, answer, shown, chosen, advance: (ms: number) => (now += ms), nowFn: () => now, set: (s: Partial<IdleSettings>) => (settings = { ...settings, ...s }) };
  }

  it("warns once for an idle, high-context session without a recent handoff", async () => {
    const h = harness();
    const c = () => cand({ lastActivity: h.nowFn() - 20 * MIN });
    const r = await h.tick([c()]);
    expect(r).toMatchObject({ sessionId: "s1", percent: 80, idleMin: 20, unknownDir: false, label: "Fix bug (s1abcdef)" });
    expect(h.shown).toHaveLength(1);
    // one notification at a time, even for another session
    expect(await h.tick([c(), cand({ sessionId: "s2", percent: 95, lastActivity: h.nowFn() - 30 * MIN })])).toBeNull();
    await h.answer("open");
    expect(h.chosen).toEqual(["open"]);
    h.advance(5 * MIN);
    expect(await h.tick([c()])).toBeNull(); // cooldown
  });

  it("not busy, below threshold (plugin remindAt or override), recent handoff: no warning", async () => {
    const base = (over: Partial<Candidate>, hh = harness()) => ({ hh, run: () => hh.tick([cand({ lastActivity: hh.nowFn() - 20 * MIN, ...over })]) });
    expect(await base({ status: "busy" }).run()).toBeNull();
    expect(await base({ percent: 69 }).run()).toBeNull();
    expect(await base({ percent: 69 }, harness({ cfg: { remindAt: 60 } })).run()).not.toBeNull();
    expect(await base({ percent: 79 }, harness({ cfg: { remindAt: 60 }, settings: { threshold: 90 } })).run()).toBeNull(); // own setting wins
    expect(await base({ percent: 91 }, harness({ cfg: { remindAt: 95 }, settings: { threshold: 90 } })).run()).not.toBeNull();
    expect(await base({}, harness({ recent: "recent" })).run()).toBeNull();
    expect(await base({ alive: false }).run()).toBeNull();
  });

  it("unknown handoff folder still warns, flagged as unknown", async () => {
    const h1 = harness({ throws: true });
    const r1 = await h1.tick([cand({ lastActivity: h1.nowFn() - 20 * MIN })]);
    expect(r1?.unknownDir).toBe(true);
    expect(JSON.stringify(r1)).not.toContain("SENTINEL");
    const h2 = harness();
    const r2 = await h2.tick([cand({ cwd: "", lastActivity: h2.nowFn() - 20 * MIN })]);
    expect(r2?.unknownDir).toBe(true);
  });

  it("re-warns only after cooldown AND +5 points; 'ignore' lasts until the session ends", async () => {
    const h = harness();
    const c = (p: number) => cand({ percent: p, lastActivity: h.nowFn() - 20 * MIN });
    await h.tick([c(80)]);
    await h.answer(undefined);
    h.advance(61 * MIN);
    expect(await h.tick([c(83)])).toBeNull(); // not enough growth
    expect(await h.tick([c(86)])).not.toBeNull();
    await h.answer("ignore");
    h.advance(500 * MIN);
    expect(await h.tick([c(99)])).toBeNull(); // dismissed
    // session ends (no longer alive) -> memory is dropped
    await h.tick([cand({ alive: false })]);
    expect(await h.tick([c(99)])).not.toBeNull();
  });

  it("copy button text is the plugin skill command; nothing from files or conversations reaches the request", async () => {
    expect(HANDOFF_COMMAND).toBe("/session-handoff:handoff");
    const h = harness();
    const r = await h.tick([cand({ cwd: "/w/SENTINEL_CWD", lastActivity: h.nowFn() - 20 * MIN })]);
    expect(Object.keys(r!).sort()).toEqual(["idleMin", "label", "percent", "sessionId", "unknownDir"]);
    expect(JSON.stringify(r)).not.toContain("SENTINEL");
  });
});

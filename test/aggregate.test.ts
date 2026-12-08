import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RepoAssigner } from "../src/extension/assign";
import { contextInfo, normalizeContextSettings } from "../src/extension/context";
import { Scanner } from "../src/extension/scanner";
import { buildSnapshot, normalizePricing } from "../src/extension/snapshot";
import { startWatching } from "../src/extension/watcher";
import type { Snapshot } from "../src/shared/protocol";
import { appendLines, assistantLine, tmpDir } from "./helpers";

const fixture = join(__dirname, "fixtures", "session-a.jsonl");
const ms = "D:/Workspaces/go/apps/microservice";
const resume = "D:/Workspaces/react/apps/my-resume";

async function makeClaudeDir() {
  const dir = await tmpDir();
  await mkdir(join(dir, "projects", "p1", "sess-a", "subagents"), { recursive: true });
  await mkdir(join(dir, "sessions"), { recursive: true });
  await copyFile(fixture, join(dir, "projects", "p1", "sess-a.jsonl"));
  await appendLines(join(dir, "projects", "p1", "sess-a", "subagents", "agent-ag1.jsonl"), [
    assistantLine({ sessionId: "sess-a", id: "sub_1", cwd: "D:\\Workspaces\\go\\apps\\microservice", input: 3, output: 4, sidechain: true, agentId: "ag1", ts: "2026-12-01T10:06:00.000Z" }),
  ]);
  await writeFile(
    join(dir, "projects", "p1", "sess-a", "subagents", "agent-ag1.meta.json"),
    JSON.stringify({ agentType: "Explore", model: "claude-fake-1", finished: true, description: "SENTINEL_META_DESC", toolUseId: "SENTINEL_TU" }),
  );
  await writeFile(
    join(dir, "sessions", "1.json"),
    JSON.stringify({ pid: 4242, sessionId: "sess-a", cwd: "D:\\Workspaces\\go\\apps\\microservice", status: "busy", name: "SENTINEL_SESSION_NAME", nameSource: "SENTINEL_SRC", messagingSocketPath: "SENTINEL_SOCK" }),
  );
  return dir;
}

const mk = (sc: Scanner, over: Partial<Parameters<typeof buildSnapshot>[0]> = {}): Snapshot =>
  buildSnapshot({
    store: sc.store,
    sessionFiles: sc.sessionFiles,
    metas: sc.metas,
    assigner: new RepoAssigner([ms, resume], "D:/Workspaces"),
    context: normalizeContextSettings({ windows: { default: 2500 } }),
    pricing: {},
    hardware: { ramTotal: 1, ramFree: 1, ramUsedPercent: 0, disks: [], disksComplete: true, topProcesses: null, alerts: [], cpuPercent: null, gpu: "n/a" },
    capacity: () => ({ kind: "hidden" }),
    isAlive: () => true,
    now: Date.parse("2026-12-01T12:00:00Z"),
    ...over,
  });

describe("scanner + snapshot", () => {
  it("dedupes streamed messages, takes latest cost-state, assigns repos per line cwd", async () => {
    const dir = await makeClaudeDir();
    const sc = new Scanner(dir);
    expect(await sc.scan()).toBe(true);
    const snap = mk(sc);
    const s = snap.sessions.find((x) => x.sessionId === "sess-a")!;
    // msg_1 counted once; sidechain 3/4 included in session total
    expect(s.tokens).toEqual({ input: 18, output: 54, cacheRead: 3000, cacheWrite: 100 });
    expect(s.costUSD).toBe(0.75);
    expect(s.alive).toBe(true);
    expect(s.status).toBe("busy");
    expect(snap.totals.runningSessions).toBe(1);
    const labels = snap.repos.map((r) => r.label).sort();
    expect(labels).toEqual(["go/apps/microservice", "react/apps/my-resume"]);
    const resumeRow = snap.repos.find((r) => r.label === "react/apps/my-resume")!;
    expect(resumeRow.total).toEqual({ input: 5, output: 30, cacheRead: 2000, cacheWrite: 0 });
    expect(resumeRow.today.input).toBe(5);
    const a = snap.agents[0]!;
    expect(a).toMatchObject({ agentId: "ag1", agentType: "Explore", finished: true });
  });

  it("computes context percent and compact/warn levels", async () => {
    const dir = await makeClaudeDir();
    const sc = new Scanner(dir);
    await sc.scan();
    const snap = mk(sc); // window 2500, used 2005 => 80.2%
    const c = snap.sessions[0]!.context!;
    expect(c.used).toBe(2005);
    expect(Math.round(c.percent)).toBe(80);
    expect(c.level).toBe("compact");
    const s = normalizeContextSettings({ thresholds: { compact: 50, warn: 75 }, windows: { "claude-big": 1000000, default: 2500 } });
    expect(contextInfo(2005, "claude-fake-1", s).level).toBe("warn");
    expect(contextInfo(2005, "claude-big-1", s).level).toBe("ok");
    expect(normalizeContextSettings({ thresholds: { compact: "x", warn: -1 } }).thresholds).toEqual({ compact: 70, warn: 85 });
  });

  it("session name is display-only: it appears only in sessions[].name, no other sentinel leaks", async () => {
    const dir = await makeClaudeDir();
    const sc = new Scanner(dir);
    await sc.scan();
    const snap = mk(sc);
    expect(snap.sessions.find((x) => x.sessionId === "sess-a")!.title).toBe("SENTINEL_SESSION_NAME");
    // with the name fields blanked there must be no sentinel left anywhere in the snapshot
    const stripped = { ...snap, sessions: snap.sessions.map((x) => ({ ...x, title: "" })) };
    expect(JSON.stringify(stripped)).not.toContain("SENTINEL");
    expect(JSON.stringify([...sc.metas])).not.toContain("SENTINEL");
    expect(JSON.stringify(sc.sessionFiles).replace("SENTINEL_SESSION_NAME", "")).not.toContain("SENTINEL");
  });

  it("derived name is ignored; latest ai-title wins and is display-only; incremental read", async () => {
    const dir = await makeClaudeDir();
    await writeFile(
      join(dir, "sessions", "1.json"),
      JSON.stringify({ pid: 4242, sessionId: "sess-a", cwd: "D:\\Workspaces\\go\\apps\\microservice", status: "busy", name: "SENTINEL_DERIVED", nameSource: "derived" }),
    );
    const tl = (title: string) => JSON.stringify({ type: "ai-title", aiTitle: title, sessionId: "sess-a" });
    const jl = join(dir, "projects", "p1", "sess-a.jsonl");
    await appendLines(jl, [tl("SENTINEL_TITLE_OLD"), tl("SENTINEL_TITLE_NEW ".repeat(10))]);
    const sc = new Scanner(dir);
    await sc.scan();
    const title = () => mk(sc).sessions.find((x) => x.sessionId === "sess-a")!.title;
    expect(title().startsWith("SENTINEL_TITLE_NEW")).toBe(true);
    expect(title().length).toBeLessThanOrEqual(80);
    expect(title()).not.toContain("DERIVED");
    // title changes in a running session: only appended bytes are read, label follows
    const before = sc.bytesReadTotal;
    await appendLines(jl, [tl("SENTINEL_RENAMED")]);
    await sc.scan();
    expect(title()).toBe("SENTINEL_RENAMED");
    expect(sc.bytesReadTotal - before).toBeLessThan(200);
    // a user-set name (nameSource != derived) takes priority over the ai-title
    await writeFile(
      join(dir, "sessions", "1.json"),
      JSON.stringify({ pid: 4242, sessionId: "sess-a", cwd: "D:\\Workspaces\\go\\apps\\microservice", status: "busy", name: "SENTINEL_USER_NAME", nameSource: "user" }),
    );
    await sc.scan();
    expect(title()).toBe("SENTINEL_USER_NAME");
    // titles live only in sessions[].title
    const snap = mk(sc);
    const stripped = { ...snap, sessions: snap.sessions.map((x) => ({ ...x, title: "" })) };
    expect(JSON.stringify(stripped)).not.toContain("SENTINEL");
    // title-only ids do not create sessions
    await appendLines(jl, [JSON.stringify({ type: "ai-title", aiTitle: "SENTINEL_X", sessionId: "ghost" })]);
    await sc.scan();
    expect(mk(sc).sessions.some((x) => x.sessionId === "ghost")).toBe(false);
  });

  it("name never reaches capacity warnings or other snapshot parts", async () => {
    const dir = await makeClaudeDir();
    const sc = new Scanner(dir);
    await sc.scan();
    const snap = mk(sc);
    const { sessions: _s, ...rest } = snap;
    expect(JSON.stringify(rest)).not.toContain("SENTINEL");
  });

  it("re-scan reads only appended bytes and picks up new usage", async () => {
    const dir = await makeClaudeDir();
    const sc = new Scanner(dir);
    await sc.scan();
    const before = sc.bytesReadTotal;
    expect(await sc.scan()).toBe(false);
    expect(sc.bytesReadTotal).toBe(before);
    const line = assistantLine({ sessionId: "sess-a", id: "m9", cwd: "D:\\Workspaces\\go\\apps\\microservice", input: 100, ts: "2026-12-01T11:00:00.000Z" });
    await appendLines(join(dir, "projects", "p1", "sess-a.jsonl"), [line]);
    expect(await sc.scan()).toBe(true);
    expect(sc.bytesReadTotal - before).toBe(Buffer.byteLength(line) + 1);
    expect(mk(sc).sessions[0]!.tokens.input).toBe(118);
  });

  it("rebuilds after truncation without double counting", async () => {
    const dir = await makeClaudeDir();
    const sc = new Scanner(dir);
    await sc.scan();
    await writeFile(join(dir, "projects", "p1", "sess-a.jsonl"), assistantLine({ sessionId: "sess-a", id: "only", cwd: ms, input: 1 }) + "\n");
    await sc.scan();
    expect(mk(sc).sessions[0]!.tokens.input).toBe(1 + 3);
  });

  it("estimates cost only when hasUnknownModelCost and pricing is configured", async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, "projects", "p"), { recursive: true });
    await writeFile(
      join(dir, "projects", "p", "s.jsonl"),
      JSON.stringify({ type: "cost-state", sessionId: "s", totalCostUSD: 1, hasUnknownModelCost: true, modelUsage: { "m-new": { inputTokens: 1000000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 } } }) + "\n",
    );
    const sc = new Scanner(dir);
    await sc.scan();
    const noPrice = mk(sc).sessions[0]!;
    expect(noPrice).toMatchObject({ costUSD: 1, costPartial: true, costEstimated: false });
    const withPrice = mk(sc, { pricing: normalizePricing({ "m-": { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 } }) }).sessions[0]!;
    expect(withPrice).toMatchObject({ costUSD: 4, costEstimated: true, costPartial: false });
  });
});

describe("watcher", () => {
  it("notices appended data via debounce/poll", async () => {
    const dir = await makeClaudeDir();
    const sc = new Scanner(dir);
    let changes = 0;
    const h = startWatching(sc, () => changes++, { debounceMs: 20, pollMs: 100 });
    try {
      await new Promise((r) => setTimeout(r, 400));
      const first = changes;
      expect(first).toBeGreaterThan(0);
      await appendLines(join(dir, "projects", "p1", "sess-a.jsonl"), [
        assistantLine({ sessionId: "sess-a", id: "w1", cwd: ms, input: 50, ts: "2026-12-01T11:30:00.000Z" }),
      ]);
      await new Promise((r) => setTimeout(r, 500));
      expect(changes).toBeGreaterThan(first);
      expect(mk(sc).sessions[0]!.tokens.input).toBe(68);
    } finally {
      h.dispose();
    }
  });
});

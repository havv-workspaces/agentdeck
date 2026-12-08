import { describe, expect, it } from "vitest";
import type { Snapshot } from "../src/shared/protocol";
import { shouldPost, snapshotKey } from "../src/extension/snapshotDiff";
import { startWatching } from "../src/extension/watcher";

const snap = (over: Partial<Snapshot> = {}): Snapshot =>
  ({
    lang: "en",
    langSetting: "auto",
    idleMinutes: 15,
    idleSettings: { enabled: true, idleMinutes: 15, threshold: 0, recentMinutes: 60, cooldownMinutes: 60 },
    windows: { default: 200000 },
    update: { mode: "off", state: "off" },
    generatedAt: 1000,
    repos: [],
    sessions: [],
    agents: [],
    totals: { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUSD: 0, runningSessions: 0 },
    hardware: { ramTotal: 8, ramFree: 4, ramUsedPercent: 50, disks: [], disksComplete: true, topProcesses: null, alerts: [], cpuPercent: 10, gpu: "n/a" },
    capacity: { kind: "hidden" },
    thresholds: { compact: 70, warn: 85 },
    skippedLines: 0,
    ...over,
  }) as Snapshot;

describe("snapshotKey", () => {
  it("ignores generatedAt and hardware", () => {
    const a = snap();
    const b = snap({ generatedAt: 99999, hardware: { ramTotal: 8, ramFree: 1, ramUsedPercent: 88, disks: [], disksComplete: true, topProcesses: null, alerts: [], cpuPercent: 80, gpu: "n/a" } });
    expect(snapshotKey(b)).toBe(snapshotKey(a));
  });
  it("detects real data changes", () => {
    expect(snapshotKey(snap({ skippedLines: 1 }))).not.toBe(snapshotKey(snap()));
    expect(snapshotKey(snap({ lang: "vi" }))).not.toBe(snapshotKey(snap()));
  });
});

describe("shouldPost", () => {
  const last = { key: "k", at: 1000 };
  it("posts the first time", () => expect(shouldPost(undefined, "k", 1000, 5000)).toBe(true));
  it("skips unchanged within the heartbeat", () => expect(shouldPost(last, "k", 3000, 5000)).toBe(false));
  it("posts when the content changed", () => expect(shouldPost(last, "k2", 1500, 5000)).toBe(true));
  it("posts on heartbeat so hardware/ago stay fresh", () => expect(shouldPost(last, "k", 6000, 5000)).toBe(true));
  it("posts when forced (new/visible webview)", () => expect(shouldPost(last, "k", 1100, 5000, true)).toBe(true));

  it("measure: 60s of 2s ticks with unchanged data", () => {
    let l: { key: string; at: number } | undefined;
    let posts = 0;
    let ticks = 0;
    for (let t = 0; t <= 60_000; t += 2000) {
      ticks++;
      if (shouldPost(l, "k", t, 5000)) {
        posts++;
        l = { key: "k", at: t };
      }
    }
    console.log(`[measure] idle data: ${ticks} ticks -> before ${ticks} posts, after ${posts} posts`);
    expect(posts).toBeLessThan(ticks);
  });
});

describe("watcher adaptive poll", () => {
  const count = async (visible: boolean) => {
    let scans = 0;
    const sc = { claudeDir: "Z:/agentdeck-nonexistent", scan: async () => (scans++, false) };
    const h = startWatching(sc as never, () => undefined, { pollMs: 40, hiddenPollMs: 400, isVisible: () => visible });
    await new Promise((r) => setTimeout(r, 1000));
    h.dispose();
    const at = scans;
    await new Promise((r) => setTimeout(r, 150));
    expect(scans).toBe(at); // disposed: no more polls
    return scans;
  };
  it("polls slower while hidden", async () => {
    const vis = await count(true);
    const hid = await count(false);
    console.log(`[measure] scans in 1s (poll 40ms / hidden 400ms): visible ${vis}, hidden ${hid}`);
    expect(hid).toBeLessThan(vis / 4);
    expect(hid).toBeGreaterThanOrEqual(1);
  });
  it("without isVisible keeps pollMs", async () => {
    let scans = 0;
    const sc = { claudeDir: "Z:/agentdeck-nonexistent", scan: async () => (scans++, false) };
    const h = startWatching(sc as never, () => undefined, { pollMs: 40 });
    await new Promise((r) => setTimeout(r, 500));
    h.dispose();
    expect(scans).toBeGreaterThan(6);
  });
});

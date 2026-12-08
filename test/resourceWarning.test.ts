import { describe, expect, it } from "vitest";
import {
  HYSTERESIS,
  RESOURCE_DEFAULTS,
  type ResourceSettings,
  type Sample,
  type WarnMemory,
  decideResourceWarnings,
  ignoreAlert,
  normalizeResourceSettings,
} from "../src/extension/resourceWarning";

const MIN = 60_000;
const S: ResourceSettings = { ...RESOURCE_DEFAULTS };
const ram = (usedPercent: number): Sample => ({ id: "ram", kind: "ram", label: "RAM", usedPercent });
const disk = (letter: string, usedPercent: number): Sample => ({ id: `disk:${letter}:`, kind: "disk", label: `${letter}:`, usedPercent });

/** Runs the decision over a series of (minutes, samples) steps, carrying memory; returns what was shown at each step. */
function run(steps: [number, Sample[]][], s: ResourceSettings = S) {
  let memory: WarnMemory = {};
  return steps.map(([min, samples]) => {
    const r = decideResourceWarnings(samples, s, memory, min * MIN);
    memory = r.memory;
    return r;
  });
}

describe("normalizeResourceSettings", () => {
  it("returns the defaults for an empty input", () => {
    expect(normalizeResourceSettings({})).toEqual(RESOURCE_DEFAULTS);
    expect(RESOURCE_DEFAULTS).toEqual({ enabled: true, ramPercent: 75, diskPercent: 75, criticalPercent: 90, cooldownMinutes: 30, excludeDrives: [] });
  });

  it("clamps values and raises critical to at least both thresholds", () => {
    const n = normalizeResourceSettings({ ramPercent: 200, diskPercent: 0, criticalPercent: 50, cooldownMinutes: 999999 });
    expect(n.ramPercent).toBe(100);
    expect(n.diskPercent).toBe(1);
    expect(n.cooldownMinutes).toBe(10080);
    expect(n.criticalPercent).toBe(100);
    expect(normalizeResourceSettings({ ramPercent: 60, diskPercent: 70, criticalPercent: 65 }).criticalPercent).toBe(70);
  });

  it("drops invalid and duplicate drive entries and uppercases the rest", () => {
    const n = normalizeResourceSettings({ excludeDrives: ["e:", "E:", "CC:", 5, "d", "F:"] });
    expect(n.excludeDrives).toEqual(["E:", "F:"]);
    expect(normalizeResourceSettings({ excludeDrives: "E:" }).excludeDrives).toEqual([]);
  });

  it("keeps at most 26 drives", () => {
    const all = Array.from({ length: 40 }, (_, i) => `${String.fromCharCode(65 + (i % 26))}:`);
    expect(normalizeResourceSettings({ excludeDrives: all }).excludeDrives.length).toBeLessThanOrEqual(26);
  });
});

describe("decideResourceWarnings", () => {
  it("is silent below the threshold", () => {
    const [r] = run([[0, [ram(74), disk("C", 10)]]]);
    expect(r!.toShow).toEqual([]);
    expect(r!.alerts).toEqual([]);
    expect(r!.memory).toEqual({});
  });

  it("warns once when RAM first passes 75 and again never at the same level", () => {
    const rs = run([[0, [ram(76)]], [1, [ram(76)]], [2, [ram(77)]]]);
    expect(rs[0]!.toShow).toMatchObject([{ id: "ram", level: "warn", percent: 76 }]);
    expect(rs[1]!.toShow).toEqual([]);
    expect(rs[2]!.toShow).toEqual([]);
    expect(rs[2]!.alerts).toMatchObject([{ id: "ram", level: "warn" }]);
  });

  it("oscillation 74-76-74-76 gives exactly one notification (hysteresis)", () => {
    const rs = run([[0, [ram(76)]], [1, [ram(74)]], [2, [ram(76)]], [3, [ram(74)]], [4, [ram(76)]]]);
    expect(rs.flatMap((r) => r.toShow)).toHaveLength(1);
  });

  it("clears the state only below threshold minus the hysteresis, so the next crossing warns again", () => {
    expect(HYSTERESIS).toBe(5);
    const rs = run([[0, [ram(76)]], [1, [ram(69)]], [2, [ram(76)]]]);
    expect(rs[1]!.memory).toEqual({});
    expect(rs[2]!.toShow).toHaveLength(1);
  });

  it("re-warns after +5 points", () => {
    const rs = run([[0, [ram(76)]], [1, [ram(80)]], [2, [ram(81)]]]);
    expect(rs.map((r) => r.toShow.length)).toEqual([1, 0, 1]);
  });

  it("re-warns after the cooldown when still over", () => {
    const rs = run([[0, [ram(80)]], [29, [ram(80)]], [30, [ram(80)]]]);
    expect(rs.map((r) => r.toShow.length)).toEqual([1, 0, 1]);
  });

  it("critical after warn warns again immediately, as critical", () => {
    const rs = run([[0, [ram(80)]], [1, [ram(91)]]]);
    expect(rs[1]!.toShow).toMatchObject([{ id: "ram", level: "critical", percent: 91 }]);
  });

  it("dropping from critical to warn then rising again re-alerts as critical", () => {
    const rs = run([[0, [ram(91)]], [1, [ram(80)]], [2, [ram(91)]]]);
    expect(rs.map((r) => r.toShow.length)).toEqual([1, 0, 1]);
  });

  it("an ignored alert stays silent until the resource drops, then warns on the next crossing", () => {
    let memory: WarnMemory = {};
    const first = decideResourceWarnings([ram(80)], S, memory, 0);
    memory = ignoreAlert(first.memory, "ram");
    const quiet = decideResourceWarnings([ram(95)], S, memory, 60 * MIN);
    expect(quiet.toShow).toEqual([]);
    expect(quiet.alerts).toMatchObject([{ id: "ram", level: "critical" }]);
    memory = decideResourceWarnings([ram(50)], S, quiet.memory, 61 * MIN).memory;
    expect(decideResourceWarnings([ram(80)], S, memory, 62 * MIN).toShow).toHaveLength(1);
  });

  it("ignoreAlert on an unknown id changes nothing", () => {
    expect(ignoreAlert({}, "ram")).toEqual({});
  });

  it("an excluded drive never alerts and has no state", () => {
    const [r] = run([[0, [disk("E", 99)]]], { ...S, excludeDrives: ["E:"] });
    expect(r!.toShow).toEqual([]);
    expect(r!.alerts).toEqual([]);
    expect(r!.memory).toEqual({});
  });

  it("each drive has its own state and uses the disk threshold", () => {
    const rs = run([[0, [disk("C", 80), disk("D", 10)]], [1, [disk("C", 80), disk("D", 90)]]]);
    expect(rs[0]!.toShow.map((a) => a.id)).toEqual(["disk:C:"]);
    expect(rs[1]!.toShow.map((a) => a.id)).toEqual(["disk:D:"]);
  });

  it("uses separate thresholds for RAM and disk", () => {
    const [r] = run([[0, [ram(60), disk("C", 60)]]], { ...S, ramPercent: 50, diskPercent: 70 });
    expect(r!.toShow.map((a) => a.id)).toEqual(["ram"]);
  });

  it("removes the memory of a sample id that disappeared", () => {
    const rs = run([[0, [disk("D", 90)]], [1, []]]);
    expect(rs[1]!.memory).toEqual({});
  });

  it("does not mutate the memory it was given", () => {
    const memory: WarnMemory = { ram: { level: "warn", percent: 80, at: 0, ignored: false } };
    const copy = JSON.parse(JSON.stringify(memory));
    decideResourceWarnings([ram(99)], S, memory, MIN);
    expect(memory).toEqual(copy);
  });
});

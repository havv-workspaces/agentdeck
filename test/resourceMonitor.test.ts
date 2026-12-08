import { describe, expect, it, vi } from "vitest";
import {
  type Alert,
  type MonitorDeps,
  RESOURCE_DEFAULTS,
  ResourceMonitor,
  type ResourceSettings,
  type Sample,
} from "../src/extension/resourceWarning";
import type { ProcessGroup } from "../src/extension/resources";
import { FileSharedState } from "../src/extension/sharedState";
import { tmpDir } from "./helpers";

const ram = (usedPercent: number): Sample => ({ id: "ram", kind: "ram", label: "RAM", usedPercent });
const disk = (usedPercent: number): Sample => ({ id: "disk:C:", kind: "disk", label: "C:", usedPercent });
const groups = (n: number): ProcessGroup[] => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, count: 1, rssBytes: 100 - i }));

async function setup(over: Partial<MonitorDeps> = {}, dir?: string) {
  const d = dir ?? (await tmpDir());
  const show = vi.fn<MonitorDeps["show"]>(async () => undefined);
  const onChoice = vi.fn<MonitorDeps["onChoice"]>();
  const top = vi.fn<MonitorDeps["top"]>(async () => groups(5));
  const settings: ResourceSettings = { ...RESOURCE_DEFAULTS };
  const deps: MonitorDeps = {
    now: () => Date.now(),
    settings: () => settings,
    samples: async () => [ram(80)],
    top,
    state: new FileSharedState(d, Date.now),
    show,
    onChoice,
    ...over,
  };
  return { m: new ResourceMonitor(deps), show, onChoice, top, dir: d, deps };
}

describe("ResourceMonitor", () => {
  it("two monitors ticking at once on one directory show exactly one notification", async () => {
    const a = await setup();
    const b = await setup({}, a.dir);
    const [x, y] = await Promise.all([a.m.tick(), b.m.tick()]);
    await Promise.all([a.m.flush(), b.m.flush()]);
    expect(a.show.mock.calls.length + b.show.mock.calls.length).toBe(1);
    expect(x).toHaveLength(1);
    expect(y).toHaveLength(1);
  });

  it("a RAM alert carries the top 3 processes; a disk alert asks for none", async () => {
    const r = await setup();
    await r.m.tick();
    await r.m.flush();
    expect(r.show.mock.calls[0]![0].top).toHaveLength(3);
    const d = await setup({ samples: async () => [disk(95)] });
    await d.m.tick();
    await d.m.flush();
    expect(d.show.mock.calls[0]![0].top).toBeNull();
    expect(d.top).not.toHaveBeenCalled();
  });

  it("forwards open and scan choices to onChoice with the alert", async () => {
    const r = await setup({ show: async () => "scan", samples: async () => [disk(95)] });
    await r.m.tick();
    await r.m.flush();
    expect(r.onChoice).toHaveBeenCalledWith("scan", expect.objectContaining<Partial<Alert>>({ id: "disk:C:", level: "critical" }));
  });

  it("the ignore choice silences the id for later ticks", async () => {
    const show = vi.fn<MonitorDeps["show"]>(async () => "ignore");
    const r = await setup({ show });
    await r.m.tick();
    await r.m.flush();
    const again = await r.m.tick();
    await r.m.flush();
    expect(show).toHaveBeenCalledTimes(1);
    expect(again).toHaveLength(1); // still reported for colouring
  });

  it("does not wait for the user to answer the notification", async () => {
    const r = await setup({ show: () => new Promise<undefined>(() => undefined) });
    const done = await Promise.race([r.m.tick().then(() => "ticked"), new Promise((res) => setTimeout(() => res("hung"), 1500))]);
    expect(done).toBe("ticked");
  });

  it("never throws when sampling or showing fails", async () => {
    const r1 = await setup({ samples: async () => Promise.reject(new Error("x")) });
    await expect(r1.m.tick()).resolves.toEqual([]);
    const r2 = await setup({ show: async () => Promise.reject(new Error("y")) });
    await expect(r2.m.tick()).resolves.toHaveLength(1);
    await expect(r2.m.flush()).resolves.toBeUndefined();
  });

  it("when disabled it shows nothing and reports no alerts", async () => {
    const r = await setup({ settings: () => ({ ...RESOURCE_DEFAULTS, enabled: false }) });
    expect(await r.m.tick()).toEqual([]);
    expect(r.show).not.toHaveBeenCalled();
  });
});

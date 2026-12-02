import { describe, expect, it } from "vitest";
import { contextInfo, normalizeContextSettings, windowMatch } from "../src/extension/context";
import { adviceFor } from "../webview/src/format";

describe("context window and advice", () => {
  it("matches a model by contained key (longest wins) and flags the default as assumed", () => {
    const s = normalizeContextSettings({ windows: { default: 200000, "sonnet-5": 1000000, "claude-sonnet-5-big": 2000000 } });
    expect(windowMatch("claude-sonnet-5-20261101", s.windows)).toEqual({ window: 1000000, assumed: false });
    expect(windowMatch("claude-sonnet-5-big-1", s.windows)).toEqual({ window: 2000000, assumed: false });
    expect(windowMatch("claude-other", s.windows)).toEqual({ window: 200000, assumed: true });
    const i = contextInfo(647_000, "claude-sonnet-5-x", s);
    expect(i.level).toBe("ok");
    expect(Math.round(i.percent)).toBe(65);
    expect(i.windowAssumed).toBe(false);
  });

  it("default window is 1,000,000 and flagged assumed; a 200K model can be configured", () => {
    const i = contextInfo(647_000, "claude-unknown", normalizeContextSettings({}));
    expect(i).toMatchObject({ window: 1_000_000, windowAssumed: true, level: "ok" });
    const small = contextInfo(647_000, "claude-haiku-9", normalizeContextSettings({ windows: { haiku: 200000 } }));
    expect(small).toMatchObject({ window: 200000, windowAssumed: false, level: "warn" });
  });

  it("advice text exists for every level, including ok, in both languages", () => {
    for (const lang of ["vi", "en"] as const) for (const lv of ["ok", "compact", "warn"] as const) expect(adviceFor(lv, lang).length).toBeGreaterThan(0);
  });
});

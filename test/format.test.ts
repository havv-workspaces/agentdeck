import { describe, expect, it } from "vitest";
import { adviceFor, fmtAgo, fmtBytes, fmtTokens, fmtUSD } from "../webview/src/format";

describe("webview format helpers", () => {
  it("formats numbers", () => {
    expect(fmtTokens(999)).toBe("999");
    expect(fmtTokens(1500)).toBe("1.5k");
    expect(fmtTokens(2_500_000)).toBe("2.50M");
    expect(fmtBytes(1024 ** 3)).toBe("1.0 GB");
    expect(fmtUSD(1.234, true)).toBe("~$1.23");
    expect(fmtAgo(0, 10)).toBe("-");
    expect(fmtAgo(0 + 1, 61_001)).toBe("1m ago");
  });
  it("advice text for every level (ok says so explicitly)", () => {
    expect(adviceFor("ok")).toContain("OK");
    expect(adviceFor("compact")).toContain("compact");
    expect(adviceFor("warn")).toContain("clear");
  });
});

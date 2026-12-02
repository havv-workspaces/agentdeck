import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DICTIONARIES, parseLangSetting, resolveLang, sessionLabel, t } from "../src/i18n/strings";
import { fmtAgo, fmtBytes, fmtDateTime, fmtNum, fmtTokens, fmtUSD } from "../webview/src/format";

const root = join(__dirname, "..");
const json = (f: string) => JSON.parse(readFileSync(join(root, f), "utf8")) as Record<string, string>;
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n dictionaries", () => {
  it("vi and en have the same keys, no empty values, same placeholders", () => {
    const en = DICTIONARIES.en;
    const vi = DICTIONARIES.vi;
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(vi[k].length, k).toBeGreaterThan(0);
      expect(placeholders(vi[k]), k).toEqual(placeholders(en[k]));
    }
  });

  it("package.nls.json and package.nls.vi.json have the same keys, and every %key% in package.json exists", () => {
    const en = json("package.nls.json");
    const vi = json("package.nls.vi.json");
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    const used = [...readFileSync(join(root, "package.json"), "utf8").matchAll(/"%([\w.]+)%"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(5);
    for (const k of used) expect(en[k], k).toBeTruthy();
  });

  it("resolves language: auto follows vscode language, explicit wins", () => {
    expect(resolveLang("auto", "vi")).toBe("vi");
    expect(resolveLang(undefined, "vi-VN")).toBe("vi");
    expect(resolveLang("auto", "en-US")).toBe("en");
    expect(resolveLang("auto", "fr")).toBe("en");
    expect(resolveLang("vi", "en")).toBe("vi");
    expect(resolveLang("en", "vi")).toBe("en");
    expect(resolveLang("zz", "vi")).toBe("vi");
  });

  it("language setting accepts only auto|vi|en", () => {
    expect(parseLangSetting("vi")).toBe("vi");
    expect(parseLangSetting("auto")).toBe("auto");
    for (const bad of ["fr", "", null, undefined, 1, {}, "VI"]) expect(parseLangSetting(bad)).toBeNull();
  });

  it("interpolates placeholders", () => {
    expect(t("en", "ago.m", { n: 3 })).toBe("3m ago");
    expect(t("vi", "ago.m", { n: 3 })).toBe("3 phút trước");
  });
});

describe("locale-aware formatting", () => {
  it("uses language separators", () => {
    expect(fmtTokens(1500, "en")).toBe("1.5k");
    expect(fmtTokens(1500, "vi")).toBe("1,5k");
    expect(fmtUSD(1.234, true, "en")).toBe("~$1.23");
    expect(fmtUSD(1.234, false, "vi")).toContain("1,23");
    expect(fmtBytes(1024 ** 3, "vi")).toBe("1,0 GB");
    expect(fmtNum(1234567, "en")).toBe("1,234,567");
    expect(fmtNum(1234567, "vi")).toBe("1.234.567");
    expect(fmtAgo(1, 61_001, "vi")).toBe("1 phút trước");
    expect(fmtDateTime("2026-12-01T10:00:00Z", "en")).toMatch(/2026/);
    expect(fmtDateTime("not a date", "vi")).toBe("not a date");
  });
});

describe("session label", () => {
  it("Name (id) when named, id only otherwise", () => {
    expect(sessionLabel("0123456789abcdef", "My task")).toBe("My task (01234567)");
    expect(sessionLabel("0123456789abcdef", "")).toBe("01234567");
    expect(sessionLabel("0123456789abcdef", "   ")).toBe("01234567");
  });
});

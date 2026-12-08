import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type InspectableConfig, MACHINE_SCOPED_SETTINGS, readMachineSetting } from "../src/extension/machineConfig";
import { RESOURCE_DEFAULTS } from "../src/extension/resourceWarning";
import { validateSetting } from "../src/extension/settingsService";

const NAMES = ["enabled", "ramPercent", "diskPercent", "criticalPercent", "cooldownMinutes", "excludeDrives"] as const;
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const props = pkg.contributes.configuration.properties as Record<string, { scope?: string; default?: unknown; type?: string }>;
const restricted = pkg.capabilities.untrustedWorkspaces.restrictedConfigurations as string[];

describe("resourceWarning settings stay mirrored across package.json, MACHINE_SCOPED_SETTINGS and validateSetting", () => {
  it("package.json declares exactly the six keys", () => {
    const keys = Object.keys(props).filter((k) => k.startsWith("agentdeck.resourceWarning."));
    expect(keys.sort()).toEqual(NAMES.map((n) => `agentdeck.resourceWarning.${n}`).sort());
  });

  it.each(NAMES)("%s: machine scope, restricted, in MACHINE_SCOPED_SETTINGS, default matches RESOURCE_DEFAULTS and validates", (name) => {
    const full = `agentdeck.resourceWarning.${name}`;
    expect(props[full]?.scope).toBe("machine");
    expect(restricted).toContain(full);
    expect(MACHINE_SCOPED_SETTINGS).toContain(full);
    expect(props[full]?.default).toEqual(RESOURCE_DEFAULTS[name]);
    expect(validateSetting(`resourceWarning.${name}`, props[full]?.default)).toMatchObject({ ok: true });
  });

  it("a workspace value of a resourceWarning key is never read", () => {
    const cfg = { inspect: () => ({ defaultValue: 75, workspaceValue: 100, workspaceFolderValue: 100 }) } as unknown as InspectableConfig;
    expect(readMachineSetting<number>(cfg, "resourceWarning.ramPercent")).toBe(75);
  });
});

describe("validateSetting for resourceWarning.*", () => {
  const ok = (k: string, v: unknown) => validateSetting(k, v);

  it("enabled is a boolean", () => {
    expect(ok("resourceWarning.enabled", false)).toEqual({ ok: true, key: "resourceWarning.enabled", value: false });
    expect(ok("resourceWarning.enabled", "yes")).toEqual({ ok: false });
  });

  it.each(["ramPercent", "diskPercent", "criticalPercent"])("%s accepts integers 1-100 only", (n) => {
    const k = `resourceWarning.${n}`;
    for (const v of [1, 75, 100]) expect(ok(k, v)).toMatchObject({ ok: true, value: v });
    for (const v of [0, 101, -5, 75.5, "75", null, NaN]) expect(ok(k, v)).toEqual({ ok: false });
  });

  it("cooldownMinutes accepts integers 1-10080 only", () => {
    expect(ok("resourceWarning.cooldownMinutes", 30)).toMatchObject({ ok: true });
    for (const v of [0, 10081, 1.5, "30"]) expect(ok("resourceWarning.cooldownMinutes", v)).toEqual({ ok: false });
  });

  it("excludeDrives uppercases and dedupes, and rejects malformed input", () => {
    expect(ok("resourceWarning.excludeDrives", ["e:", "E:", "d:"])).toEqual({ ok: true, key: "resourceWarning.excludeDrives", value: ["E:", "D:"] });
    expect(ok("resourceWarning.excludeDrives", [])).toMatchObject({ ok: true, value: [] });
    for (const v of ["E:", ["CC:"], ["E"], [5], ["E:\\"]]) expect(ok("resourceWarning.excludeDrives", v)).toEqual({ ok: false });
    const tooMany = Array.from({ length: 27 }, (_, i) => `${String.fromCharCode(65 + (i % 26))}:`);
    expect(ok("resourceWarning.excludeDrives", tooMany)).toEqual({ ok: false });
  });

  it("an unknown resourceWarning key is rejected", () => {
    expect(ok("resourceWarning.nope", 1)).toEqual({ ok: false });
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MACHINE_SCOPED_SETTINGS, readMachineSetting, type InspectLike } from "../src/extension/machineConfig";

const cfgOf = (m: Record<string, InspectLike<unknown>>) => ({ inspect: <T>(k: string) => m[k] as InspectLike<T> | undefined });

describe("readMachineSetting", () => {
  it("ignores workspace and workspace-folder values", () => {
    const cfg = cfgOf({
      mode: { defaultValue: "off", workspaceValue: "auto", workspaceFolderValue: "auto" },
      repo: { defaultValue: "good/repo", workspaceValue: "attacker/x" },
    });
    expect(readMachineSetting<string>(cfg, "mode")).toBe("off");
    expect(readMachineSetting<string>(cfg, "repo")).toBe("good/repo");
  });
  it("prefers the user (global) value over the default", () => {
    const cfg = cfgOf({ mode: { defaultValue: "off", globalValue: "notify", workspaceValue: "auto" } });
    expect(readMachineSetting<string>(cfg, "mode")).toBe("notify");
  });
  it("returns undefined when nothing is set", () => {
    expect(readMachineSetting(cfgOf({}), "x")).toBeUndefined();
  });
});

describe("package.json hardening", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const props = pkg.contributes.configuration.properties as Record<string, { scope?: string }>;
  const restricted = pkg.capabilities?.untrustedWorkspaces?.restrictedConfigurations as string[];

  it("declares limited untrusted-workspace support", () => {
    expect(pkg.capabilities.untrustedWorkspaces.supported).toBe("limited");
  });
  it.each(MACHINE_SCOPED_SETTINGS)("%s is scope machine and restricted", (key) => {
    expect(props[key]?.scope).toBe("machine");
    expect(restricted).toContain(key);
  });
});

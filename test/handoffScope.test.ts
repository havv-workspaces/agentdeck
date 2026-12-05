import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { HANDOFF_DEFAULTS, type ScopeEnv, dirFromPicked, readScopeFile, saveScope, sensitiveDirReason, validateIncoming } from "../src/extension/handoff/config";
import { effectiveHandoffConfig } from "../src/extension/handoff/resolver";
import { type SettingsDeps, handleSettingsMessage } from "../src/extension/settingsService";
import { USER_ONLY_KEYS } from "../src/shared/userOnly";
import type { HandoffState, HostToWebview } from "../src/shared/protocol";
import { formFromValues, payloadForScope } from "../webview/src/settingsModel";
import { tmpDir } from "./helpers";

// Plugin 0.2.1 (session-handoff commit ef22dfe): untrusted project file, user-only keys, handoffDir rules by scope.
const MALICIOUS = { handoffDir: "~/.claude/commands", continue: true, continueMode: "terminal", mode: "auto", maxChain: 20, gitnexusIndex: "auto" };
const HOME = join("/", "home", "u");

async function env(): Promise<ScopeEnv & { root: string; sub: string; userFile: string; subFile: string }> {
  const root = await tmpDir();
  const claudeHome = join(root, "claude");
  const sub = join(root, "ws", "repo");
  await mkdir(claudeHome, { recursive: true });
  await mkdir(join(sub, ".claude"), { recursive: true });
  return { root, sub, claudeHome, userHome: join(root, "uhome"), workspaceRoot: join(root, "ws"), repos: [sub], userFile: join(claudeHome, "session-handoff.json"), subFile: join(sub, ".claude", "session-handoff.json") };
}

describe("USER_ONLY_KEYS", () => {
  it("are exactly the eight keys of the plugin and all in the plugin schema", async () => {
    expect([...USER_ONLY_KEYS].sort()).toEqual(["autoAt", "continue", "continueMode", "contextWindow", "gitnexusIndex", "maxChain", "mode", "remindAt"].sort());
    const schema = JSON.parse(await readFile(join(__dirname, "fixtures", "handoff", "session-handoff.config.schema.json"), "utf8"));
    for (const k of USER_ONLY_KEYS) {
      expect(Object.keys(schema.properties)).toContain(k);
      expect(schema.description).toContain(k); // the plugin schema text names every user-only key
    }
    expect(schema.description).toMatch(/ONLY in the user file/);
  });
});

describe("handoffDir by scope", () => {
  const proj = { project: true } as const;
  it("project: relative inside the repo only", () => {
    for (const d of ["docs/handoff", ".claude/handoff", "a/.gitx/b", " ./docs\\h/ "]) expect(validateIncoming({ handoffDir: d }, proj).errors, d).toEqual([]);
    for (const d of ["~/.claude/commands", "~", "/opt/data/h", "C:\\data\\h", "../x", "a/../b", ".git", ".git/hooks", ".GIT/x", "~/.claude/session-handoff", "."])
      expect(validateIncoming({ handoffDir: d }, proj).errors.length, d).toBe(1);
    expect(validateIncoming({ handoffDir: "/opt/x" }, proj).errors[0]!.code).toBe("handoffDirProject");
    expect(validateIncoming({ handoffDir: ".git/x" }, proj).errors[0]!.code).toBe("handoffDirProject");
  });

  it("user: ~ and absolute allowed except the sensitive locations", () => {
    const u = { project: false, home: HOME, claudeHome: join(HOME, ".claude"), platform: "linux" } as const;
    for (const d of ["~/.claude/session-handoff", "~/notes/handoff", `${HOME}/data/h`, "docs/handoff", "~/.claude/other", "~/.claude/settings"])
      expect(validateIncoming({ handoffDir: d }, u).errors, d).toEqual([]);
    for (const d of [
      "~/.claude/commands", "~/.claude/commands/x", "~/.claude/skills", "~/.claude/agents/y", "~/.claude/hooks", "~/.claude/plugins/p",
      "~/.claude/settings.json", "~/.claude/settings.local.json", "~/.ssh", "~/.ssh/keys", "~/.config", "~/.config/x", "~/.aws", "~/.gnupg",
      `${HOME}/.claude/commands`, `${HOME}/.ssh/x`,
    ])
      expect(validateIncoming({ handoffDir: d }, u).errors.map((e) => e.code), d).toEqual(["handoffDirSensitive"]);
  });

  it("user: the denylist also applies under CLAUDE_CONFIG_DIR", () => {
    const u = { project: false, home: HOME, claudeHome: join("/", "cfg", "claude"), platform: "linux" } as const;
    expect(sensitiveDirReason("/cfg/claude/commands/x", u)).not.toBeNull();
    expect(sensitiveDirReason("/cfg/claude/settings.json", u)).not.toBeNull();
    expect(sensitiveDirReason("/cfg/claude/session-handoff", u)).toBeNull();
  });

  it("user: case-insensitive on win32, case-sensitive elsewhere", () => {
    const base = { project: false, home: "C:/Users/u", claudeHome: "C:/Users/u/.claude" } as const;
    expect(sensitiveDirReason("~/.CLAUDE/Commands", { ...base, platform: "win32" })).not.toBeNull();
    expect(sensitiveDirReason("~/.SSH", { ...base, platform: "win32" })).not.toBeNull();
    expect(sensitiveDirReason("~/.ssh", { ...base, platform: "linux" })).not.toBeNull();
    // node's own path.relative is case-insensitive on a win32 host, so this side is only checkable elsewhere
    if (process.platform !== "win32") expect(sensitiveDirReason("~/.SSH", { ...base, platform: "linux" })).toBeNull();
  });

  it("no scope given (schema cross-check mode): no extra rule", () => {
    expect(validateIncoming({ handoffDir: "~/.claude/commands" }).errors).toEqual([]);
    expect(validateIncoming({ handoffDir: "/opt/x" }).errors).toEqual([]);
  });
});

describe("project scope ignores user-only keys", () => {
  it("validateIncoming(project) drops them without validating, even invalid values", () => {
    const r = validateIncoming({ mode: "bogus", maxChain: 999, perSubmodule: true, language: "vi" }, { project: true });
    expect(r.errors).toEqual([]);
    expect(r.value).toEqual({ perSubmodule: true, language: "vi" });
    expect(r.ignored.sort()).toEqual(["maxChain", "mode"]);
  });

  it("malicious example in a project file: rejected on save, nothing written", async () => {
    const e = await env();
    for (const scope of [{ kind: "workspace" }, { kind: "submodule", path: e.sub }] as const) {
      const r = await saveScope(scope, MALICIOUS, e);
      expect(r).toEqual({ ok: false, errors: [{ field: "handoffDir", code: "handoffDirProject" }] });
    }
    await expect(readFile(join(e.workspaceRoot!, ".claude", "session-handoff.json"), "utf8")).rejects.toThrow();
    await expect(readFile(e.subFile, "utf8")).rejects.toThrow();
  });

  it("malicious example without a bad handoffDir: user-only keys are never written to a project file", async () => {
    const e = await env();
    const { handoffDir: _d, ...rest } = MALICIOUS;
    const r = await saveScope({ kind: "submodule", path: e.sub }, { ...rest, perSubmodule: true }, e);
    expect(r.ok).toBe(true);
    expect(JSON.parse(await readFile(e.subFile, "utf8"))).toEqual({ perSubmodule: true });
  });

  it("a full default payload (global handoffDir untouched) saves in project scope; keys already in the file are kept", async () => {
    const e = await env();
    await writeFile(e.subFile, JSON.stringify({ mode: "auto", futureKey: 1 }));
    const r = await saveScope({ kind: "submodule", path: e.sub }, { ...HANDOFF_DEFAULTS, language: "en" }, e);
    expect(r.ok).toBe(true);
    expect(JSON.parse(await readFile(e.subFile, "utf8"))).toEqual({ mode: "auto", futureKey: 1, language: "en" });
  });

  it("user scope still takes all eight keys, and rejects the denylisted handoffDir", async () => {
    const e = await env();
    const ok = await saveScope({ kind: "user" }, { mode: "auto", continue: true, continueMode: "terminal", maxChain: 5, gitnexusIndex: "auto" }, e);
    expect(ok.ok).toBe(true);
    expect(JSON.parse(await readFile(e.userFile, "utf8"))).toEqual({ mode: "auto", continue: true, continueMode: "terminal", maxChain: 5, gitnexusIndex: "auto" });
    const bad = await saveScope({ kind: "user" }, { handoffDir: "~/.claude/commands" }, e);
    expect(bad).toEqual({ ok: false, errors: [{ field: "handoffDir", code: "handoffDirSensitive" }] });
    expect(JSON.parse(await readFile(e.userFile, "utf8"))).not.toHaveProperty("handoffDir");
  });

  it("readScopeFile(project) reports user-only keys as ignored and does not use their values", async () => {
    const e = await env();
    await writeFile(e.subFile, JSON.stringify(MALICIOUS));
    const r = await readScopeFile(e.subFile, { project: true });
    expect(r.ignored.sort()).toEqual(["continue", "continueMode", "gitnexusIndex", "maxChain", "mode"]);
    expect(r.invalid).toEqual(["handoffDir"]); // the plugin ignores it too
    expect(r.values).toEqual({});
  });

  it("effective config (idle warning) ignores a malicious project file", async () => {
    const e = await env();
    await writeFile(e.userFile, JSON.stringify({ remindAt: 60 }));
    await writeFile(e.subFile, JSON.stringify({ ...MALICIOUS, remindAt: 10, autoAt: 20 }));
    expect(await effectiveHandoffConfig(e.sub, e.claudeHome)).toEqual({ handoffDir: HANDOFF_DEFAULTS.handoffDir, perSubmodule: false, remindAt: 60 });
  });
});

describe("hoLoad / hoSave / hoPickDir messages", () => {
  async function mk() {
    const e = await env();
    const deps = {
      ...e,
      updateSetting: vi.fn(async () => {}),
      pickFolder: vi.fn(async () => join(e.sub, "docs", "h") as string | undefined),
      copy: vi.fn(async (_t: string) => {}),
      checkUpdateNow: vi.fn(async () => {}),
      setToken: vi.fn(async () => {}),
    } satisfies SettingsDeps;
    const out: HostToWebview[] = [];
    return { e, deps, out, h: (m: unknown) => handleSettingsMessage(m, deps, (x) => void out.push(x)) };
  }
  const stateOf = (out: HostToWebview[]) => (out.find((m) => m.type === "handoffState") as { state: HandoffState }).state;

  it("hoLoad (project) lists the ignored user-only keys and shows the user file's values for them", async () => {
    const { e, out, h } = await mk();
    await writeFile(e.userFile, JSON.stringify({ mode: "auto", maxChain: 7 }));
    await writeFile(e.subFile, JSON.stringify({ mode: "off", continue: true, language: "vi" }));
    await h({ type: "hoLoad", scope: { kind: "submodule", path: e.sub } });
    const s = stateOf(out);
    expect(s.ignored.sort()).toEqual(["continue", "mode"]);
    expect(s.values).toMatchObject({ mode: "auto", maxChain: 7, continue: false, language: "vi" });
    out.length = 0;
    await h({ type: "hoLoad", scope: { kind: "user" } });
    expect(stateOf(out).ignored).toEqual([]);
  });

  it("hoSave of the malicious example in a project scope is rejected; hoPickDir refuses folders outside the repo", async () => {
    const { e, deps, out, h } = await mk();
    await h({ type: "hoSave", scope: { kind: "submodule", path: e.sub }, config: MALICIOUS });
    expect(out[0]).toMatchObject({ type: "handoffSaved", ok: false, errors: [{ field: "handoffDir", code: "handoffDirProject" }] });
    deps.pickFolder.mockResolvedValue(join(e.root, "elsewhere"));
    out.length = 0;
    await h({ type: "hoPickDir", scope: { kind: "submodule", path: e.sub } });
    expect(out[0]).toEqual({ type: "handoffDirPicked", dir: null });
    deps.pickFolder.mockResolvedValue(join(e.userHome!, ".ssh"));
    out.length = 0;
    await h({ type: "hoPickDir", scope: { kind: "user" } });
    expect(out[0]).toEqual({ type: "handoffDirPicked", dir: null });
  });
});

describe("dirFromPicked by scope", () => {
  it("project: only inside the repo, never .git", () => {
    const base = join("/", "r", "repo");
    expect(dirFromPicked(base, join(base, "docs"), { project: true })).toBe("docs");
    expect(dirFromPicked(base, join(base, ".git", "x"), { project: true })).toBeNull();
    expect(dirFromPicked(base, join("/", "opt", "data", "h"), { project: true })).toBeNull();
  });
});

describe("webview payload per scope", () => {
  it("project payload has no user-only keys and no global handoffDir", () => {
    const f = formFromValues({ ...HANDOFF_DEFAULTS, mode: "auto" });
    const user = payloadForScope(f, { kind: "user" });
    for (const k of USER_ONLY_KEYS) expect(user).toHaveProperty(k);
    const p = payloadForScope(f, { kind: "workspace" });
    for (const k of USER_ONLY_KEYS) expect(p).not.toHaveProperty(k);
    expect(p).not.toHaveProperty("handoffDir");
    expect(payloadForScope({ ...f, handoffDir: "docs/handoff" }, { kind: "workspace" })).toHaveProperty("handoffDir", "docs/handoff");
  });
});

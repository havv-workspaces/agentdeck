import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  HANDOFF_DEFAULTS,
  type ScopeEnv,
  readPluginStatus,
  readScopeFile,
  dirFromPicked,
  relativeUnder,
  resolveScopeFile,
  saveScope,
  validateIncoming,
} from "../src/extension/handoff/config";
import { normalizeHandoffDir } from "../src/shared/handoffDir";
import { type SettingsDeps, handleSettingsMessage, parseScope, validateSetting } from "../src/extension/settingsService";
import type { HandoffScope, HostToWebview } from "../src/shared/protocol";
import { rowsToRecord, formFromValues, payloadFromForm } from "../webview/src/settingsModel";
import { tmpDir } from "./helpers";

const fx = join(__dirname, "fixtures", "handoff", "owner-example.json");

async function env(): Promise<ScopeEnv & { root: string; sub: string; home: string }> {
  const root = await tmpDir();
  const home = join(root, "home");
  const ws = join(root, "ws");
  const sub = join(ws, "node", "apps", "x");
  await mkdir(home, { recursive: true });
  await mkdir(sub, { recursive: true });
  return { root, sub, home, claudeHome: home, userHome: join(root, "userhome"), workspaceRoot: ws, repos: [sub] };
}

const good = { ...HANDOFF_DEFAULTS, mode: "auto" as const };

describe("handoff config validation (mirrors the plugin rules)", () => {
  it("accepts defaults and the owner example", async () => {
    expect(validateIncoming(HANDOFF_DEFAULTS).errors).toEqual([]);
    const e = await env();
    await copyFile(fx, join(e.home, "session-handoff.json"));
    const r = await readScopeFile(join(e.home, "session-handoff.json"));
    expect(r.values).toMatchObject({ handoffDir: "docs/handoff", perSubmodule: true, mode: "auto" });
    expect(r.invalid).toEqual([]);
  });

  it("rejects bad values per key", () => {
    const bad = (k: string, v: unknown) => validateIncoming({ [k]: v }).errors.map((x) => x.code);
    expect(bad("mode", "nope")).toEqual(["enum"]);
    expect(bad("language", "fr")).toEqual(["enum"]);
    expect(bad("remindAt", 0)).toEqual(["pct"]);
    expect(bad("autoAt", 101)).toEqual(["pct"]);
    expect(bad("remindAt", Number.NaN)).toEqual(["pct"]);
    expect(bad("continue", "yes")).toEqual(["bool"]);
    expect(bad("continueMode", "window")).toEqual(["enum"]);
    expect(bad("archiveAfterDays", 0)).toEqual(["int"]);
    expect(bad("archiveAfterDays", 3651)).toEqual(["int"]);
    expect(bad("archiveAfterDays", 1.5)).toEqual(["int"]);
    expect(bad("maxHandoffTokens", 499)).toEqual(["int"]);
    expect(bad("maxHandoffTokens", 50001)).toEqual(["int"]);
    expect(bad("maxHandoffTokens", "3000")).toEqual(["int"]);
    expect(validateIncoming({ archiveAfterDays: 3650, maxHandoffTokens: 500 }).errors).toEqual([]);
    expect(bad("maxChain", 0)).toEqual(["maxChain"]);
    expect(bad("maxChain", 21)).toEqual(["maxChain"]);
    expect(bad("maxChain", 2.5)).toEqual(["maxChain"]);
    expect(bad("contextWindow", 999)).toEqual(["contextWindow"]);
    expect(bad("contextWindow", {})).toEqual(["contextWindow"]);
    expect(bad("contextWindow", { a: 10 })).toEqual(["contextWindow"]);
    expect(bad("handoffDir", "/abs")).toEqual(["handoffDir"]);
    expect(bad("handoffDir", "C:\\x")).toEqual(["handoffDir"]);
    expect(bad("handoffDir", "../up")).toEqual(["handoffDir"]);
    expect(bad("handoffDir", "a/../b")).toEqual(["handoffDir"]);
    expect(bad("handoffDir", "  ")).toEqual(["handoffDir"]);
    expect(validateIncoming({ contextWindow: { default: 1000000, sonnet: 200000 }, maxChain: 20 }).errors).toEqual([]);
    expect(normalizeHandoffDir(".\\docs\\handoff\\")).toBe("docs/handoff");
  });

  it("ignores unknown keys coming from the webview", () => {
    const r = validateIncoming({ mode: "off", evil: "x", __proto__: { a: 1 } });
    expect(Object.keys(r.value)).toEqual(["mode"]);
  });
});

describe("saveScope: three scopes, atomic, keeps unknown keys", () => {
  const scopes: [string, (e: Awaited<ReturnType<typeof env>>) => HandoffScope, (e: Awaited<ReturnType<typeof env>>) => string][] = [
    ["user", () => ({ kind: "user" }), (e) => join(e.home, "session-handoff.json")],
    ["workspace", () => ({ kind: "workspace" }), (e) => join(e.workspaceRoot!, ".claude", "session-handoff.json")],
    ["submodule", (e) => ({ kind: "submodule", path: e.sub }), (e) => join(e.sub, ".claude", "session-handoff.json")],
  ];
  for (const [name, mk, file] of scopes) {
    it(`writes the ${name} file, creating .claude, no temp files left`, async () => {
      const e = await env();
      const r = await saveScope(mk(e), { ...good, archiveAfterDays: 90 }, e);
      expect(r).toEqual({ ok: true, file: file(e) });
      const j = JSON.parse(await readFile(file(e), "utf8"));
      // only keys that differ from defaults are written; a project file never receives user-only keys (mode)
      expect(j).toEqual(name === "user" ? { mode: "auto", archiveAfterDays: 90 } : { archiveAfterDays: 90 });
      expect((await readdir(join(file(e), ".."))).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    });
  }

  it("keeps unknown keys, overwrites present keys even when equal to default", async () => {
    const e = await env();
    const f = join(e.home, "session-handoff.json");
    await writeFile(f, JSON.stringify({ futureKey: { a: 1 }, mode: "auto", remindAt: 60 }));
    const r = await saveScope({ kind: "user" }, { ...HANDOFF_DEFAULTS, mode: "remind", remindAt: 70, maxChain: 5 }, e);
    expect(r.ok).toBe(true);
    expect(JSON.parse(await readFile(f, "utf8"))).toEqual({ futureKey: { a: 1 }, mode: "remind", remindAt: 70, maxChain: 5 });
  });

  it("archiveAfterDays / maxHandoffTokens: defaults not written, changes written, unknown keys kept", async () => {
    const e = await env();
    const f = join(e.home, "session-handoff.json");
    await writeFile(f, JSON.stringify({ futureKey: 1 }));
    expect(HANDOFF_DEFAULTS).toMatchObject({ archiveAfterDays: 30, maxHandoffTokens: 3000 });
    expect((await saveScope({ kind: "user" }, { ...HANDOFF_DEFAULTS }, e)).ok).toBe(true);
    expect(JSON.parse(await readFile(f, "utf8"))).toEqual({ futureKey: 1 });
    expect((await saveScope({ kind: "user" }, { ...HANDOFF_DEFAULTS, archiveAfterDays: 90, maxHandoffTokens: 8000 }, e)).ok).toBe(true);
    expect(JSON.parse(await readFile(f, "utf8"))).toEqual({ futureKey: 1, archiveAfterDays: 90, maxHandoffTokens: 8000 });
    // a key already in the file is kept even when set back to the default
    expect((await saveScope({ kind: "user" }, { ...HANDOFF_DEFAULTS, archiveAfterDays: 30 }, e)).ok).toBe(true);
    expect(JSON.parse(await readFile(f, "utf8"))).toMatchObject({ archiveAfterDays: 30, maxHandoffTokens: 3000 }); // present keys follow the form
    const bad = await saveScope({ kind: "user" }, { ...HANDOFF_DEFAULTS, archiveAfterDays: 0 }, e);
    expect(bad).toEqual({ ok: false, errors: [{ field: "archiveAfterDays", code: "int" }] });
  });

  it("continueMode is written only when it differs from the default, other keys kept", async () => {
    const e = await env();
    const f = join(e.home, "session-handoff.json");
    await writeFile(f, JSON.stringify({ futureKey: 1 }));
    expect((await saveScope({ kind: "user" }, { ...HANDOFF_DEFAULTS, continueMode: "headless" }, e)).ok).toBe(true);
    expect(JSON.parse(await readFile(f, "utf8"))).toEqual({ futureKey: 1 });
    expect((await saveScope({ kind: "user" }, { ...HANDOFF_DEFAULTS, continue: true, continueMode: "terminal" }, e)).ok).toBe(true);
    expect(JSON.parse(await readFile(f, "utf8"))).toEqual({ futureKey: 1, continue: true, continueMode: "terminal" });
    expect(HANDOFF_DEFAULTS.continueMode).toBe("headless");
  });

  it("rejects invalid values and remind >= auto, leaving the file untouched", async () => {
    const e = await env();
    const f = join(e.home, "session-handoff.json");
    await writeFile(f, '{"mode":"off"}');
    const a = await saveScope({ kind: "user" }, { ...good, remindAt: 90, autoAt: 80 }, e);
    expect(a).toEqual({ ok: false, errors: [{ field: "remindAt", code: "order" }] });
    const eq = await saveScope({ kind: "user" }, { ...good, remindAt: 80, autoAt: 80 }, e);
    expect(eq.ok).toBe(false);
    const b = await saveScope({ kind: "user" }, { ...good, maxChain: 99 }, e);
    expect(b.ok).toBe(false);
    expect(await readFile(f, "utf8")).toBe('{"mode":"off"}');
  });

  it("refuses to overwrite a file that is not a JSON object", async () => {
    const e = await env();
    const f = join(e.home, "session-handoff.json");
    await writeFile(f, "{ not json");
    expect(await saveScope({ kind: "user" }, good, e)).toEqual({ ok: false, errors: [{ field: "file", code: "json" }] });
    await writeFile(f, "[1]");
    expect((await saveScope({ kind: "user" }, good, e)).ok).toBe(false);
    expect(await readFile(f, "utf8")).toBe("[1]");
  });

  it("rejects unknown submodules, traversal and a missing workspace; never writes outside", async () => {
    const e = await env();
    const other = join(e.root, "other");
    for (const path of [other, join(e.sub, "..", "..", "..", "..", "other"), join(e.sub, "..", "y"), "", e.sub + "-evil"]) {
      const r = await saveScope({ kind: "submodule", path }, good, e);
      expect(r.ok).toBe(false);
    }
    expect((await saveScope({ kind: "workspace" }, good, { ...e, workspaceRoot: undefined })).ok).toBe(false);
    expect(resolveScopeFile({ kind: "submodule", path: e.sub.replace(/\\/g, "/") }, e).ok).toBe(true);
    await expect(readdir(other)).rejects.toThrow();
  });
});

describe("helpers", () => {
  it("dirFromPicked: relative inside the repo, absolute outside, system dirs rejected", () => {
    const base = join("/", "r", "repo");
    expect(dirFromPicked(base, join(base, "docs", "handoff"))).toBe("docs/handoff");
    expect(dirFromPicked(base, join("/", "opt", "data", "h"))).toMatch(/opt\/data\/h$/);
    expect(dirFromPicked(undefined, join("/", "opt", "data", "h"))).toMatch(/opt\/data\/h$/);
    expect(dirFromPicked(base, "/etc/x")).toBeNull();
    expect(dirFromPicked(base, "/")).toBeNull();
  });

  it("handoffDir accepts ~, absolute and relative; defaults to the global folder", () => {
    expect(HANDOFF_DEFAULTS.handoffDir).toBe("~/.claude/session-handoff");
    expect(normalizeHandoffDir("~/x/y")).toBe("~/x/y");
    expect(normalizeHandoffDir("~")).toBe("~");
    expect(normalizeHandoffDir("/etc/x")).toBeNull();
    expect(normalizeHandoffDir("~/../x")).toBeNull();
  });

  it("relativeUnder keeps only folders inside base", () => {
    const base = join("/", "r", "repo");
    expect(relativeUnder(base, join(base, "docs", "handoff"))).toBe("docs/handoff");
    expect(relativeUnder(base, base)).toBeNull();
    expect(relativeUnder(base, join("/", "r", "other"))).toBeNull();
    expect(relativeUnder(base, join(base, ".."))).toBeNull();
  });

  it("plugin status reads only the key and version", async () => {
    const e = await env();
    expect(await readPluginStatus(e.home)).toEqual({ installed: false, version: "" });
    await mkdir(join(e.home, "plugins"), { recursive: true });
    await writeFile(
      join(e.home, "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins: { "a@b": [{ version: "9" }], "session-handoff@session-handoff-marketplace": [{ scope: "user", installPath: "SECRET_PATH", version: "0.1.0" }] } }),
    );
    const s = await readPluginStatus(e.home);
    expect(s).toEqual({ installed: true, version: "0.1.0" });
    expect(JSON.stringify(s)).not.toContain("SECRET");
  });

  it("webview model: rows <-> record, payload", () => {
    expect(rowsToRecord([{ key: "default", value: "1000000" }, { key: "haiku", value: "200000" }])).toEqual({ default: 1000000, haiku: 200000 });
    expect(rowsToRecord([{ key: "", value: "5000" }])).toBeNull();
    expect(rowsToRecord([{ key: "a", value: "5" }])).toBeNull();
    expect(rowsToRecord([{ key: "a", value: "5000" }, { key: "a", value: "6000" }])).toBeNull();
    const form = formFromValues({ ...HANDOFF_DEFAULTS, contextWindow: { default: 1000000, haiku: 200000 } });
    expect(form.cwKind).toBe("table");
    expect(payloadFromForm(form).contextWindow).toEqual({ default: 1000000, haiku: 200000 });
    expect(validateIncoming(payloadFromForm(formFromValues(HANDOFF_DEFAULTS))).errors).toEqual([]);
  });
});

describe("message handler accepts only valid kinds and fields", () => {
  const mkDeps = async () => {
    const e = await env();
    const deps = {
      ...e,
      updateSetting: vi.fn(async () => {}),
      pickFolder: vi.fn(async () => join(e.sub, "docs", "handoff") as string | undefined),
      copy: vi.fn(async (_t: string) => {}),
      checkUpdateNow: vi.fn(async () => {}),
      setToken: vi.fn(async () => {}),
    } satisfies SettingsDeps;
    const out: HostToWebview[] = [];
    return { e, deps, out, reply: (m: HostToWebview) => void out.push(m) };
  };

  it("setSetting: whitelisted keys and shapes only", async () => {
    const { deps, reply } = await mkDeps();
    const h = (m: unknown) => handleSettingsMessage(m, deps, reply);
    expect(await h({ type: "setSetting", key: "language", value: "vi" })).toBe(true);
    await h({ type: "setSetting", key: "update.mode", value: "auto" });
    await h({ type: "setSetting", key: "contextWindows", value: { default: 1000000, haiku: 200000 } });
    await h({ type: "setSetting", key: "contextThresholds", value: { compact: 70, warn: 85 } });
    expect(deps.updateSetting).toHaveBeenCalledTimes(4);
    deps.updateSetting.mockClear();
    for (const m of [
      { type: "setSetting", key: "language", value: "fr" },
      { type: "setSetting", key: "update.mode", value: "yes" },
      { type: "setSetting", key: "update.repo", value: "evil/x" },
      { type: "setSetting", key: "pricing", value: {} },
      { type: "setSetting", key: "contextWindows", value: { haiku: 200000 } },
      { type: "setSetting", key: "contextWindows", value: { default: 5 } },
      { type: "setSetting", key: "contextThresholds", value: { compact: 90, warn: 80 } },
      { type: "setSetting", key: "contextThresholds", value: { compact: "a", warn: 80 } },
      { type: "setSetting", key: 5, value: 1 },
    ])
      await h(m);
    expect(deps.updateSetting).not.toHaveBeenCalled();
  });

  it("unknown or malformed messages are not handled", async () => {
    const { deps, reply, out } = await mkDeps();
    for (const m of [null, 5, "x", {}, { type: 3 }, { type: "rm -rf" }, { type: "refresh" }]) expect(await handleSettingsMessage(m, deps, reply)).toBe(false);
    expect(out).toEqual([]);
  });

  it("hoLoad / hoSave / hoPickDir validate scope and fields", async () => {
    const { e, deps, reply, out } = await mkDeps();
    const h = (m: unknown) => handleSettingsMessage(m, deps, reply);
    expect(parseScope({ kind: "submodule" })).toBeNull();
    expect(parseScope({ kind: "other" })).toBeNull();
    await h({ type: "hoLoad", scope: { kind: "bogus" } });
    expect(out).toEqual([]);
    await h({ type: "hoLoad", scope: { kind: "user" } });
    expect(out[0]).toMatchObject({ type: "handoffState", state: { exists: false, plugin: { installed: false } } });
    out.length = 0;
    await h({ type: "hoSave", scope: { kind: "submodule", path: join(e.root, "nope") }, config: good });
    expect(out[0]).toMatchObject({ type: "handoffSaved", ok: false, errors: [{ code: "scope" }] });
    out.length = 0;
    await h({ type: "hoSave", scope: { kind: "user" }, config: { ...good, remindAt: 95, autoAt: 90 } });
    expect(out[0]).toMatchObject({ ok: false });
    out.length = 0;
    await h({ type: "hoSave", scope: { kind: "workspace" }, config: good });
    expect(out.map((m) => m.type)).toEqual(["handoffSaved", "handoffState"]);
    out.length = 0;
    await h({ type: "hoPickDir", scope: { kind: "submodule", path: e.sub } });
    expect(out[0]).toEqual({ type: "handoffDirPicked", dir: "docs/handoff" });
    deps.pickFolder.mockResolvedValue(join(e.root, "outside"));
    out.length = 0;
    await h({ type: "hoPickDir", scope: { kind: "submodule", path: e.sub } });
    // project scope: outside the repo is refused (the plugin ignores an absolute handoffDir in a project file)
    expect(out[0]).toEqual({ type: "handoffDirPicked", dir: null });
    out.length = 0;
    await h({ type: "hoPickDir", scope: { kind: "user" } });
    // user scope: an absolute (global) folder is allowed
    expect(out[0]).toEqual({ type: "handoffDirPicked", dir: join(e.root, "outside").replace(/\\/g, "/") });
    deps.pickFolder.mockResolvedValue(process.platform === "win32" ? "C:\\Windows\\System32" : "/etc/x");
    out.length = 0;
    await h({ type: "hoPickDir", scope: { kind: "submodule", path: e.sub } });
    expect(out[0]).toEqual({ type: "handoffDirPicked", dir: null });
  });

  it("copyInstall copies a fixed text; token never passes through the handler", async () => {
    const { deps, reply } = await mkDeps();
    await handleSettingsMessage({ type: "copyInstall", text: "rm -rf /" }, deps, reply);
    expect(deps.copy).toHaveBeenCalledTimes(1);
    const text = deps.copy.mock.calls[0]![0] as string;
    expect(text).toContain("claude plugin install session-handoff@session-handoff-marketplace");
    expect(text).not.toContain("rm -rf");
    await handleSettingsMessage({ type: "setToken", token: "ghp_SECRET" }, deps, reply);
    expect(deps.setToken).toHaveBeenCalledWith(); // no arguments: the token is entered in a VS Code input box
    expect(JSON.stringify(deps.setToken.mock.calls)).not.toContain("ghp_SECRET");
    await handleSettingsMessage({ type: "checkUpdate" }, deps, reply);
    expect(deps.checkUpdateNow).toHaveBeenCalledTimes(1);
  });

  it("validateSetting is closed over its key set", () => {
    expect(validateSetting("language", "auto").ok).toBe(true);
    expect(validateSetting("constructor", 1).ok).toBe(false);
  });
});

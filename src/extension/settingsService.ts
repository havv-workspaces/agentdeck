import { join } from "node:path";
import type { CheckOpts, FieldError, ScopeEnv } from "./handoff/config";
import {
  HANDOFF_DEFAULTS,
  INSTALL_COMMANDS,
  readPluginStatus,
  CONFIG_FILE,
  readScopeFile,
  dirFromPicked,
  resolveScopeFile,
  saveScope,
} from "./handoff/config";
import { USER_ONLY_KEYS } from "../shared/userOnly";
import { parseLangSetting } from "../i18n/strings";
import type { HandoffScope, HandoffState, HandoffValues, HostToWebview, SettingKey } from "../shared/protocol";

// Handles the Settings-page messages from the webview. vscode-free: effects are injected (SettingsDeps),
// so every message kind and field is validated here and can be tested without VS Code.
// Nothing here logs; config values and tokens are never echoed in errors.

export interface SettingsDeps extends ScopeEnv {
  /** writes agentdeck.<key> at Global scope */
  updateSetting(key: SettingKey, value: unknown): Promise<void>;
  /** folder dialog; returns the chosen absolute path or undefined when cancelled */
  pickFolder(defaultDir: string | undefined): Promise<string | undefined>;
  copy(text: string): Promise<void>;
  checkUpdateNow(): Promise<void>;
  setToken(): Promise<void>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseScope(raw: unknown): HandoffScope | null {
  if (!isObj(raw)) return null;
  if (raw.kind === "user") return { kind: "user" };
  if (raw.kind === "workspace") return { kind: "workspace" };
  if (raw.kind === "submodule" && typeof raw.path === "string" && raw.path.length > 0 && raw.path.length <= 1024)
    return { kind: "submodule", path: raw.path };
  return null;
}

const intIn = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const okWindow = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Number.isInteger(n) && n >= 1000 && n <= 1e9;

/** Validates a VS Code setting write; returns the value to store or undefined when invalid. */
export function validateSetting(key: unknown, value: unknown): { ok: true; key: SettingKey; value: unknown } | { ok: false } {
  switch (key) {
    case "language": {
      const v = parseLangSetting(value);
      return v ? { ok: true, key, value: v } : { ok: false };
    }
    case "update.mode":
      return value === "off" || value === "notify" || value === "auto" ? { ok: true, key, value } : { ok: false };
    case "contextWindows": {
      if (!isObj(value)) return { ok: false };
      const entries = Object.entries(value);
      if (entries.length === 0 || entries.length > 50) return { ok: false };
      if (!okWindow(value.default)) return { ok: false };
      for (const [k, n] of entries) if (!k.trim() || k.length > 64 || !okWindow(n)) return { ok: false };
      return { ok: true, key, value: { ...value } };
    }
    case "contextThresholds": {
      if (!isObj(value)) return { ok: false };
      const { compact, warn } = value;
      const pct = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 100;
      return pct(compact) && pct(warn) && compact < warn ? { ok: true, key, value: { compact, warn } } : { ok: false };
    }
    case "idleWarning.enabled":
      return typeof value === "boolean" ? { ok: true, key, value } : { ok: false };
    case "idleWarning.idleMinutes":
      return intIn(value, 1, 1440) ? { ok: true, key, value } : { ok: false };
    case "idleWarning.threshold":
      return value === 0 || intIn(value, 1, 100) ? { ok: true, key, value } : { ok: false };
    case "idleWarning.recentMinutes":
    case "idleWarning.cooldownMinutes":
      return intIn(value, 1, 10080) ? { ok: true, key, value } : { ok: false };
    case "resourceWarning.enabled":
      return typeof value === "boolean" ? { ok: true, key, value } : { ok: false };
    case "resourceWarning.ramPercent":
    case "resourceWarning.diskPercent":
    case "resourceWarning.criticalPercent":
      return intIn(value, 1, 100) ? { ok: true, key, value } : { ok: false };
    case "resourceWarning.cooldownMinutes":
      return intIn(value, 1, 10080) ? { ok: true, key, value } : { ok: false };
    case "resourceWarning.excludeDrives": {
      if (!Array.isArray(value) || value.length > 26) return { ok: false };
      if (!value.every((d) => typeof d === "string" && /^[A-Za-z]:$/.test(d))) return { ok: false };
      return { ok: true, key, value: [...new Set((value as string[]).map((d) => d.toUpperCase()))] };
    }
    default:
      return { ok: false };
  }
}

async function stateFor(scope: HandoffScope, deps: SettingsDeps): Promise<HandoffState> {
  const target = resolveScopeFile(scope, deps);
  const project = scope.kind !== "user";
  const opts: CheckOpts = { project, home: deps.userHome, claudeHome: deps.claudeHome };
  const read = target.ok ? await readScopeFile(target.file, opts) : { exists: false, present: [], values: {}, invalid: [], broken: false, ignored: [] };
  const values: HandoffValues = { ...HANDOFF_DEFAULTS, ...read.values };
  if (project && target.ok) {
    // user-only keys are not editable here: show what the plugin will really use (the user file), read-only
    const user = await readScopeFile(join(deps.claudeHome, CONFIG_FILE), { project: false, home: deps.userHome, claudeHome: deps.claudeHome });
    for (const k of USER_ONLY_KEYS) if (k in user.values) (values as unknown as Record<string, unknown>)[k] = user.values[k];
  }
  return {
    scope,
    file: target.ok ? target.file : "",
    exists: read.exists,
    present: read.present,
    invalid: read.invalid,
    ignored: read.ignored,
    broken: read.broken,
    values,
    plugin: await readPluginStatus(deps.claudeHome),
    scopes: { workspace: deps.workspaceRoot ?? null, repos: deps.repos },
  };
}

/** Returns true when the message was one of ours (valid or not), false to let other handlers see it. */
export async function handleSettingsMessage(raw: unknown, deps: SettingsDeps, reply: (m: HostToWebview) => void): Promise<boolean> {
  if (!isObj(raw) || typeof raw.type !== "string") return false;
  switch (raw.type) {
    case "setSetting": {
      const v = validateSetting(raw.key, raw.value);
      if (v.ok) await deps.updateSetting(v.key, v.value);
      return true;
    }
    case "hoLoad": {
      const scope = parseScope(raw.scope);
      if (scope) reply({ type: "handoffState", state: await stateFor(scope, deps) });
      return true;
    }
    case "hoSave": {
      const scope = parseScope(raw.scope);
      if (!scope) {
        reply({ type: "handoffSaved", ok: false, errors: [{ field: "scope", code: "scope" }], file: "" });
        return true;
      }
      const r = await saveScope(scope, raw.config, deps);
      const errors: FieldError[] = r.ok ? [] : r.errors;
      reply({ type: "handoffSaved", ok: r.ok, errors, file: r.ok ? r.file : "" });
      if (r.ok) reply({ type: "handoffState", state: await stateFor(scope, deps) });
      return true;
    }
    case "hoPickDir": {
      const scope = parseScope(raw.scope);
      const target = scope ? resolveScopeFile(scope, deps) : null;
      if (!target?.ok) {
        reply({ type: "handoffDirPicked", dir: null });
        return true;
      }
      const picked = await deps.pickFolder(target.base);
      reply({ type: "handoffDirPicked", dir: picked ? dirFromPicked(target.base, picked, { project: scope!.kind !== "user", home: deps.userHome, claudeHome: deps.claudeHome }) : null });
      return true;
    }
    case "copyInstall":
      await deps.copy(INSTALL_COMMANDS);
      return true;
    case "checkUpdate":
      await deps.checkUpdateNow();
      return true;
    case "setToken":
      await deps.setToken();
      return true;
    default:
      return false;
  }
}

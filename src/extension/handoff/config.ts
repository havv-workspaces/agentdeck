import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { HandoffScope, HandoffValues, PluginStatus } from "../../shared/protocol";
import { normPath } from "../assign";
import { GLOBAL_DEFAULT_DIR, normalizeHandoffDir } from "../../shared/handoffDir";

// Reader/writer for the session-handoff plugin's config file (session-handoff.json).
// Rules mirror the plugin's scripts/lib/config.ts (repo session-handoff, commit 820f2e5): the plugin
// owns this file's format; agentdeck only edits it. Values are never logged.

export const CONFIG_FILE = "session-handoff.json";

export const HANDOFF_DEFAULTS: HandoffValues = {
  mode: "remind",
  remindAt: 70,
  autoAt: 85,
  contextWindow: 1000000,
  maxChain: 3,
  archiveAfterDays: 30,
  maxHandoffTokens: 3000,
  continue: false,
  continueMode: "headless",
  handoffDir: GLOBAL_DEFAULT_DIR,
  perSubmodule: false,
  gitnexusIndex: "off",
  language: "auto",
};

const KEYS = Object.keys(HANDOFF_DEFAULTS) as (keyof HandoffValues)[];
const isKey = (k: string): k is keyof HandoffValues => (KEYS as string[]).includes(k);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export type ErrorCode = "enum" | "pct" | "order" | "bool" | "maxChain" | "int" | "contextWindow" | "handoffDir" | "json" | "scope" | "write" | "unknown";
export interface FieldError {
  field: string;
  code: ErrorCode;
}

const okWin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 1000 && n <= 1e9;
const okEnum = (v: unknown, allowed: readonly string[]): boolean => typeof v === "string" && allowed.includes(v);

/** Validates ONE key; returns the normalized value or an error code. */
function checkKey(k: keyof HandoffValues, v: unknown): { ok: true; value: unknown } | { ok: false; code: ErrorCode } {
  switch (k) {
    case "mode":
      return okEnum(v, ["off", "remind", "auto"]) ? { ok: true, value: v } : { ok: false, code: "enum" };
    case "continueMode":
      return okEnum(v, ["headless", "terminal"]) ? { ok: true, value: v } : { ok: false, code: "enum" };
    case "gitnexusIndex":
      return okEnum(v, ["off", "auto"]) ? { ok: true, value: v } : { ok: false, code: "enum" };
    case "language":
      return okEnum(v, ["auto", "vi", "en"]) ? { ok: true, value: v } : { ok: false, code: "enum" };
    case "remindAt":
    case "autoAt":
      return typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 100 ? { ok: true, value: v } : { ok: false, code: "pct" };
    case "continue":
    case "perSubmodule":
      return typeof v === "boolean" ? { ok: true, value: v } : { ok: false, code: "bool" };
    case "maxChain":
      return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 20 ? { ok: true, value: v } : { ok: false, code: "maxChain" };
    case "archiveAfterDays":
      return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 3650 ? { ok: true, value: v } : { ok: false, code: "int" };
    case "maxHandoffTokens":
      return typeof v === "number" && Number.isInteger(v) && v >= 500 && v <= 50000 ? { ok: true, value: v } : { ok: false, code: "int" };
    case "contextWindow":
      if (okWin(v)) return { ok: true, value: v };
      if (isObj(v) && Object.keys(v).length > 0 && Object.keys(v).length <= 50 && Object.entries(v).every(([m, n]) => m.trim() && m.length <= 64 && okWin(n)))
        return { ok: true, value: { ...v } };
      return { ok: false, code: "contextWindow" };
    case "handoffDir": {
      const n = normalizeHandoffDir(v);
      return n ? { ok: true, value: n } : { ok: false, code: "handoffDir" };
    }
  }
}

/** Strict validation for saving: any bad known key is an error (the plugin would silently fall back). */
export function validateIncoming(raw: unknown): { value: Partial<HandoffValues>; errors: FieldError[] } {
  const value: Record<string, unknown> = {};
  const errors: FieldError[] = [];
  if (!isObj(raw)) return { value: {}, errors: [{ field: "config", code: "json" }] };
  for (const k of Object.keys(raw)) {
    if (!isKey(k)) continue; // unknown keys from the webview are ignored, never written
    const r = checkKey(k, raw[k]);
    if (r.ok) value[k] = r.value;
    else errors.push({ field: k, code: r.code });
  }
  return { value: value as Partial<HandoffValues>, errors };
}

export interface ScopeEnv {
  claudeHome: string;
  workspaceRoot: string | undefined;
  /** repos known to agentdeck (agentdeck.repos or .gitmodules) */
  repos: string[];
}

export function claudeHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

export type ScopeTarget = { ok: true; file: string; base: string | undefined } | { ok: false; code: "scope" };

/**
 * The ONLY three places the config may be written:
 *  user       <claude home>/session-handoff.json
 *  workspace  <first workspace folder>/.claude/session-handoff.json
 *  submodule  <known repo>/.claude/session-handoff.json   (path must equal one of env.repos)
 */
export function resolveScopeFile(scope: HandoffScope, env: ScopeEnv): ScopeTarget {
  if (scope.kind === "user") return { ok: true, file: join(env.claudeHome, CONFIG_FILE), base: env.workspaceRoot };
  if (scope.kind === "workspace") {
    if (!env.workspaceRoot) return { ok: false, code: "scope" };
    return { ok: true, file: join(env.workspaceRoot, ".claude", CONFIG_FILE), base: env.workspaceRoot };
  }
  const want = normPath(scope.path);
  const known = env.repos.find((r) => normPath(r) === want);
  if (!known) return { ok: false, code: "scope" };
  return { ok: true, file: join(known, ".claude", CONFIG_FILE), base: known };
}

export interface ReadResult {
  exists: boolean;
  /** keys currently present in the file (known ones) */
  present: string[];
  /** valid known values from the file */
  values: Partial<HandoffValues>;
  /** known keys present but invalid (plugin would ignore them) */
  invalid: string[];
  /** file exists but is not a JSON object: do not overwrite */
  broken: boolean;
}

export async function readScopeFile(file: string): Promise<ReadResult> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return { exists: false, present: [], values: {}, invalid: [], broken: false };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    return { exists: true, present: [], values: {}, invalid: [], broken: true };
  }
  if (!isObj(raw)) return { exists: true, present: [], values: {}, invalid: [], broken: true };
  const present = Object.keys(raw).filter(isKey);
  const { value, errors } = validateIncoming(raw);
  return { exists: true, present, values: value, invalid: errors.map((e) => e.field), broken: false };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export type SaveResult = { ok: true; file: string } | { ok: false; errors: FieldError[] };

/**
 * Validates, merges into the existing file (unknown keys kept) and writes atomically (temp file + rename).
 * Only keys already in the file, or different from the defaults, are written, so a workspace file does not
 * freeze defaults over the user-level file.
 */
export async function saveScope(scope: HandoffScope, incoming: unknown, env: ScopeEnv): Promise<SaveResult> {
  const target = resolveScopeFile(scope, env);
  if (!target.ok) return { ok: false, errors: [{ field: "scope", code: "scope" }] };
  const { value, errors } = validateIncoming(incoming);
  if (errors.length) return { ok: false, errors };

  const existing = await readScopeFile(target.file);
  if (existing.broken) return { ok: false, errors: [{ field: "file", code: "json" }] };

  const effective = { ...HANDOFF_DEFAULTS, ...existing.values, ...value };
  if (!(effective.remindAt < effective.autoAt)) return { ok: false, errors: [{ field: "remindAt", code: "order" }] };

  let raw: Record<string, unknown> = {};
  if (existing.exists) {
    try {
      const parsed: unknown = JSON.parse((await readFile(target.file, "utf8")).replace(/^﻿/, ""));
      if (isObj(parsed)) raw = parsed;
    } catch {
      return { ok: false, errors: [{ field: "file", code: "json" }] };
    }
  }
  for (const k of KEYS) {
    if (!(k in value)) continue;
    if (k in raw || !same(value[k], HANDOFF_DEFAULTS[k])) raw[k] = value[k];
  }

  const tmp = `${target.file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await mkdir(dirname(target.file), { recursive: true });
    await writeFile(tmp, JSON.stringify(raw, null, 2) + "\n", "utf8");
    await rename(tmp, target.file);
  } catch {
    await unlink(tmp).catch(() => undefined);
    return { ok: false, errors: [{ field: "file", code: "write" }] };
  }
  return { ok: true, file: target.file };
}

/**
 * Folder chosen in a dialog -> handoffDir value validated by the plugin's rules: relative to `base` (the repo)
 * when inside it, otherwise an absolute path (global folder). null when the plugin would reject it
 * (".." segments, system or top-level directories).
 */
export function dirFromPicked(base: string | undefined, picked: string): string | null {
  if (base) {
    const rel = relativeUnder(base, picked);
    if (rel) return rel;
  }
  return normalizeHandoffDir(picked);
}

/** Folder chosen in a dialog -> posix path relative to `base`; null when outside base, equal to it, or invalid. */
export function relativeUnder(base: string, picked: string): string | null {
  const rel = relative(base, picked);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return normalizeHandoffDir(rel.split(sep).join("/"));
}

/**
 * Reads ONLY whether a "session-handoff@..." key exists in installed_plugins.json and its version string.
 * Nothing else from that file is read or kept.
 */
export async function readPluginStatus(claudeHome: string): Promise<PluginStatus> {
  try {
    const j: unknown = JSON.parse(await readFile(join(claudeHome, "plugins", "installed_plugins.json"), "utf8"));
    const plugins = isObj(j) && isObj(j.plugins) ? j.plugins : {};
    const key = Object.keys(plugins).find((k) => k.startsWith("session-handoff@"));
    if (!key) return { installed: false, version: "" };
    const entry = plugins[key];
    const first = Array.isArray(entry) ? entry[0] : entry;
    const version = isObj(first) && typeof first.version === "string" ? first.version.slice(0, 40) : "";
    return { installed: true, version };
  } catch {
    return { installed: false, version: "" };
  }
}

export const INSTALL_COMMANDS = [
  "claude plugin marketplace add https://github.com/havv-workspaces/session-handoff.git#dev",
  "claude plugin install session-handoff@session-handoff-marketplace",
].join("\n");

import type { HandoffScope, HandoffValues } from "../../src/shared/protocol";
import { isGlobalDir } from "../../src/shared/handoffDir";
import { isUserOnlyKey } from "../../src/shared/userOnly";

// Pure helpers for the Settings page (kept out of the component so they can be unit-tested).

export interface WindowRow {
  key: string;
  value: string;
}

export const recordToRows = (r: Record<string, number>, skipDefault = false): WindowRow[] =>
  Object.entries(r)
    .filter(([k]) => !(skipDefault && k === "default"))
    .map(([key, v]) => ({ key, value: String(v) }));

/** Rows -> { model: tokens }; null when a row is incomplete, not a number >= 1000, or a key repeats. */
export function rowsToRecord(rows: WindowRow[]): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const key = r.key.trim();
    const n = Number(r.value);
    if (!key || key.length > 64 || key in out || !Number.isFinite(n) || n < 1000) return null;
    out[key] = n;
  }
  return out;
}

export interface HandoffForm {
  mode: HandoffValues["mode"];
  remindAt: string;
  autoAt: string;
  maxChain: string;
  archiveAfterDays: string;
  maxHandoffTokens: string;
  continue: boolean;
  continueMode: HandoffValues["continueMode"];
  handoffDir: string;
  perSubmodule: boolean;
  gitnexusIndex: HandoffValues["gitnexusIndex"];
  language: HandoffValues["language"];
  cwKind: "number" | "table";
  cwNumber: string;
  cwRows: WindowRow[];
}

export function formFromValues(v: HandoffValues): HandoffForm {
  const table = typeof v.contextWindow === "object";
  return {
    mode: v.mode,
    remindAt: String(v.remindAt),
    autoAt: String(v.autoAt),
    maxChain: String(v.maxChain),
    archiveAfterDays: String(v.archiveAfterDays),
    maxHandoffTokens: String(v.maxHandoffTokens),
    continue: v.continue,
    continueMode: v.continueMode,
    handoffDir: v.handoffDir,
    perSubmodule: v.perSubmodule,
    gitnexusIndex: v.gitnexusIndex,
    language: v.language,
    cwKind: table ? "table" : "number",
    cwNumber: table ? "1000000" : String(v.contextWindow),
    cwRows: table ? recordToRows(v.contextWindow as Record<string, number>) : [],
  };
}

/** Form -> message payload. Bad numbers become NaN/null so the host reports a field error. */
export function payloadFromForm(f: HandoffForm): Record<string, unknown> {
  const cw = f.cwKind === "number" ? Number(f.cwNumber) : (rowsToRecord(f.cwRows) ?? {});
  return {
    mode: f.mode,
    remindAt: Number(f.remindAt),
    autoAt: Number(f.autoAt),
    contextWindow: cw,
    maxChain: Number(f.maxChain),
    archiveAfterDays: Number(f.archiveAfterDays),
    maxHandoffTokens: Number(f.maxHandoffTokens),
    continue: f.continue,
    continueMode: f.continueMode,
    handoffDir: f.handoffDir,
    perSubmodule: f.perSubmodule,
    gitnexusIndex: f.gitnexusIndex,
    language: f.language,
  };
}

/**
 * Payload for a scope. A project file (workspace/submodule) never carries the user-only keys (the plugin ignores them
 * there) and only a relative handoffDir (a global/absolute folder is set in the user file).
 */
export function payloadForScope(f: HandoffForm, scope: HandoffScope): Record<string, unknown> {
  const p = payloadFromForm(f);
  if (scope.kind === "user") return p;
  for (const k of Object.keys(p)) if (isUserOnlyKey(k)) delete p[k];
  if (isGlobalDir(f.handoffDir.trim().replace(/\\/g, "/"))) delete p.handoffDir;
  return p;
}

import { readFile } from "node:fs/promises";

// Whitelisted fields of ~/.claude/sessions/*.json and projects/**/subagents/*.meta.json.
// See docs/design.md section 4. Everything else (nameSource, messagingSocketPath, description...) is dropped.
// `name` is read for local display only (webview session label); never log it or put it in errors.
// It is kept only when `nameSource` says it is not auto-derived (a user-set name). `nameSource` is
// compared and then discarded, never stored or shown.

export interface SessionFile {
  pid: number;
  sessionId: string;
  /** user-set session name ("" when absent or auto-derived) */
  name: string;
  cwd: string;
  status: string;
  startedAt: number;
  updatedAt: number;
  statusUpdatedAt: number;
  kind: string;
  entrypoint: string;
  version: string;
}

export interface SubagentMeta {
  agentType: string;
  model: string;
  spawnDepth: number;
  finished: boolean;
  isFork: boolean;
}

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const s = (v: unknown): string => (typeof v === "string" ? v : "");

export function pickSession(raw: unknown): SessionFile | null {
  if (raw === null || typeof raw !== "object") return null;
  const j = raw as Record<string, unknown>;
  const sessionId = s(j.sessionId);
  if (!sessionId) return null;
  return {
    pid: n(j.pid),
    sessionId,
    name: s(j.nameSource) && s(j.nameSource) !== "derived" ? s(j.name) : "",
    cwd: s(j.cwd),
    status: s(j.status),
    startedAt: n(j.startedAt),
    updatedAt: n(j.updatedAt),
    statusUpdatedAt: n(j.statusUpdatedAt),
    kind: s(j.kind),
    entrypoint: s(j.entrypoint),
    version: s(j.version),
  };
}

export function pickSubagentMeta(raw: unknown): SubagentMeta | null {
  if (raw === null || typeof raw !== "object") return null;
  const j = raw as Record<string, unknown>;
  return {
    agentType: s(j.agentType),
    model: s(j.model),
    spawnDepth: n(j.spawnDepth),
    finished: j.finished === true,
    isFork: j.isFork === true,
  };
}

export async function readJsonFile(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

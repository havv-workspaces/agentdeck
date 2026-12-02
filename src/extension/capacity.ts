import { readFile } from "node:fs/promises";
import { type Lang, t } from "../i18n/strings";
import type { CapacityResultRow, CapacityState, CapacityView } from "../shared/protocol";

// Reader for llm-bench capacity.json, schema v1 (llm-bench repo: schema/capacity.schema.json,
// commit 307dccb). Contract: accept any 1.x.y, reject other majors, ignore unknown fields.
// We do not re-validate the whole schema (llm-bench does); malformed pieces are skipped.

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const num0 = (v: unknown): number => num(v) ?? 0;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

export function parseCapacity(text: string): CapacityState {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: "unsupported", reason: "capacity file is not valid JSON" };
  }
  const j = obj(raw);
  if (!j) return { kind: "unsupported", reason: "capacity file is not a JSON object" };
  const sv = str(j.schemaVersion);
  const m = VERSION_RE.exec(sv);
  if (!m) return { kind: "unsupported", reason: "missing or invalid schemaVersion" };
  if (Number(m[1]) !== 1) return { kind: "unsupported", reason: `unsupported schemaVersion ${sv} (reader supports 1.x)` };

  const machine = obj(j.machine) ?? {};
  const cpu = obj(machine.cpu) ?? {};
  const mem = obj(machine.memory) ?? {};
  const runtime = obj(j.runtime) ?? {};
  const rparams = obj(runtime.params) ?? {};
  const tool = obj(j.tool) ?? {};
  const rec = obj(j.recommendations) ?? {};

  const results: CapacityResultRow[] = [];
  for (const r of arr(j.results)) {
    const o = obj(r);
    if (!o || !str(o.model)) continue;
    const mt = obj(o.metrics);
    const row: CapacityResultRow = { model: str(o.model), quant: str(o.quant), status: str(o.status) || "unknown" };
    if (mt) {
      const g = num(mt.genTokensPerSec);
      const p = num(mt.promptTokensPerSec);
      const t = num(mt.ttftMs);
      const rss = num(mt.peakRssBytes);
      if (g !== undefined) row.genTokensPerSec = g;
      if (p !== undefined) row.promptTokensPerSec = p;
      if (t !== undefined) row.ttftMs = t;
      if (rss !== undefined) row.peakRssBytes = rss;
    }
    if (str(o.error)) row.error = str(o.error);
    results.push(row);
  }

  const pa = obj(rec.parallelAgents);
  const parallelAgents =
    pa && num(pa.safe) !== undefined && num(pa.max) !== undefined
      ? {
          safe: num0(pa.safe),
          max: num0(pa.max),
          availableRamBytes: num0(pa.availableRamBytes),
          agentRssBytes: num0(pa.agentRssBytes),
          basis: str(pa.basis),
        }
      : null;

  const models = arr(rec.models).flatMap((x) => {
    const o = obj(x);
    return o && str(o.model) ? [{ model: str(o.model), quant: str(o.quant), reason: str(o.reason) }] : [];
  });

  const nCtx = num(rparams.nCtx);
  const threads = num(rparams.threads);
  const view: CapacityView = {
    schemaVersion: sv,
    generatedAt: str(j.generatedAt),
    tool: [str(tool.name), str(tool.version)].filter(Boolean).join(" "),
    machine: {
      os: str(machine.os),
      cpuModel: str(cpu.model),
      physicalCores: num0(cpu.physicalCores),
      logicalCores: num0(cpu.logicalCores),
      totalBytes: num0(mem.totalBytes),
      availableBytes: num0(mem.availableBytes),
      gpus: arr(machine.gpu).flatMap((g) => {
        const o = obj(g);
        if (!o || !str(o.name)) return [];
        const v = num(o.vramTotalBytes);
        return [v === undefined ? { name: str(o.name) } : { name: str(o.name), vramTotalBytes: v }];
      }),
    },
    runtime: {
      name: str(runtime.name),
      version: str(runtime.version),
      backend: str(runtime.backend),
      ...(nCtx !== undefined ? { nCtx } : {}),
      ...(threads !== undefined ? { threads } : {}),
    },
    results,
    parallelAgents,
    models,
    notes: arr(rec.notes).filter((x): x is string => typeof x === "string"),
    agentWarning: null,
  };
  return { kind: "ok", view };
}

/** Empty/unset path or missing/unreadable file -> hidden. */
export async function readCapacityFile(path: string): Promise<CapacityState> {
  if (!path) return { kind: "hidden" };
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { kind: "hidden" };
  }
  return parseCapacity(text);
}

/** Compares the number of running agent processes (live sessions) with parallelAgents.safe/max. */
export function withAgentWarning(state: CapacityState, running: number, lang: Lang = "en"): CapacityState {
  if (state.kind !== "ok" || !state.view.parallelAgents) return state;
  const { safe, max } = state.view.parallelAgents;
  let level: "ok" | "warn" | "over" = "ok";
  let message = t(lang, "ext.capacity.within", { running, safe, max });
  if (running > max) {
    level = "over";
    message = t(lang, "ext.capacity.over", { running, max });
  } else if (running > safe) {
    level = "warn";
    message = t(lang, "ext.capacity.warn", { running, safe, max });
  }
  return { kind: "ok", view: { ...state.view, agentWarning: { level, running, message } } };
}

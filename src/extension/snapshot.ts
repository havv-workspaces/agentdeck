import type { Lang, LangSetting } from "../i18n/strings";
import type {
  AgentRow,
  CapacityState,
  HardwareInfo,
  RepoRow,
  ResourceSettings,
  SessionRow,
  Snapshot,
  Tokens,
  UpdateStatus,
} from "../shared/protocol";
import type { RepoAssigner } from "./assign";
import { type ContextSettings, contextInfo } from "./context";
import type { ModelCost } from "./parser/line";
import type { SessionFile, SubagentMeta } from "./parser/whitelist";
import { addTokens, dayKey, type SessionAgg, type Store, zeroTokens } from "./store";

export interface PriceEntry {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
export type Pricing = Record<string, PriceEntry>;

export interface SnapshotInput {
  store: Store;
  sessionFiles: SessionFile[];
  metas: Map<string, SubagentMeta>;
  assigner: RepoAssigner;
  context: ContextSettings;
  pricing: Pricing;
  hardware: HardwareInfo;
  /** produced by the capacity reader; receives the running-agent count to compare against */
  capacity: (runningAgents: number) => CapacityState;
  isAlive: (pid: number) => boolean;
  lang?: Lang;
  langSetting?: LangSetting;
  idle?: Snapshot["idleSettings"];
  resource?: ResourceSettings;
  update?: UpdateStatus;
  now: number;
}

export interface SessionCost {
  costUSD: number;
  estimated: boolean;
  partial: boolean;
}

/**
 * cost-state.totalCostUSD is authoritative. Only when hasUnknownModelCost is set do we add
 * a price-table estimate for models that reported no cost (assumption: costUSD == 0 for them).
 */
export function sessionCost(s: SessionAgg, pricing: Pricing): SessionCost {
  const c = s.cost;
  if (!c) return { costUSD: 0, estimated: false, partial: false };
  if (!c.hasUnknownModelCost) return { costUSD: c.totalCostUSD, estimated: false, partial: false };
  let extra = 0;
  let missing = false;
  for (const [model, mu] of Object.entries(c.modelUsage)) {
    if (mu.costUSD > 0) continue;
    const p = findPrice(model, pricing);
    if (!p) {
      missing = true;
      continue;
    }
    extra += priceOf(mu, p);
  }
  return { costUSD: c.totalCostUSD + extra, estimated: extra > 0, partial: missing };
}

function findPrice(model: string, pricing: Pricing): PriceEntry | undefined {
  if (pricing[model]) return pricing[model];
  let best = "";
  for (const k of Object.keys(pricing)) if (model.startsWith(k) && k.length > best.length) best = k;
  return best ? pricing[best] : undefined;
}
const priceOf = (m: ModelCost, p: PriceEntry): number =>
  (m.input * p.input + m.output * p.output + m.cacheRead * p.cacheRead + m.cacheWrite * p.cacheWrite) / 1e6;

export function normalizePricing(raw: unknown): Pricing {
  const out: Pricing = {};
  if (!raw || typeof raw !== "object") return out;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  for (const [model, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const e = v as Record<string, unknown>;
    out[model] = { input: n(e.input), output: n(e.output), cacheRead: n(e.cacheRead), cacheWrite: n(e.cacheWrite) };
  }
  return out;
}

export function buildSnapshot(inp: SnapshotInput): Snapshot {
  const { store, assigner } = inp;
  const today = dayKey(inp.now);
  const live = new Map<string, SessionFile>();
  for (const f of inp.sessionFiles) live.set(f.sessionId, f);

  // Tokens per repo: assigned from each line's own cwd.
  const repos = new Map<string, RepoRow>();
  const row = (label: string): RepoRow => {
    let r = repos.get(label);
    if (!r) repos.set(label, (r = { label, total: zeroTokens(), today: zeroTokens(), costUSD: 0, costEstimated: false, costPartial: false, sessions: 0 }));
    return r;
  };
  for (const [cwd, agg] of store.byCwd) {
    const r = row(assigner.assign(cwd));
    addTokens(r.total, agg.total);
    const d = agg.days.get(today);
    if (d) addTokens(r.today, d);
  }

  const sessions: SessionRow[] = [];
  const totals: Tokens = zeroTokens();
  let totalCost = 0;
  let running = 0;
  for (const s of store.sessions.values()) {
    const file = live.get(s.sessionId);
    const alive = !!file && file.pid > 0 && inp.isAlive(file.pid);
    if (alive) running++;
    const cwd = s.cwd || file?.cwd || "";
    const repo = assigner.assign(cwd);
    const cost = sessionCost(s, inp.pricing);
    const r = row(repo);
    r.costUSD += cost.costUSD;
    r.costEstimated ||= cost.estimated;
    r.costPartial ||= cost.partial;
    r.sessions++;
    totalCost += cost.costUSD;
    addTokens(totals, s.tokens);
    sessions.push({
      sessionId: s.sessionId,
      title: file?.name || store.titles.get(s.sessionId) || "",
      repo,
      model: s.model,
      status: alive ? file?.status || "running" : file ? "ended" : "",
      alive,
      tokens: s.tokens,
      costUSD: cost.costUSD,
      costEstimated: cost.estimated,
      costPartial: cost.partial,
      context: s.ctxTs >= 0 && s.ctxUsed > 0 ? contextInfo(s.ctxUsed, s.model, inp.context) : null,
      lastActivity: Math.max(s.lastTs, file?.updatedAt ?? 0),
    });
  }
  // Sessions known only from sessions/*.json (no usage yet).
  for (const f of inp.sessionFiles) {
    if (store.sessions.has(f.sessionId)) continue;
    const alive = f.pid > 0 && inp.isAlive(f.pid);
    if (alive) running++;
    sessions.push({
      sessionId: f.sessionId,
      title: f.name || store.titles.get(f.sessionId) || "",
      repo: assigner.assign(f.cwd),
      model: "",
      status: alive ? f.status || "running" : "ended",
      alive,
      tokens: zeroTokens(),
      costUSD: 0,
      costEstimated: false,
      costPartial: false,
      context: null,
      lastActivity: f.updatedAt,
    });
  }
  sessions.sort((a, b) => Number(b.alive) - Number(a.alive) || b.lastActivity - a.lastActivity);

  const agents: AgentRow[] = [];
  for (const [key, a] of store.agents) {
    const meta = inp.metas.get(key);
    agents.push({
      agentId: a.agentId,
      sessionId: a.sessionId,
      agentType: meta?.agentType ?? "",
      model: meta?.model || a.model,
      finished: meta?.finished ?? false,
      tokens: a.tokens,
      lastActivity: a.lastTs,
    });
  }
  agents.sort((a, b) => Number(a.finished) - Number(b.finished) || b.lastActivity - a.lastActivity);

  return {
    lang: inp.lang ?? "en",
    langSetting: inp.langSetting ?? "auto",
    idleMinutes: inp.idle?.enabled ? inp.idle.idleMinutes : 0,
    resourceSettings: inp.resource ?? { enabled: true, ramPercent: 75, diskPercent: 75, criticalPercent: 90, cooldownMinutes: 30, excludeDrives: [] },
    idleSettings: inp.idle ?? { enabled: false, idleMinutes: 15, threshold: 0, recentMinutes: 60, cooldownMinutes: 60 },
    windows: inp.context.windows,
    update: inp.update ?? { mode: "off", state: "off" },
    generatedAt: inp.now,
    repos: [...repos.values()].sort((a, b) => b.costUSD - a.costUSD || b.total.output - a.total.output),
    sessions: sessions.slice(0, 50),
    agents: agents.slice(0, 50),
    totals: { tokens: totals, costUSD: totalCost, runningSessions: running },
    hardware: inp.hardware,
    capacity: inp.capacity(running),
    thresholds: inp.context.thresholds,
    skippedLines: store.skippedLines,
  };
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

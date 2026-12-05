import type { Tokens } from "../shared/protocol";
import type { CostRecord, LineRecord, TitleRecord, UsageRecord } from "./parser/line";

export const zeroTokens = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
export function addTokens(a: Tokens, b: Tokens): void {
  a.input += b.input;
  a.output += b.output;
  a.cacheRead += b.cacheRead;
  a.cacheWrite += b.cacheWrite;
}
const fromUsage = (u: UsageRecord): Tokens => ({
  input: u.input,
  output: u.output,
  cacheRead: u.cacheRead,
  cacheWrite: u.cacheWrite,
});

export interface SessionAgg {
  sessionId: string;
  cwd: string;
  cwdTs: number;
  model: string;
  tokens: Tokens;
  cost: CostRecord | null;
  /** context in use at the latest main-thread assistant call */
  ctxUsed: number;
  ctxTs: number;
  lastTs: number;
}

export interface AgentAgg {
  sessionId: string;
  agentId: string;
  model: string;
  tokens: Tokens;
  lastTs: number;
}

export interface CwdAgg {
  total: Tokens;
  /** local-date key (YYYY-MM-DD) -> tokens */
  days: Map<string, Tokens>;
}

export const dayKey = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Max remembered message ids per session for streaming-duplicate detection. */
export const SEEN_CAP = 4096;

export class Store {
  readonly sessions = new Map<string, SessionAgg>();
  readonly agents = new Map<string, AgentAgg>();
  readonly byCwd = new Map<string, CwdAgg>();
  /** sessionId -> latest ai-title (file order); display only, never logged */
  readonly titles = new Map<string, string>();
  skippedLines = 0;
  private readonly seen = new Map<string, Set<string>>();

  ingest(rec: LineRecord): void {
    if (rec.kind === "title") return this.ingestTitle(rec);
    if (rec.kind === "cost") return this.ingestCost(rec);
    this.ingestUsage(rec);
  }

  private session(id: string): SessionAgg {
    let s = this.sessions.get(id);
    if (!s) {
      s = { sessionId: id, cwd: "", cwdTs: -1, model: "", tokens: zeroTokens(), cost: null, ctxUsed: 0, ctxTs: -1, lastTs: 0 };
      this.sessions.set(id, s);
    }
    return s;
  }

  private ingestTitle(rec: TitleRecord): void {
    // Later ai-title records supersede earlier ones; no session entry is created for title-only ids.
    this.titles.set(rec.sessionId, rec.title);
  }

  private ingestCost(rec: CostRecord): void {
    // File order: later cost-state lines for a session supersede earlier ones.
    this.session(rec.sessionId).cost = rec;
  }

  private ingestUsage(u: UsageRecord): void {
    // The same message.id is written several times while streaming; count once.
    let seen = this.seen.get(u.sessionId);
    if (!seen) this.seen.set(u.sessionId, (seen = new Set()));
    if (seen.has(u.messageId)) return;
    seen.add(u.messageId);
    // Streaming duplicates sit next to each other in the file, so only recent ids matter.
    // Evict the oldest (Set keeps insertion order) to bound memory (~215 B/id otherwise).
    if (seen.size > SEEN_CAP) seen.delete(seen.values().next().value as string);

    const t = fromUsage(u);
    const s = this.session(u.sessionId);
    addTokens(s.tokens, t);
    if (u.ts > s.lastTs) s.lastTs = u.ts;
    if (u.cwd && u.ts >= s.cwdTs) {
      s.cwd = u.cwd;
      s.cwdTs = u.ts;
    }
    if (!u.sidechain && u.ts >= s.ctxTs) {
      s.ctxTs = u.ts;
      s.ctxUsed = u.input + u.cacheRead + u.cacheWrite;
      if (u.model) s.model = u.model;
    }
    if (u.sidechain && u.agentId) {
      const key = `${u.sessionId}/${u.agentId}`;
      let a = this.agents.get(key);
      if (!a) this.agents.set(key, (a = { sessionId: u.sessionId, agentId: u.agentId, model: "", tokens: zeroTokens(), lastTs: 0 }));
      addTokens(a.tokens, t);
      if (u.model) a.model = u.model;
      if (u.ts > a.lastTs) a.lastTs = u.ts;
    }

    const cwdKey = u.cwd;
    let c = this.byCwd.get(cwdKey);
    if (!c) this.byCwd.set(cwdKey, (c = { total: zeroTokens(), days: new Map() }));
    addTokens(c.total, t);
    if (u.ts > 0) {
      const k = dayKey(u.ts);
      let d = c.days.get(k);
      if (!d) c.days.set(k, (d = zeroTokens()));
      addTokens(d, t);
    }
  }
}

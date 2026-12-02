// Whitelist parser for one jsonl line. Only numeric/status fields are extracted;
// conversation content (message.content etc.) is never copied out of this function.

export interface UsageRecord {
  kind: "usage";
  sessionId: string;
  messageId: string;
  model: string;
  cwd: string;
  /** epoch ms, 0 when missing/unparseable */
  ts: number;
  sidechain: boolean;
  agentId: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelCost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUSD: number;
}

export interface CostRecord {
  kind: "cost";
  sessionId: string;
  totalCostUSD: number;
  hasUnknownModelCost: boolean;
  modelUsage: Record<string, ModelCost>;
}

/**
 * {type:"ai-title", aiTitle, sessionId}: derived from the conversation. Kept only for local webview
 * display (user-approved); trimmed and capped, never logged. No other field of the record is read.
 */
export interface TitleRecord {
  kind: "title";
  sessionId: string;
  title: string;
}

export type LineRecord = UsageRecord | CostRecord | TitleRecord;

export const MAX_TITLE_CHARS = 80;
export function cleanTitle(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.replace(/\s+/g, " ").trim();
  const chars = Array.from(t);
  return chars.length > MAX_TITLE_CHARS ? chars.slice(0, MAX_TITLE_CHARS - 1).join("") + "\u2026" : t;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Returns null for unknown record types, malformed JSON, or records without a session id. */
export function parseLine(line: string): LineRecord | null {
  // Cheap pre-filter: avoid JSON.parse on huge irrelevant lines (api-request-blob etc.).
  const maybeAssistant = line.includes('"type":"assistant"');
  const maybeCost = line.includes('"type":"cost-state"');
  const maybeTitle = line.includes('"type":"ai-title"');
  if (!maybeAssistant && !maybeCost && !maybeTitle) return null;
  let j: Record<string, unknown> | null;
  try {
    j = obj(JSON.parse(line));
  } catch {
    return null;
  }
  if (!j) return null;
  const sessionId = str(j.sessionId);
  if (!sessionId) return null;

  if (j.type === "ai-title") {
    const title = cleanTitle(j.aiTitle);
    return title ? { kind: "title", sessionId, title } : null;
  }

  if (j.type === "assistant") {
    const msg = obj(j.message);
    const usage = obj(msg?.usage);
    const messageId = str(msg?.id);
    if (!msg || !usage || !messageId) return null;
    const t = typeof j.timestamp === "string" ? Date.parse(j.timestamp) : NaN;
    return {
      kind: "usage",
      sessionId,
      messageId,
      model: str(msg.model),
      cwd: str(j.cwd),
      ts: Number.isFinite(t) ? t : 0,
      sidechain: j.isSidechain === true,
      agentId: str(j.agentId),
      input: num(usage.input_tokens),
      output: num(usage.output_tokens),
      cacheRead: num(usage.cache_read_input_tokens),
      cacheWrite: num(usage.cache_creation_input_tokens),
    };
  }

  if (j.type === "cost-state") {
    const modelUsage: Record<string, ModelCost> = {};
    const mu = obj(j.modelUsage);
    if (mu) {
      for (const [model, v] of Object.entries(mu)) {
        const m = obj(v);
        if (!m) continue;
        modelUsage[model] = {
          input: num(m.inputTokens),
          output: num(m.outputTokens),
          cacheRead: num(m.cacheReadInputTokens),
          cacheWrite: num(m.cacheCreationInputTokens),
          costUSD: num(m.costUSD),
        };
      }
    }
    return {
      kind: "cost",
      sessionId,
      totalCostUSD: num(j.totalCostUSD),
      hasUnknownModelCost: j.hasUnknownModelCost === true,
      modelUsage,
    };
  }
  return null;
}

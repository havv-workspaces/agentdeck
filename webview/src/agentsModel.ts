import type { AgentRow, Tokens } from "../../src/shared/protocol";

// Pure view model for the subagent list (kept out of the component so it can be unit-tested).

export interface AgentTypeGroup {
  /** agentType as reported ("" when unknown; the view shows a fallback label) */
  type: string;
  count: number;
  tokens: number;
  /** most recent activity among the group's agents */
  lastActivity: number;
}

export interface AgentGroups {
  /** agents still running, most recent first (the snapshot already sorts them this way) */
  running: AgentRow[];
  /** finished agents folded by type, most recently active type first */
  finished: AgentTypeGroup[];
  finishedCount: number;
}

export const sumAgentTokens = (t: Tokens): number => t.input + t.output + t.cacheRead + t.cacheWrite;

/** Running agents stay as rows; finished ones collapse to one line per agentType. */
export function groupAgents(rows: AgentRow[]): AgentGroups {
  const running = rows.filter((a) => !a.finished).sort((a, b) => b.lastActivity - a.lastActivity);
  const byType = new Map<string, AgentTypeGroup>();
  let finishedCount = 0;
  for (const a of rows) {
    if (!a.finished) continue;
    finishedCount++;
    const g = byType.get(a.agentType) ?? { type: a.agentType, count: 0, tokens: 0, lastActivity: 0 };
    g.count++;
    g.tokens += sumAgentTokens(a.tokens);
    g.lastActivity = Math.max(g.lastActivity, a.lastActivity);
    byType.set(a.agentType, g);
  }
  const finished = [...byType.values()].sort((a, b) => b.lastActivity - a.lastActivity);
  return { running, finished, finishedCount };
}

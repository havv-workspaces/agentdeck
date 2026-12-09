import { describe, expect, it } from "vitest";
import type { AgentRow } from "../src/shared/protocol";
import { groupAgents } from "../webview/src/agentsModel";

const row = (id: string, over: Partial<AgentRow> = {}): AgentRow => ({
  agentId: id,
  sessionId: "s",
  agentType: "general-purpose",
  model: "m",
  finished: false,
  tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
  lastActivity: 0,
  ...over,
});

describe("subagent list model", () => {
  it("keeps running agents as rows, newest first", () => {
    const g = groupAgents([row("old", { lastActivity: 1 }), row("new", { lastActivity: 9 }), row("done", { finished: true })]);
    expect(g.running.map((a) => a.agentId)).toEqual(["new", "old"]);
  });

  it("folds finished agents by type with summed tokens, count and latest activity", () => {
    const g = groupAgents([
      row("a", { finished: true, lastActivity: 5 }),
      row("b", { finished: true, lastActivity: 8 }),
      row("c", { finished: true, agentType: "Explore", lastActivity: 20 }),
      row("d", { finished: true, agentType: "", lastActivity: 1 }),
    ]);
    expect(g.finishedCount).toBe(4);
    expect(g.finished.map((x) => x.type)).toEqual(["Explore", "general-purpose", ""]);
    expect(g.finished[1]).toEqual({ type: "general-purpose", count: 2, tokens: 20, lastActivity: 8 });
  });

  it("returns nothing for an empty list", () => {
    expect(groupAgents([])).toEqual({ running: [], finished: [], finishedCount: 0 });
  });
});

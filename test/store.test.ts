import { describe, expect, it } from "vitest";
import type { UsageRecord } from "../src/extension/parser/line";
import { SEEN_CAP, Store } from "../src/extension/store";

const rec = (messageId: string, output = 1): UsageRecord => ({
  kind: "usage",
  sessionId: "s1",
  messageId,
  model: "m",
  cwd: "D:/x",
  ts: 1,
  sidechain: false,
  agentId: "",
  input: 0,
  output,
  cacheRead: 0,
  cacheWrite: 0,
});

describe("Store dedupe", () => {
  it("counts a streamed message id once", () => {
    const s = new Store();
    s.ingest(rec("a"));
    s.ingest(rec("a"));
    expect(s.sessions.get("s1")!.tokens.output).toBe(1);
  });

  it("bounds remembered ids per session while still deduping recent ones", () => {
    const s = new Store();
    for (let i = 0; i < SEEN_CAP + 100; i++) s.ingest(rec(`m${i}`));
    const last = `m${SEEN_CAP + 99}`;
    s.ingest(rec(last)); // recent duplicate: ignored
    expect(s.sessions.get("s1")!.tokens.output).toBe(SEEN_CAP + 100);
    // internal set must not exceed the cap
    const seen = (s as unknown as { seen: Map<string, Set<string>> }).seen.get("s1")!;
    expect(seen.size).toBeLessThanOrEqual(SEEN_CAP);
  });
});

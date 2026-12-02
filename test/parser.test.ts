import { readFileSync } from "node:fs";
import { writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLine, type LineRecord } from "../src/extension/parser/line";
import { newFileState, readAppended } from "../src/extension/parser/reader";
import { pickSession, pickSubagentMeta } from "../src/extension/parser/whitelist";
import { appendLines, assistantLine, tmpDir, writeLines } from "./helpers";

const fixture = join(__dirname, "fixtures", "session-a.jsonl");

async function readAll(path: string): Promise<{ recs: LineRecord[]; skipped: number }> {
  const recs: LineRecord[] = [];
  let skipped = 0;
  await readAppended(path, newFileState(), (l) => {
    const r = parseLine(l);
    if (r) recs.push(r);
    else skipped++;
  });
  return { recs, skipped };
}

describe("parseLine", () => {
  it("extracts usage and cost, skips unknown/garbage lines", async () => {
    const { recs } = await readAll(fixture);
    expect(recs.filter((r) => r.kind === "usage")).toHaveLength(3); // streamed dup is deduped later, not here
    const costs = recs.filter((r) => r.kind === "cost");
    expect(costs).toHaveLength(2);
    const u = recs[0]!;
    expect(u).toMatchObject({ kind: "usage", messageId: "msg_1", input: 10, cacheRead: 1000, cacheWrite: 100, output: 20 });
  });

  it("never leaks conversation content (sentinel)", async () => {
    const { recs } = await readAll(fixture);
    expect(JSON.stringify(recs)).not.toContain("SENTINEL");
  });

  it("returns null for broken JSON and records without sessionId", () => {
    expect(parseLine('{"type":"assistant","sessionId":')).toBeNull();
    expect(parseLine('{"type":"assistant","message":{"id":"x","usage":{}}}')).toBeNull();
  });

  it("ai-title: keeps only the trimmed, capped title; ignores other fields", () => {
    const r = parseLine(JSON.stringify({ type: "ai-title", aiTitle: "  Fix   the\nbug  ", sessionId: "s1", extra: "SENTINEL_E" }));
    expect(r).toEqual({ kind: "title", sessionId: "s1", title: "Fix the bug" });
    expect(JSON.stringify(r)).not.toContain("SENTINEL");
    const long = parseLine(JSON.stringify({ type: "ai-title", aiTitle: "x".repeat(300), sessionId: "s1" }));
    expect(long?.kind === "title" && Array.from(long.title).length).toBe(80);
    expect(parseLine(JSON.stringify({ type: "ai-title", aiTitle: "", sessionId: "s1" }))).toBeNull();
    expect(parseLine(JSON.stringify({ type: "ai-title", aiTitle: "t" }))).toBeNull();
  });

  it("whitelists sessions/*.json and meta.json fields only", () => {
    const s = pickSession({
      pid: 1,
      sessionId: "s",
      cwd: "c",
      status: "busy",
      name: "SENTINEL_NAME",
      nameSource: "SENTINEL_NS",
      messagingSocketPath: "SENTINEL_SOCKET",
      peerFeatures: { a: "SENTINEL_X" },
    });
    expect(s?.name).toBe("SENTINEL_NAME"); // user-set (nameSource != derived), display-only, approved by the user
    expect(pickSession({ pid: 1, sessionId: "s", name: "SENTINEL_AUTO", nameSource: "derived" })?.name).toBe("");
    expect(pickSession({ pid: 1, sessionId: "s", name: "SENTINEL_NOSRC" })?.name).toBe("");
    expect(JSON.stringify({ ...s, name: "" })).not.toContain("SENTINEL");
    expect(JSON.stringify(s)).not.toContain("nameSource");
    expect(s?.status).toBe("busy");
    const m = pickSubagentMeta({ agentType: "Explore", description: "SENTINEL_DESC", toolUseId: "SENTINEL_T", finished: true });
    expect(JSON.stringify(m)).not.toContain("SENTINEL");
    expect(m?.finished).toBe(true);
  });
});

describe("readAppended", () => {
  it("keeps a partial trailing line (and split UTF-8) until completed", async () => {
    const dir = await tmpDir();
    const p = join(dir, "a.jsonl");
    const line = assistantLine({ sessionId: "s", id: "m1", cwd: "/x/éè", input: 7 });
    const buf = Buffer.from(line + "\n");
    const cut = buf.indexOf(Buffer.from("é")) + 1; // cut inside the 2-byte char
    await writeFile(p, buf.subarray(0, cut));
    const st = newFileState();
    const got: string[] = [];
    await readAppended(p, st, (l) => got.push(l));
    expect(got).toHaveLength(0);
    await writeFile(p, buf);
    await readAppended(p, st, (l) => got.push(l));
    expect(got).toHaveLength(1);
    expect(parseLine(got[0]!)).toMatchObject({ cwd: "/x/éè", input: 7 });
  });

  it("detects truncation", async () => {
    const dir = await tmpDir();
    const p = join(dir, "t.jsonl");
    await writeLines(p, [assistantLine({ sessionId: "s", id: "m1", cwd: "/a" })]);
    const st = newFileState();
    await readAppended(p, st, () => {});
    await writeFile(p, "");
    const r = await readAppended(p, st, () => {});
    expect(r.truncated).toBe(true);
  });

  it("reads a large generated file once, then only the appended bytes", async () => {
    const dir = await tmpDir();
    const p = join(dir, "big.jsonl");
    const filler = JSON.stringify({ type: "api-request-blob", sessionId: "s", message: { content: "x".repeat(2000) } });
    const batch: string[] = [];
    for (let i = 0; i < 20000; i++) {
      batch.push(i % 10 === 0 ? assistantLine({ sessionId: "s", id: "m" + i, cwd: "/a", input: 1 }) : filler);
    }
    // ~45 MB
    for (let k = 0; k < 5; k++) await appendLines(p, batch);
    const size = (await stat(p)).size;
    expect(size).toBeGreaterThan(40 * 1024 * 1024);

    const st = newFileState();
    let usage = 0;
    const t0 = Date.now();
    const r1 = await readAppended(p, st, (l) => {
      if (parseLine(l)?.kind === "usage") usage++;
    });
    expect(r1.bytesRead).toBe(size);
    expect(usage).toBe(10000);
    expect(Date.now() - t0).toBeLessThan(20000);

    const extra = assistantLine({ sessionId: "s", id: "new", cwd: "/a" });
    await appendLines(p, [extra]);
    const r2 = await readAppended(p, st, () => usage++);
    expect(r2.bytesRead).toBe(Buffer.byteLength(extra) + 1);
    expect(usage).toBe(10001);
  });
});

describe("fixture sanity", () => {
  it("fixture really contains the sentinel (so the leak test is meaningful)", () => {
    expect(readFileSync(fixture, "utf8")).toContain("SENTINEL_ASSISTANT_TEXT");
  });
});

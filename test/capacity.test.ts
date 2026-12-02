import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCapacity, readCapacityFile, withAgentWarning } from "../src/extension/capacity";
import { HardwareSampler } from "../src/extension/hardware";

// Fixtures: copied from llm-bench examples at commit 307dccb (see fixtures/capacity/SOURCE.txt).
const dir = join(__dirname, "fixtures", "capacity");
const load = (f: string) => readFileSync(join(dir, f), "utf8");

describe("capacity reader", () => {
  it("reads valid-full.json: machine, results, recommendations", () => {
    const s = parseCapacity(load("valid-full.json"));
    expect(s.kind).toBe("ok");
    if (s.kind !== "ok") return;
    const v = s.view;
    expect(v.machine).toMatchObject({ logicalCores: 16, totalBytes: 34359738368 });
    expect(v.machine.gpus[0]?.name).toContain("RTX");
    expect(v.runtime).toMatchObject({ backend: "cuda", nCtx: 4096, threads: 8 });
    const ok = v.results.find((r) => r.status === "ok")!;
    expect(ok).toMatchObject({ genTokensPerSec: 48.7, ttftMs: 310.5, peakRssBytes: 5368709120 });
    const oom = v.results.find((r) => r.status === "oom")!;
    expect(oom.error).toBeTruthy();
    expect(oom.genTokensPerSec).toBeUndefined();
    expect(v.parallelAgents).toMatchObject({ safe: 4, max: 6, availableRamBytes: 21474836480, agentRssBytes: 367001600 });
    expect(v.models.length).toBe(1);
  });

  it("reads valid-no-gpu.json", () => {
    const s = parseCapacity(load("valid-no-gpu.json"));
    expect(s.kind).toBe("ok");
    if (s.kind === "ok") expect(s.view.machine.gpus).toEqual([]);
  });

  it("accepts any 1.x and ignores unknown fields", () => {
    const j = JSON.parse(load("valid-full.json"));
    j.schemaVersion = "1.7.3";
    j.brandNewTopLevel = { a: 1 };
    j.machine.futureThing = "x";
    j.results[0].extra = [1];
    const s = parseCapacity(JSON.stringify(j));
    expect(s.kind).toBe("ok");
  });

  it("rejects other majors and invalid versions", () => {
    expect(parseCapacity(load("invalid/major-2.json")).kind).toBe("unsupported");
    expect(parseCapacity('{"schemaVersion":"0.9.0"}').kind).toBe("unsupported");
    expect(parseCapacity('{"schemaVersion":1}').kind).toBe("unsupported");
    expect(parseCapacity("not json").kind).toBe("unsupported");
    expect(parseCapacity("[]").kind).toBe("unsupported");
  });

  it("never throws on the schema-invalid examples (tolerant reader)", () => {
    for (const f of readdirSync(join(dir, "invalid"))) {
      const s = parseCapacity(load(join("invalid", f)));
      expect(["ok", "unsupported"]).toContain(s.kind);
    }
    // missing recommendations -> no parallelAgents, no warning
    const s = parseCapacity(load("invalid/missing-recommendations.json"));
    expect(s.kind === "ok" && s.view.parallelAgents).toBeNull();
  });

  it("is hidden when path is empty or file is missing", async () => {
    expect((await readCapacityFile("")).kind).toBe("hidden");
    expect((await readCapacityFile(join(dir, "nope.json"))).kind).toBe("hidden");
    expect((await readCapacityFile(join(dir, "valid-full.json"))).kind).toBe("ok");
  });

  it("warns when running agents exceed parallelAgents.safe / max", () => {
    const base = parseCapacity(load("valid-full.json")); // safe 4, max 6
    const lvl = (n: number) => {
      const s = withAgentWarning(base, n);
      return s.kind === "ok" ? s.view.agentWarning?.level : undefined;
    };
    expect(lvl(0)).toBe("ok");
    expect(lvl(4)).toBe("ok");
    expect(lvl(5)).toBe("warn");
    expect(lvl(6)).toBe("warn");
    expect(lvl(7)).toBe("over");
    expect(withAgentWarning({ kind: "hidden" }, 9)).toEqual({ kind: "hidden" });
  });
});

describe("hardware sampler", () => {
  it("reports RAM, gpu n/a and CPU after two samples", async () => {
    const h = new HardwareSampler();
    const a = h.sample();
    expect(a.cpuPercent).toBeNull();
    expect(a.ramTotal).toBeGreaterThan(0);
    expect(a.gpu).toBe("n/a");
    await new Promise((r) => setTimeout(r, 100));
    const b = h.sample();
    if (b.cpuPercent !== null) {
      expect(b.cpuPercent).toBeGreaterThanOrEqual(0);
      expect(b.cpuPercent).toBeLessThanOrEqual(100);
    }
  });
});

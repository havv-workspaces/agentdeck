import { readFileSync, readdirSync, existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanupTmp, createdTmpDirs, tmpDir } from "./helpers";

describe("tests clean up their temp directories", () => {
  let first = "";

  it("creates a directory with a file inside", async () => {
    first = await tmpDir();
    await writeFile(join(first, "big.bin"), Buffer.alloc(1024 * 1024));
    expect(existsSync(first)).toBe(true);
  });

  it("the previous test's directory was removed by the global afterEach", () => {
    expect(first).not.toBe("");
    expect(existsSync(first)).toBe(false);
  });

  it("cleanupTmp removes everything created so far and only that", async () => {
    const a = await tmpDir();
    const b = await tmpDir();
    const other = join(tmpdir(), `agentdeck-test-not-ours-${process.pid}`);
    await cleanupTmp();
    expect(existsSync(a)).toBe(false);
    expect(existsSync(b)).toBe(false);
    expect(createdTmpDirs().length).toBeGreaterThanOrEqual(3);
    expect(existsSync(other)).toBe(false); // never created, never touched
    expect(readdirSync(tmpdir()).filter((n) => createdTmpDirs().some((d) => d.endsWith(n)) && existsSync(join(tmpdir(), n)))).toEqual([]);
  });

  it("no test file creates temp directories behind the helper's back", () => {
    const dir = __dirname;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "helpers.ts" && n !== "tmpcleanup.test.ts")) {
      const text = readFileSync(join(dir, f), "utf8");
      expect(/\bmkdtemp(Sync)?\s*\(/.test(text), `${f} must use tmpDir() from helpers`).toBe(false);
      expect(/os\.tmpdir|\btmpdir\s*\(/.test(text), `${f} must not write to the OS temp dir directly`).toBe(false);
    }
  });
});

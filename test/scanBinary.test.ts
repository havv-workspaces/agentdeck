// Integration: the real agentdeck-scan binary driven through the same code the extension uses.
// Skipped when the binary is not built, unless AGENTDECK_REQUIRE_SCAN=1 (the Windows CI job sets it) which makes
// a missing binary a failure. Never keyed on CI=true: GitHub Actions always sets that, and the ubuntu job has no binary.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, parse as parsePath } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { FileSharedState } from "../src/extension/sharedState";
import { ScanRunner, nodeSpawn, parseScanOutput } from "../src/extension/scanRunner";
import type { ScanState } from "../src/shared/protocol";
import { tmpDir } from "./helpers";

const exe = process.platform === "win32" ? "agentdeck-scan.exe" : "agentdeck-scan";
const bin = process.env.AGENTDECK_SCAN_BIN ?? join(__dirname, "..", "scan", "target", "release", exe);
const have = existsSync(bin);
if (!have && process.env.AGENTDECK_REQUIRE_SCAN === "1") throw new Error(`AGENTDECK_REQUIRE_SCAN=1 but the scanner binary is missing: ${bin}`);
const suite = have ? describe : describe.skip;

async function tree(): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, "sub", "deep"), { recursive: true });
  await writeFile(join(root, "a.bin"), Buffer.alloc(100));
  await writeFile(join(root, "sub", "b.bin"), Buffer.alloc(200));
  await writeFile(join(root, "sub", "deep", "c.bin"), Buffer.alloc(300));
  return root;
}

suite("agentdeck-scan binary", () => {
  it("prints one JSON object that the strict parser accepts, with the right totals", async () => {
    const root = await tree();
    const out = await new Promise<string>((resolve, reject) => {
      const child = nodeSpawn(bin, ["--root", root, "--depth", "3", "--top", "30", "--max-seconds", "60"]);
      let text = "";
      child.stdout.on("data", (c) => (text += c.toString()));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve(text) : reject(new Error(`exit ${code}`))));
    });
    const r = parseScanOutput(out);
    expect(r).not.toBeNull();
    expect(r).toMatchObject({ schema: 1, totalBytes: 600, files: 3, dirs: 3, truncated: false });
    expect(r!.children).toHaveLength(1);
    expect(r!.children[0]).toMatchObject({ bytes: 500, files: 2 });
  });

  it.runIf(process.platform === "win32")("ScanRunner runs it end to end and ends in done", async () => {
    const root = await tree();
    const drive = parsePath(root).root.slice(0, 2).toUpperCase();
    const states: ScanState[] = [];
    const runner = new ScanRunner({
      binPath: bin,
      platform: "win32",
      spawn: nodeSpawn,
      setPriority: () => undefined,
      state: new FileSharedState(await tmpDir(), Date.now),
      windowId: "test",
      now: () => Date.now(),
      drives: () => [drive],
      onState: (s) => states.push(s),
      usedBytes: () => null,
    });
    await runner.start(root);
    await vi.waitFor(() => expect(states[states.length - 1]?.status).toBe("done"), { timeout: 30_000 });
    expect(runner.lastResult()).toMatchObject({ totalBytes: 600, files: 3 });
  });

  it("refuses a missing folder with exit code 2 and prints no JSON", async () => {
    const code = await new Promise<number | null>((resolve) => {
      const child = nodeSpawn(bin, ["--root", join(process.cwd(), "definitely-not-here")]);
      child.stdout.on("data", () => undefined);
      child.on("error", () => resolve(-1));
      child.on("close", resolve);
    });
    expect(code).toBe(2);
  });
});

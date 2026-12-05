import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SENTINEL = "SENTINEL_";

// Every temp directory a test creates goes through tmpDir(): it is remembered and removed by the global
// afterEach in test/setup.ts (also when the test fails), so the suite never leaves anything in %TEMP%.
// Only directories created by this run are removed (never by name pattern).
const live = new Set<string>();
const everCreated: string[] = [];

export async function tmpDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "agentdeck-test-"));
  live.add(d);
  everCreated.push(d);
  return d;
}

/** Removes one directory; retries because Windows may report EBUSY/EPERM while a handle is still closing. */
export async function removeTmp(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  live.delete(dir);
}

/** Removes every directory created by tmpDir() that still exists. */
export async function cleanupTmp(): Promise<void> {
  await Promise.all([...live].map(removeTmp));
}

/** All directories this worker ever created (for the leak guard). */
export const createdTmpDirs = (): readonly string[] => everCreated;

export function assistantLine(o: {
  sessionId: string;
  id: string;
  cwd: string;
  ts?: string;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  sidechain?: boolean;
  agentId?: string;
  model?: string;
}): string {
  return JSON.stringify({
    type: "assistant",
    sessionId: o.sessionId,
    cwd: o.cwd,
    timestamp: o.ts ?? "2026-12-01T10:00:00.000Z",
    isSidechain: o.sidechain ?? false,
    ...(o.agentId ? { agentId: o.agentId } : {}),
    message: {
      id: o.id,
      model: o.model ?? "claude-fake-1",
      content: [{ type: "text", text: "SENTINEL_FAKE_CONTENT" }],
      usage: {
        input_tokens: o.input ?? 1,
        output_tokens: o.output ?? 1,
        cache_read_input_tokens: o.cacheRead ?? 0,
        cache_creation_input_tokens: o.cacheWrite ?? 0,
      },
    },
  });
}

export async function writeLines(path: string, lines: string[]): Promise<void> {
  await writeFile(path, lines.map((l) => l + "\n").join(""));
}
export async function appendLines(path: string, lines: string[]): Promise<void> {
  await appendFile(path, lines.map((l) => l + "\n").join(""));
}

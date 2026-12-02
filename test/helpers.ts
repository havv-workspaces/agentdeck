import { mkdtemp, appendFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SENTINEL = "SENTINEL_";

export const tmpDir = (): Promise<string> => mkdtemp(join(tmpdir(), "agentdeck-test-"));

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

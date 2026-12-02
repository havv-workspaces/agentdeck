import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseLine } from "./parser/line";
import { type FileState, newFileState, readAppended } from "./parser/reader";
import { type SessionFile, type SubagentMeta, pickSession, pickSubagentMeta, readJsonFile } from "./parser/whitelist";
import { Store } from "./store";

const safeReaddir = async (dir: string) => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/**
 * Walks <claudeDir>/projects (layout: <proj>/<session>.jsonl and
 * <proj>/<session>/subagents/agent-<id>.{jsonl,meta.json}) and sessions/*.json,
 * feeding only newly appended bytes into the Store.
 */
export class Scanner {
  store = new Store();
  sessionFiles: SessionFile[] = [];
  /** key: "<sessionId>/<agentId>" */
  metas = new Map<string, SubagentMeta>();
  /** total bytes read from disk over the lifetime (diagnostics/tests) */
  bytesReadTotal = 0;

  private states = new Map<string, FileState>();
  private metaMtime = new Map<string, number>();
  private sessionsSig = "";
  private chain: Promise<unknown> = Promise.resolve();

  constructor(readonly claudeDir: string) {}

  /** Serialized; resolves true when anything changed. */
  scan(): Promise<boolean> {
    const run = this.chain.then(() => this.scanOnce());
    this.chain = run.catch(() => undefined);
    return run;
  }

  private reset(): void {
    this.store = new Store();
    this.states.clear();
    this.metaMtime.clear();
    this.metas.clear();
  }

  private async scanOnce(): Promise<boolean> {
    let changed = false;
    const jsonl: string[] = [];
    const metaFiles: { path: string; sessionId: string; agentId: string }[] = [];
    const projects = join(this.claudeDir, "projects");
    for (const proj of await safeReaddir(projects)) {
      if (!proj.isDirectory()) continue;
      const pdir = join(projects, proj.name);
      for (const e of await safeReaddir(pdir)) {
        if (e.isFile() && e.name.endsWith(".jsonl")) jsonl.push(join(pdir, e.name));
        else if (e.isDirectory()) {
          const sdir = join(pdir, e.name, "subagents");
          for (const f of await safeReaddir(sdir)) {
            if (!f.isFile()) continue;
            const p = join(sdir, f.name);
            if (f.name.endsWith(".jsonl")) jsonl.push(p);
            else if (f.name.endsWith(".meta.json")) {
              const m = /^agent-(.+)\.meta\.json$/.exec(f.name);
              if (m && m[1]) metaFiles.push({ path: p, sessionId: e.name, agentId: m[1] });
            }
          }
        }
      }
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      let truncated = false;
      for (const p of jsonl) {
        let st = this.states.get(p);
        if (!st) this.states.set(p, (st = newFileState()));
        try {
          const r = await readAppended(p, st, (line) => {
            const rec = parseLine(line);
            if (rec) this.store.ingest(rec);
            else if (line.includes('"type":"assistant"') || line.includes('"type":"cost-state"')) this.store.skippedLines++;
          });
          this.bytesReadTotal += r.bytesRead;
          if (r.bytesRead > 0) changed = true;
          if (r.truncated) truncated = true;
        } catch {
          // file vanished or locked between listing and reading: next scan retries
        }
      }
      if (!truncated) break;
      this.reset();
      changed = true;
    }

    for (const mf of metaFiles) {
      try {
        const mt = (await stat(mf.path)).mtimeMs;
        const key = `${mf.sessionId}/${mf.agentId}`;
        if (this.metaMtime.get(key) === mt) continue;
        const meta = pickSubagentMeta(await readJsonFile(mf.path));
        this.metaMtime.set(key, mt);
        if (meta) {
          this.metas.set(key, meta);
          changed = true;
        }
      } catch {
        // ignore
      }
    }

    const sdir = join(this.claudeDir, "sessions");
    const files: SessionFile[] = [];
    for (const e of await safeReaddir(sdir)) {
      if (!e.isFile() || !e.name.endsWith(".json")) continue;
      const s = pickSession(await readJsonFile(join(sdir, e.name)));
      if (s) files.push(s);
    }
    const sig = JSON.stringify(files);
    if (sig !== this.sessionsSig) {
      this.sessionsSig = sig;
      this.sessionFiles = files;
      changed = true;
    }
    return changed;
  }
}

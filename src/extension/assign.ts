import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

export const OTHER = "(other)";
export const WORKSPACE = "(workspace)";

export interface RepoDef {
  /** display label, e.g. "react/apps/my-resume" */
  label: string;
  /** normalized absolute path (forward slashes, lower-cased on win32) */
  key: string;
}

const isWin = process.platform === "win32";

export function normPath(p: string): string {
  let n = p.replace(/\\/g, "/").replace(/\/+$/, "");
  if (isWin) n = n.toLowerCase();
  return n;
}

/** Paths from `[submodule "x"] path = ...` entries; relative paths are resolved against root. */
export function parseGitmodules(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*path\s*=\s*(.+?)\s*$/.exec(line);
    if (m && m[1]) out.push(m[1]);
  }
  return out;
}

export async function loadSubmodules(workspaceRoot: string): Promise<string[]> {
  try {
    const text = await readFile(join(workspaceRoot, ".gitmodules"), "utf8");
    return parseGitmodules(text).map((p) => (isAbsolute(p) ? p : resolve(workspaceRoot, p)));
  } catch {
    return [];
  }
}

export class RepoAssigner {
  private readonly repos: RepoDef[];
  private readonly rootKey: string | null;

  constructor(repoPaths: string[], workspaceRoot?: string) {
    this.repos = repoPaths
      .map((p) => ({ label: p.replace(/\\/g, "/").replace(/\/+$/, ""), key: normPath(p) }))
      .sort((a, b) => b.key.length - a.key.length); // longest prefix wins
    this.rootKey = workspaceRoot ? normPath(workspaceRoot) : null;
    if (workspaceRoot) {
      const rootNorm = workspaceRoot.replace(/\\/g, "/").replace(/\/+$/, "");
      for (const r of this.repos) {
        if (normPath(r.label).startsWith(this.rootKey + "/")) r.label = r.label.slice(rootNorm.length + 1);
      }
    }
  }

  /** Returns the repo label for a cwd; matching is on directory boundaries. */
  assign(cwd: string): string {
    if (!cwd) return OTHER;
    const c = normPath(cwd);
    for (const r of this.repos) {
      if (c === r.key || c.startsWith(r.key + "/")) return r.label;
    }
    if (this.rootKey && (c === this.rootKey || c.startsWith(this.rootKey + "/"))) return WORKSPACE;
    return OTHER;
  }
}

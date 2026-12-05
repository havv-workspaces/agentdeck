import { existsSync, readFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { dirKind } from "../../shared/handoffDir";
import { HANDOFF_DEFAULTS, claudeHomeDir, readScopeFile } from "./config";

// Where the session-handoff plugin stores handoffs for a session's cwd, and whether a recent one exists.
// Mirrors scripts/lib/paths.ts + config layering of the plugin (repo session-handoff, commit fb6a444).
// Only file NAMES and mtimes are read here, never the content of a handoff.

export interface ResolvedDir {
  scopeRoot: string;
  rootRepo: string;
  isSubmodule: boolean;
  submodulePath?: string;
  global: boolean;
  projectSlug: string;
  /** folder holding this project's handoff files and INDEX.md */
  dir: string;
}

export function findGitRoot(start: string): string | null {
  let d = resolve(start);
  for (;;) {
    if (existsSync(join(d, ".git"))) return d;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

export function submodulePaths(repo: string): string[] {
  try {
    const text = readFileSync(join(repo, ".gitmodules"), "utf8");
    return [...text.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => m[1]!.replace(/\\/g, "/").replace(/\/+$/, ""));
  } catch {
    return [];
  }
}

/** Filesystem-safe folder name: unsafe characters become '-'. */
export function safeSlug(s: string): string {
  const out = s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").replace(/-+$/, "");
  return out || "project";
}

export function resolveHandoffDir(cwd: string, config: { handoffDir: string; perSubmodule: boolean }, home: string = homedir()): ResolvedDir {
  const scopeRoot = findGitRoot(cwd) ?? resolve(cwd);
  let rootRepo = scopeRoot;
  let submodulePath: string | undefined;
  for (;;) {
    const parent = findGitRoot(dirname(rootRepo));
    if (!parent) break;
    const rel = relative(parent, rootRepo).split(sep).join("/");
    if (!submodulePaths(parent).includes(rel)) break;
    submodulePath = submodulePath ? `${rel}/${submodulePath}` : rel;
    rootRepo = parent;
  }
  const kind = dirKind(config.handoffDir);
  const rootSlug = safeSlug(basename(rootRepo));
  const projectSlug = submodulePath ? safeSlug(submodulePath) : rootSlug;
  let dir: string;
  if (kind === "rel") {
    const base = config.perSubmodule ? scopeRoot : rootRepo;
    dir = join(base, ...config.handoffDir.split("/"));
  } else {
    const g = kind === "home" ? join(home, ...config.handoffDir.slice(1).split("/").filter(Boolean)) : resolve(config.handoffDir);
    dir = join(g, projectSlug);
  }
  return { scopeRoot, rootRepo, isSubmodule: rootRepo !== scopeRoot, ...(submodulePath ? { submodulePath } : {}), global: kind !== "rel", projectSlug, dir };
}

export interface IdleHandoffConfig {
  handoffDir: string;
  perSubmodule: boolean;
  remindAt: number;
}

/**
 * Effective config for a cwd: defaults < user file < <root repo>/.claude < <scope root>/.claude (later wins; project files cannot set mode/remindAt/autoAt/...),
 * valid keys only; remindAt >= autoAt falls back to 70/85 like the plugin. `claudeHome` = $CLAUDE_CONFIG_DIR or ~/.claude.
 */
export async function effectiveHandoffConfig(cwd: string, claudeHome: string = claudeHomeDir()): Promise<IdleHandoffConfig> {
  const scopeRoot = findGitRoot(cwd) ?? resolve(cwd);
  const files = [join(claudeHome, "session-handoff.json")];
  let rootRepo = scopeRoot;
  for (;;) {
    const parent = findGitRoot(dirname(rootRepo));
    if (!parent || !submodulePaths(parent).includes(relative(parent, rootRepo).split(sep).join("/"))) break;
    rootRepo = parent;
  }
  if (rootRepo !== scopeRoot) files.push(join(rootRepo, ".claude", "session-handoff.json"));
  files.push(join(scopeRoot, ".claude", "session-handoff.json"));
  let c = { ...HANDOFF_DEFAULTS };
  // plugin 0.2.1: project files are untrusted (user-only keys ignored, handoffDir relative inside the repo)
  for (const [i, f] of files.entries()) c = { ...c, ...(await readScopeFile(f, { project: i > 0, claudeHome })).values };
  if (c.remindAt >= c.autoAt) c = { ...c, remindAt: HANDOFF_DEFAULTS.remindAt, autoAt: HANDOFF_DEFAULTS.autoAt };
  return { handoffDir: c.handoffDir, perSubmodule: c.perSubmodule, remindAt: c.remindAt };
}

/**
 * "recent": the newest .md in `dir` (INDEX.md included, _shared.md excluded) has an mtime within `recentMs`.
 * "none": folder missing, empty, or only old files. Only names and mtimes are read.
 */
export async function recentHandoff(dir: string, now: number, recentMs: number): Promise<"recent" | "none"> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith(".md") && n !== "_shared.md");
  } catch {
    return "none";
  }
  let newest = 0;
  for (const n of names) {
    try {
      const m = (await stat(join(dir, n))).mtimeMs;
      if (m > newest) newest = m;
    } catch {
      /* vanished between readdir and stat */
    }
  }
  return newest > 0 && now - newest <= recentMs ? "recent" : "none";
}

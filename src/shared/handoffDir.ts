// handoffDir rules of the session-handoff plugin (repo session-handoff, scripts/lib/config.ts, commit 6492b4f).
// Pure (no node imports) so the webview can use it too.

export type DirKind = "home" | "abs" | "rel";

export function dirKind(dir: string): DirKind {
  if (dir === "~" || dir.startsWith("~/")) return "home";
  if (dir.startsWith("/") || /^[a-zA-Z]:(\/|$)/.test(dir)) return "abs";
  return "rel";
}

// Top-level system locations that must never receive handoff files (lowercase, drive stripped).
const SYSTEM_TOP = new Set([
  "etc", "bin", "sbin", "usr", "lib", "lib64", "boot", "dev", "proc", "sys", "system", "library",
  "windows", "program files", "program files (x86)", "programdata",
]);

export function isSystemDir(dir: string): boolean {
  const segs = dir.replace(/^[a-zA-Z]:/, "").split("/").filter(Boolean);
  return segs.length < 2 || SYSTEM_TOP.has(segs[0]!.toLowerCase());
}

/** Normalized handoffDir (forward slashes, no trailing slash) or null when the plugin would reject it. */
export function normalizeHandoffDir(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  if (v.split(/[\\/]/).includes("..")) return null;
  let d = v.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  if (d.length > 1) d = d.replace(/\/+$/, "");
  const kind = dirKind(d);
  if (kind === "rel") d = d.replace(/^\.\//, "");
  if (kind === "abs" && isSystemDir(d)) return null;
  return d && d !== "." ? d : null;
}

/** home/abs: a global folder (files go to <dir>/<project>/, perSubmodule is ignored). */
export const isGlobalDir = (dir: string): boolean => dirKind(dir) !== "rel";

export const GLOBAL_DEFAULT_DIR = "~/.claude/session-handoff";

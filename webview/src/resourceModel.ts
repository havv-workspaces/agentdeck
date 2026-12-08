// Pure helpers for the resource panel and the scan view (no React, no vscode): kept apart so they can be tested.

export type MeterLevel = "ok" | "warn" | "critical";

export function levelClass(percent: number, threshold: number, critical: number): MeterLevel {
  if (percent >= critical) return "critical";
  if (percent >= threshold) return "warn";
  return "ok";
}

/** CSS class of the existing .fill bar: green, amber, red. */
export function meterClass(level: MeterLevel): "ok" | "compact" | "warn" {
  return level === "ok" ? "ok" : level === "warn" ? "compact" : "warn";
}

export function barPercent(part: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.min(100, Math.max(0, (part / total) * 100));
}

/** "C:\Users\x" -> [{C:, C:\}, {Users, C:\Users}, {x, C:\Users\x}]; POSIX paths start at "/". */
export function breadcrumbs(root: string): { label: string; path: string }[] {
  const win = /^[A-Za-z]:/.test(root);
  const parts = root.split(/[\\/]+/).filter(Boolean);
  const out: { label: string; path: string }[] = [];
  if (win) {
    let acc = parts[0] ?? "";
    out.push({ label: acc, path: `${acc}\\` });
    for (const p of parts.slice(1)) {
      acc = `${acc}\\${p}`;
      out.push({ label: p, path: acc });
    }
    return out;
  }
  out.push({ label: "/", path: "/" });
  let acc = "";
  for (const p of parts) {
    acc = `${acc}/${p}`;
    out.push({ label: p, path: acc });
  }
  return out;
}

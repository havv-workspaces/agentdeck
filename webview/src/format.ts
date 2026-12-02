export function fmtTokens(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
  return String(Math.round(n));
}

export function fmtBytes(n: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}

export function fmtUSD(n: number, approx = false): string {
  return `${approx ? "~" : ""}$${n.toFixed(n >= 100 ? 0 : 2)}`;
}

export function fmtAgo(ts: number, now: number): string {
  if (!ts) return "-";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const shortId = (id: string): string => id.slice(0, 8);

export function adviceFor(level: "ok" | "compact" | "warn"): string {
  if (level === "warn") return "Context nearly full: /compact or /clear now";
  if (level === "compact") return "Consider /compact";
  return "";
}

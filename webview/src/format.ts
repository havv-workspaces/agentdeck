import { type Lang, type StringKey, localeOf, t } from "../../src/i18n/strings";

const nf = (lang: Lang, o: Intl.NumberFormatOptions) => new Intl.NumberFormat(localeOf(lang), o);
const fixed = (lang: Lang, digits: number) => nf(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function fmtTokens(n: number, lang: Lang = "en"): string {
  if (n >= 1e9) return fixed(lang, 2).format(n / 1e9) + "B";
  if (n >= 1e6) return fixed(lang, 2).format(n / 1e6) + "M";
  if (n >= 1e3) return fixed(lang, 1).format(n / 1e3) + "k";
  return nf(lang, { maximumFractionDigits: 0, useGrouping: false }).format(Math.round(n));
}

export function fmtBytes(n: number, lang: Lang = "en"): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${fixed(lang, v >= 100 || i === 0 ? 0 : 1).format(v)} ${u[i]}`;
}

export function fmtUSD(n: number, approx = false, lang: Lang = "en"): string {
  const d = n >= 100 ? 0 : 2;
  const s = nf(lang, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  }).format(n);
  return `${approx ? "~" : ""}${s}`;
}

/** Plain number with the language's separators (token counts, percentages). */
export const fmtNum = (n: number, lang: Lang = "en", digits = 0): string => fixed(lang, digits).format(n);

export function fmtAgo(ts: number, now: number, lang: Lang = "en"): string {
  if (!ts) return "-";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  const [key, n]: [StringKey, number] =
    s < 60 ? ["ago.s", s] : s < 3600 ? ["ago.m", Math.floor(s / 60)] : s < 86400 ? ["ago.h", Math.floor(s / 3600)] : ["ago.d", Math.floor(s / 86400)];
  return t(lang, key, { n });
}

/** ISO timestamp -> localized date+time; falls back to the raw string when unparseable. */
export function fmtDateTime(iso: string, lang: Lang = "en"): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(localeOf(lang), { dateStyle: "medium", timeStyle: "short" }).format(d);
}

export function adviceFor(level: "ok" | "compact" | "warn", lang: Lang = "en"): string {
  if (level === "warn") return t(lang, "advice.warn");
  if (level === "compact") return t(lang, "advice.compact");
  return t(lang, "advice.ok");
}

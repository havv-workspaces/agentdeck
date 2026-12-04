import { useEffect, useState } from "react";
import type {
  AgentRow,
  CapacityState,
  CapacityView,
  HardwareInfo,
  HostToWebview,
  RepoRow,
  SessionRow,
  Snapshot,
  Tokens,
  WebviewToHost,
} from "../../src/shared/protocol";
import { type Lang, type StringKey, sessionLabel, t as tr } from "../../src/i18n/strings";
import { describeUpdateError } from "../../src/i18n/updateError";
import { idleBadgeMinutes } from "../../src/shared/idle";
import { GearIcon, SettingsPage } from "./Settings";
import { adviceFor, fmtAgo, fmtBytes, fmtDateTime, fmtNum, fmtTokens, fmtUSD } from "./format";

declare function acquireVsCodeApi(): { postMessage(m: WebviewToHost): void };
const vscode = acquireVsCodeApi();
const post = (m: WebviewToHost) => vscode.postMessage(m);

type T = (key: StringKey, vars?: Record<string, string | number>) => string;
type P = { lang: Lang; t: T };

const shortId = (id: string) => id.slice(0, 8);
const sumTokens = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite;
const statusText = (status: string, t: T): string =>
  status === "running" ? t("ext.status.running") : status === "ended" ? t("ext.status.ended") : status || "-";

export function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [cpu, setCpu] = useState<number[]>([]);
  const [page, setPage] = useState<"main" | "settings">("main");

  useEffect(() => {
    const onMsg = (e: MessageEvent<HostToWebview>) => {
      if (e.data?.type !== "snapshot") return;
      setSnap(e.data.snapshot);
      const c = e.data.snapshot.hardware.cpuPercent;
      if (c !== null) setCpu((h) => [...h.slice(-59), c]);
    };
    window.addEventListener("message", onMsg);
    vscode.postMessage({ type: "ready" });
    return () => window.removeEventListener("message", onMsg);
  }, []);

  if (!snap) return <p className="muted pad">{tr("en", "app.loading")}</p>;
  const lang = snap.lang;
  const t: T = (key, vars) => tr(lang, key, vars);
  if (page === "settings") return <SettingsPage snap={snap} t={t} post={post} onBack={() => setPage("main")} />;
  return (
    <main>
      <header className="page-head">
        <h1>AgentDeck</h1>
        <span className="head-actions">
          <span className="seg" role="radiogroup" aria-label={t("app.language")}>
            {(["vi", "en"] as const).map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={l === lang}
                className={l === lang ? "on" : ""}
                onClick={() => l !== lang && vscode.postMessage({ type: "setLanguage", value: l })}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </span>
          <button type="button" className="btn-2 sm" onClick={() => vscode.postMessage({ type: "refresh" })}>
            {t("app.refresh")}
          </button>
          <button type="button" className="icon-btn" title={t("settings.open")} aria-label={t("settings.open")} onClick={() => setPage("settings")}>
            <GearIcon />
          </button>
        </span>
      </header>
      <Overview snap={snap} lang={lang} t={t} />
      <Repos rows={snap.repos} lang={lang} t={t} />
      <Sessions rows={snap.sessions} thresholds={snap.thresholds} now={snap.generatedAt} idleMin={snap.idleMinutes} lang={lang} t={t} />
      <Agents rows={snap.agents} now={snap.generatedAt} lang={lang} t={t} />
      <Hardware hw={snap.hardware} cpu={cpu} lang={lang} t={t} />
      <Capacity state={snap.capacity} lang={lang} t={t} />
      <UpdateLine u={snap.update} t={t} lang={lang} />
      {snap.skippedLines > 0 && <p className="muted">{t("app.skipped", { n: fmtNum(snap.skippedLines, lang) })}</p>}
    </main>
  );
}

function UpdateLine({ u, t, lang }: { u: Snapshot["update"]; t: T; lang: Lang }) {
  const v = u.version ?? "";
  const text =
    u.mode === "off" ? t("update.off")
    : u.state === "off" ? t("update.pending")
    : u.state === "no-token" ? t("update.noToken")
    : u.state === "up-to-date" ? t("update.upToDate")
    : u.state === "available" ? t("update.available", { version: v })
    : u.state === "installed" ? t("update.installed", { version: v })
    : u.state === "error" ? (u.error ? describeUpdateError(lang, u.error) : t("update.error"))
    : "";
  const auto = u.mode === "auto";
  return (
    <p className="muted small update-line">
      <span>{text}</span>
      <button type="button" className="btn-2 sm" onClick={() => vscode.postMessage({ type: "updateAction", action: auto ? "disable" : "enable" })}>
        {auto ? t("update.btnDisable") : t("update.btnEnable")}
      </button>
    </p>
  );
}

function Overview({ snap, lang, t }: { snap: Snapshot } & P) {
  const tot = snap.totals;
  return (
    <section className="cards">
      <Card label={t("overview.totalCost")} value={fmtUSD(tot.costUSD, false, lang)} />
      <Card label={t("overview.outputTokens")} value={fmtTokens(tot.tokens.output, lang)} />
      <Card label={t("overview.cacheRead")} value={fmtTokens(tot.tokens.cacheRead, lang)} />
      <Card label={t("overview.runningSessions")} value={fmtNum(tot.runningSessions, lang)} />
    </section>
  );
}

const Card = ({ label, value }: { label: string; value: string }) => (
  <div className="card">
    <div className="muted small">{label}</div>
    <div className="big">{value}</div>
  </div>
);

function Repos({ rows, lang, t }: { rows: RepoRow[] } & P) {
  return (
    <section>
      <h2>{t("repos.title")}</h2>
      {rows.length === 0 ? (
        <p className="muted">{t("repos.empty")}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t("repos.repo")}</th>
              <th className="num">{t("repos.today")}</th>
              <th className="num">{t("repos.total")}</th>
              <th className="num">{t("repos.cost")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td title={t("repos.sessionsTip", { n: r.sessions })}>{r.label}</td>
                <td className="num">{fmtTokens(sumTokens(r.today), lang)}</td>
                <td className="num">{fmtTokens(sumTokens(r.total), lang)}</td>
                <td className="num" title={r.costPartial ? t("repos.partialTip") : undefined}>
                  {fmtUSD(r.costUSD, r.costEstimated, lang)}
                  {r.costPartial ? "+" : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function IdleBadge({ s, now, min, t }: { s: SessionRow; now: number; min: number; t: T }) {
  const n = idleBadgeMinutes(s, now, min);
  return n > 0 ? <span className="badge-idle">{t("sessions.idle", { n })}</span> : null;
}

function Sessions({
  rows,
  thresholds,
  now,
  idleMin,
  lang,
  t,
}: { rows: SessionRow[]; thresholds: Snapshot["thresholds"]; now: number; idleMin: number } & P) {
  return (
    <section>
      <h2>{t("sessions.title")}</h2>
      <p className="muted small">{t("sessions.hint", { compact: thresholds.compact, warn: thresholds.warn })}</p>
      {rows.length === 0 ? (
        <p className="muted">{t("sessions.empty")}</p>
      ) : (
        <ul className="list">
          {rows.map((s) => (
            <li key={s.sessionId}>
              <div className="row between">
                <span>
                  <span className={`dot ${s.alive ? "on" : "off"}`} /> {sessionLabel(s.sessionId, s.title)} · {s.repo}
                </span>
                <span className="muted small">
                  {statusText(s.status, t)} · {fmtAgo(s.lastActivity, now, lang)}
                  <IdleBadge s={s} now={now} min={idleMin} t={t} />
                </span>
              </div>
              <div className="row between small muted">
                <span>{s.model || "-"}</span>
                <span>{fmtUSD(s.costUSD, s.costEstimated, lang)}</span>
              </div>
              {!s.context && <div className="small muted">{t("sessions.noContext")}</div>}
              {s.context && (
                <div
                  title={t("sessions.contextTip", {
                    used: fmtNum(s.context.used, lang),
                    window: fmtNum(s.context.window, lang),
                  })}
                >
                  <div className="bar">
                    <div className={`fill ${s.context.level}`} style={{ width: `${Math.min(100, s.context.percent)}%` }} />
                  </div>
                  <div className="small">
                    {t("sessions.context")} {fmtNum(s.context.percent, lang)}%{" "}
                    <strong className={`advice ${s.context.level}`}>{adviceFor(s.context.level, lang)}</strong>
                  </div>
                  {s.context.windowAssumed && (
                    <div className="small muted">
                      {t("sessions.windowAssumed", { window: fmtNum(s.context.window, lang) })}
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Agents({ rows, now, lang, t }: { rows: AgentRow[]; now: number } & P) {
  if (rows.length === 0) return null;
  return (
    <section>
      <h2>{t("agents.title")}</h2>
      <ul className="list">
        {rows.map((a) => (
          <li key={`${a.sessionId}/${a.agentId}`} className="row between">
            <span>
              <span className={`dot ${a.finished ? "off" : "on"}`} /> {a.agentType || t("agents.fallback")} ·{" "}
              {shortId(a.agentId)}
            </span>
            <span className="muted small">
              {fmtTokens(sumTokens(a.tokens), lang)} · {fmtAgo(a.lastActivity, now, lang)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Hardware({ hw, cpu, lang, t }: { hw: HardwareInfo; cpu: number[] } & P) {
  const used = hw.ramTotal - hw.ramFree;
  const pct = hw.ramTotal ? (used / hw.ramTotal) * 100 : 0;
  return (
    <section>
      <h2>{t("hardware.title")}</h2>
      <div className="small">
        RAM {fmtBytes(used, lang)} / {fmtBytes(hw.ramTotal, lang)} ({fmtNum(pct, lang)}%)
      </div>
      <div className="bar">
        <div className={`fill ${pct >= 90 ? "warn" : pct >= 75 ? "compact" : "ok"}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="small">CPU {hw.cpuPercent === null ? "..." : `${fmtNum(hw.cpuPercent, lang)}%`}</div>
      <Spark values={cpu} label={t("hardware.cpuHistory")} />
      <div className="small muted">GPU {hw.gpu}</div>
    </section>
  );
}

function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const w = 200;
  const h = 32;
  const pts = values.map((v, i) => `${((i / 59) * w).toFixed(1)},${(h - (v / 100) * h).toFixed(1)}`).join(" ");
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function Capacity({ state, lang, t }: { state: CapacityState } & P) {
  if (state.kind === "hidden") return null;
  if (state.kind === "unsupported") {
    return (
      <section>
        <h2>{t("capacity.title")}</h2>
        <p className="muted">{state.reason}</p>
      </section>
    );
  }
  const v: CapacityView = state.view;
  const pa = v.parallelAgents;
  return (
    <section>
      <h2>{t("capacity.title")}</h2>
      <p className="muted small">
        {v.tool} · {t("capacity.schema")} {v.schemaVersion} · {fmtDateTime(v.generatedAt, lang)}
      </p>
      <div className="small">
        {v.machine.os} · {v.machine.cpuModel} ({v.machine.physicalCores}C/{v.machine.logicalCores}T) · RAM{" "}
        {fmtBytes(v.machine.totalBytes, lang)}
        {v.machine.gpus.length ? " · " + v.machine.gpus.map((g) => g.name).join(", ") : " · " + t("capacity.noGpu")}
      </div>
      <div className="small muted">
        {v.runtime.name} {v.runtime.version} ({v.runtime.backend})
        {v.runtime.nCtx ? ` · ${t("capacity.ctx")} ${fmtNum(v.runtime.nCtx, lang)}` : ""}
      </div>
      {v.agentWarning && <p className={`banner ${v.agentWarning.level}`}>{v.agentWarning.message}</p>}
      {pa && (
        <p className="small">
          {t("capacity.parallel")}: {t("capacity.safe")} <strong>{pa.safe}</strong>, {t("capacity.max")}{" "}
          <strong>{pa.max}</strong> ({t("capacity.availableRam")} {fmtBytes(pa.availableRamBytes, lang)}, ~
          {fmtBytes(pa.agentRssBytes, lang)} {t("capacity.perAgent")})
          {pa.basis ? <span className="muted"> — {pa.basis}</span> : null}
        </p>
      )}
      {v.results.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>{t("capacity.model")}</th>
              <th className="num">{t("capacity.genTps")}</th>
              <th className="num">{t("capacity.ttft")}</th>
              <th className="num">{t("capacity.peakRss")}</th>
            </tr>
          </thead>
          <tbody>
            {v.results.map((r, i) => (
              <tr key={i}>
                <td title={r.error}>
                  {r.model} {r.quant}
                  {r.status !== "ok" ? ` (${r.status})` : ""}
                </td>
                <td className="num">{r.genTokensPerSec !== undefined ? fmtNum(r.genTokensPerSec, lang, 1) : "-"}</td>
                <td className="num">{r.ttftMs !== undefined ? `${fmtNum(r.ttftMs, lang)} ms` : "-"}</td>
                <td className="num">{r.peakRssBytes !== undefined ? fmtBytes(r.peakRssBytes, lang) : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {v.models.length > 0 && (
        <>
          <h3>{t("capacity.recommended")}</h3>
          <ul className="list">
            {v.models.map((m, i) => (
              <li key={i} className="small">
                {m.model} {m.quant} <span className="muted">— {m.reason}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {v.notes.length > 0 && (
        <ul className="small muted">
          {v.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

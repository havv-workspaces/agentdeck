import { useEffect, useState } from "react";
import type {
  AgentRow,
  HardwareInfo,
  HostToWebview,
  RepoRow,
  ResourceSettings,
  ScanState,
  SessionRow,
  Snapshot,
  Tokens,
  WebviewToHost,
} from "../../src/shared/protocol";
import { type Lang, type StringKey, sessionLabel, t as tr } from "../../src/i18n/strings";
import { describeUpdateError } from "../../src/i18n/updateError";
import { Scan } from "./Scan";
import { Sessions } from "./Sessions";
import { GearIcon, SettingsPage } from "./Settings";
import { groupAgents } from "./agentsModel";
import { adviceFor, fmtAgo, fmtBytes, fmtDateTime, fmtNum, fmtTokens, fmtUSD } from "./format";
import { barPercent, levelClass, meterClass } from "./resourceModel";

declare function acquireVsCodeApi(): { postMessage(m: WebviewToHost): void; getState?(): unknown; setState?(s: unknown): void };
const vscode = acquireVsCodeApi();
const post = (m: WebviewToHost) => vscode.postMessage(m);

type T = (key: StringKey, vars?: Record<string, string | number>) => string;
type P = { lang: Lang; t: T };

const shortId = (id: string) => id.slice(0, 8);
const sumTokens = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite;

export function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [cpu, setCpu] = useState<number[]>([]);
  const [scan, setScan] = useState<ScanState>({ status: "idle" });
  const [page, setPage] = useState<"main" | "settings">("main");
  const [showClosed, setShowClosed] = useState<boolean>(() => (vscode.getState?.() as { showClosed?: boolean } | undefined)?.showClosed === true);
  const toggleClosed = (v: boolean) => {
    setShowClosed(v);
    vscode.setState?.({ ...((vscode.getState?.() as object | undefined) ?? {}), showClosed: v });
  };

  useEffect(() => {
    const onMsg = (e: MessageEvent<HostToWebview>) => {
      if (e.data?.type === "scanState") {
        setScan(e.data.state);
        return;
      }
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
      <Sessions
        rows={snap.sessions}
        thresholds={snap.thresholds}
        now={snap.generatedAt}
        idleMin={snap.idleMinutes}
        lang={lang}
        t={t}
        showClosed={showClosed}
        onToggleClosed={toggleClosed}
        onOpenSettings={() => setPage("settings")}
      />
      <Agents rows={snap.agents} now={snap.generatedAt} lang={lang} t={t} />
      <Hardware hw={snap.hardware} rs={snap.resourceSettings} scan={scan} cpu={cpu} lang={lang} t={t} />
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

function Agents({ rows, now, lang, t }: { rows: AgentRow[]; now: number } & P) {
  if (rows.length === 0) return null;
  const { running, finished, finishedCount } = groupAgents(rows);
  return (
    <section>
      <h2>{t("agents.title")}</h2>
      {running.length > 0 && (
        <ul className="list">
          {running.map((a) => (
            <li key={`${a.sessionId}/${a.agentId}`} className="row between">
              <span>
                <span className="dot on" /> {a.agentType || t("agents.fallback")} · {shortId(a.agentId)}
              </span>
              <span className="muted small">
                {fmtTokens(sumTokens(a.tokens), lang)} · {fmtAgo(a.lastActivity, now, lang)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {finishedCount > 0 && (
        <details className="agents-done">
          <summary>{t("agents.finished", { n: finishedCount })}</summary>
          <ul className="list">
            {finished.map((g) => (
              <li key={g.type} className="row between">
                <span>
                  <span className="dot off" /> {g.type || t("agents.fallback")} ×{g.count}
                </span>
                <span className="muted small">
                  {fmtTokens(g.tokens, lang)} · {fmtAgo(g.lastActivity, now, lang)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** A labelled bar with a threshold tick. The level is also written (icon + word), never colour alone. */
function Meter({ label, percent, detail, threshold, critical, t, extra }: { label: string; percent: number; detail: string; threshold: number; critical: number; t: T; extra?: React.ReactNode }) {
  const level = levelClass(percent, threshold, critical);
  return (
    <div className="meter">
      <div className="small meter-head">
        <span>{label}</span>
        <span className="muted">{detail}</span>
        {level !== "ok" && (
          <span className={`lvl ${level}`} role="status">
            {level === "critical" ? `⛔ ${t("resource.level.critical")}` : `⚠ ${t("resource.level.warn")}`}
          </span>
        )}
      </div>
      <div className="bar meter-bar">
        <div className={`fill ${meterClass(level)}`} style={{ width: `${barPercent(percent, 100)}%` }} />
        {threshold <= 100 && <span className="meter-tick" style={{ left: `${threshold}%` }} title={t("resource.warnsAt", { percent: threshold })} />}
      </div>
      {extra}
    </div>
  );
}

function Hardware({ hw, rs, scan, cpu, lang, t }: { hw: HardwareInfo; rs: ResourceSettings; scan: ScanState; cpu: number[] } & P) {
  const used = hw.ramTotal - hw.ramFree;
  const pct = hw.ramUsedPercent;
  const procs = hw.topProcesses ?? [];
  return (
    <section>
      <h2>{t("hardware.title")}</h2>
      <Meter
        label={t("resource.ram")}
        percent={pct}
        detail={`${fmtBytes(used, lang)} / ${fmtBytes(hw.ramTotal, lang)} (${fmtNum(pct, lang)}%)`}
        threshold={rs.ramPercent}
        critical={rs.criticalPercent}
        t={t}
      />
      <div className="small">CPU {hw.cpuPercent === null ? "..." : `${fmtNum(hw.cpuPercent, lang)}%`}</div>
      <Spark values={cpu} label={t("hardware.cpuHistory")} />
      {hw.disks.map((d) => {
        const watched = !rs.excludeDrives.includes(d.label.toUpperCase());
        return (
          <Meter
            key={d.mount}
            label={t("resource.disk", { label: d.label })}
            percent={d.usedPercent}
            detail={`${t("resource.usedOf", { used: fmtBytes(d.totalBytes - d.freeBytes, lang), total: fmtBytes(d.totalBytes, lang) })} (${fmtNum(d.usedPercent, lang)}%)`}
            threshold={watched ? rs.diskPercent : 101}
            critical={watched ? rs.criticalPercent : 101}
            t={t}
            extra={
              <button type="button" className="btn-2 sm" disabled={scan.status === "running"} onClick={() => post({ type: "scanStart", root: d.mount.endsWith(":") ? `${d.mount}\\` : d.mount })}>
                {t("scan.button")}
              </button>
            }
          />
        );
      })}
      {!hw.disksComplete && <p className="small muted">{t("resource.disksPartial")}</p>}
      <Scan state={scan} lang={lang} t={t} post={post} />
      {procs.length > 0 && (
        <div className="procs">
          <h3 className="scan-title">{t("resource.processes")}</h3>
          <ul className="proc-list">
            {procs.map((p) => (
              <li key={p.name} className="small">
                <span>
                  {p.name}
                  {p.count > 1 ? ` ×${p.count}` : ""}
                </span>
                <span className="muted">{fmtBytes(p.rssBytes, lang)}</span>
              </li>
            ))}
          </ul>
          <p className="small muted">{t("resource.processes.note")}</p>
        </div>
      )}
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


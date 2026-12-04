import type { StringKey } from "../../src/i18n/strings";
import { idleBadgeMinutes, isBusyStatus } from "../../src/shared/idle";
import type { SessionRow, Snapshot } from "../../src/shared/protocol";
import { adviceFor, fmtAgo, fmtNum, fmtUSD } from "./format";
import { assumedWindowNote, groupSessions, shortSessionId } from "./sessionsModel";

type Lang = Snapshot["lang"];
type T = (key: StringKey, vars?: Record<string, string | number>) => string;

interface Props {
  rows: SessionRow[];
  thresholds: Snapshot["thresholds"];
  now: number;
  idleMin: number;
  lang: Lang;
  t: T;
  showClosed: boolean;
  onToggleClosed: (v: boolean) => void;
  onOpenSettings: () => void;
}

const Svg = ({ d }: { d: string }) => (
  <svg className="ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const ICON_OK = "M3 8.5l3 3 7-7";
const ICON_WARN = "M8 2.2 14.5 13.5h-13ZM8 6.5v3.2M8 11.6v.2";
const ICON_STOP = "M5 2.5h6L13.5 5v6L11 13.5H5L2.5 11V5ZM8 5.5v3M8 10.6v.1";
const ICON_INFO = "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM8 7.2V11M8 5v.1";

function stateText(s: SessionRow, t: T): string {
  if (!s.alive) return t("sessions.state.closed");
  return isBusyStatus(s.status) ? t("sessions.state.busy") : t("sessions.state.idle");
}

function Pill({ level, t, lang, s }: { level: "ok" | "compact" | "warn"; t: T; lang: Lang; s: SessionRow }) {
  const text = level === "ok" ? t("pill.ok") : level === "compact" ? t("pill.compact") : t("pill.warn");
  const icon = level === "ok" ? ICON_OK : level === "compact" ? ICON_WARN : ICON_STOP;
  const tip = `${adviceFor(level, lang)} (${fmtNum(s.context!.used, lang)} / ${fmtNum(s.context!.window, lang)})`;
  return (
    <span className={`pill ${level}`} title={tip}>
      <Svg d={icon} />
      {text}
    </span>
  );
}

function ContextBar({ s, thresholds, lang }: { s: SessionRow; thresholds: Snapshot["thresholds"]; lang: Lang }) {
  const c = s.context!;
  return (
    <div className="ctx">
      <div className="ctxbar" role="progressbar" aria-valuenow={Math.round(c.percent)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`ctxfill ${c.level}`} style={{ width: `${Math.min(100, c.percent)}%` }} />
        <i className="tick" style={{ left: `${thresholds.compact}%` }} />
        <i className="tick" style={{ left: `${thresholds.warn}%` }} />
      </div>
      <span className="pct">{fmtNum(c.percent, lang)}%</span>
    </div>
  );
}

function Card({ s, thresholds, now, idleMin, lang, t }: { s: SessionRow; thresholds: Snapshot["thresholds"]; now: number; idleMin: number; lang: Lang; t: T }) {
  const id = shortSessionId(s.sessionId);
  const title = s.title || id;
  const busy = s.alive && isBusyStatus(s.status);
  const idle = idleBadgeMinutes(s, now, idleMin);
  const dot = !s.alive ? "off" : busy ? "busy" : "idle";
  return (
    <li className={`scard${s.alive ? "" : " closed"}`}>
      <div className="sc-head">
        <span className={`sdot ${dot}`} aria-hidden="true" />
        <span className="sc-title" title={`${title} (${id})`}>
          {title}
        </span>
        {s.costUSD > 0 && <span className="sc-cost">{fmtUSD(s.costUSD, s.costEstimated, lang)}</span>}
      </div>
      <div className="chips">
        <span className="chip" title={s.repo}>
          {s.repo}
        </span>
        {s.model && (
          <span className="chip" title={s.model}>
            {s.model}
          </span>
        )}
        {s.title && <code className="chip mono dim">{id}</code>}
      </div>
      <div className="sc-state">
        <b>{stateText(s, t)}</b>
        <span className="muted">{fmtAgo(s.lastActivity, now, lang)}</span>
        {idle > 0 && <span className="badge-idle">{t("sessions.idle", { n: idle })}</span>}
      </div>
      {s.context ? (
        <>
          <ContextBar s={s} thresholds={thresholds} lang={lang} />
          {s.alive && <Pill level={s.context.level} t={t} lang={lang} s={s} />}
        </>
      ) : (
        <div className="small muted">{t("sessions.noContext")}</div>
      )}
    </li>
  );
}

export function Sessions({ rows, thresholds, now, idleMin, lang, t, showClosed, onToggleClosed, onOpenSettings }: Props) {
  const { open, closed } = groupSessions(rows, showClosed);
  const assumed = assumedWindowNote(open);
  const card = (s: SessionRow) => <Card key={s.sessionId} s={s} thresholds={thresholds} now={now} idleMin={idleMin} lang={lang} t={t} />;
  return (
    <section>
      <div className="row between wrap">
        <h2>{t("sessions.open", { n: open.length })}</h2>
        <label className="switch">
          <input type="checkbox" role="switch" checked={showClosed} onChange={(e) => onToggleClosed(e.target.checked)} />
          <span>{t("sessions.showClosed")}</span>
        </label>
      </div>
      <p className="muted small hintline">
        {t("sessions.hint2", { compact: thresholds.compact, warn: thresholds.warn })}{" "}
        <button type="button" className="link" onClick={onOpenSettings}>
          {t("settings.open")}
        </button>
      </p>
      {assumed !== null && (
        <p className="muted small hintline" title={t("sessions.windowAssumed", { window: fmtNum(assumed, lang) })}>
          <Svg d={ICON_INFO} /> {t("sessions.assumedShort", { window: fmtNum(assumed, lang) })}
        </p>
      )}
      {open.length === 0 ? (
        <div className="empty">
          <div>{t("sessions.emptyOpen")}</div>
          <div className="muted small">{t("sessions.emptyHint")}</div>
        </div>
      ) : (
        <ul className="slist">{open.map(card)}</ul>
      )}
      {showClosed && closed.length > 0 && (
        <details className="closed-group">
          <summary>{t("sessions.closedGroup", { n: closed.length })}</summary>
          <ul className="slist">{closed.map(card)}</ul>
        </details>
      )}
    </section>
  );
}

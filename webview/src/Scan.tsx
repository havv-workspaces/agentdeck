import { useEffect, useState } from "react";
import { type Lang, type StringKey } from "../../src/i18n/strings";
import type { ScanState, WebviewToHost } from "../../src/shared/protocol";
import { fmtBytes, fmtNum } from "./format";
import { barPercent, breadcrumbs } from "./resourceModel";

type T = (key: StringKey, vars?: Record<string, string | number>) => string;
const MAX_ROWS = 15;

/** Result of a drive scan: breadcrumbs to go back up, the largest folders (click = scan that folder), reveal buttons. */
export function Scan({ state, lang, t, post }: { state: ScanState; lang: Lang; t: T; post: (m: WebviewToHost) => void }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => setClosed(false), [state]);
  if (state.status === "idle" || closed) return null;

  if (state.status === "running") {
    return (
      <div className="scan">
        <p className="small" role="status">
          {t("scan.running", { root: state.root })}
        </p>
        <button type="button" className="btn-2 sm" onClick={() => post({ type: "scanCancel" })}>
          {t("scan.cancel")}
        </button>
      </div>
    );
  }
  if (state.status === "unavailable") {
    return <p className="small muted">{t(`scan.unavailable.${state.reason}` as StringKey)}</p>;
  }
  if (state.status === "error") {
    return (
      <div className="scan">
        <p className="small" role="alert">
          {t("scan.error", { message: state.message })}
        </p>
        <button type="button" className="btn-2 sm" onClick={() => setClosed(true)}>
          {t("scan.close")}
        </button>
      </div>
    );
  }

  const r = state.result;
  const crumbs = breadcrumbs(r.root);
  const rel = (p: string) => (p.toLowerCase().startsWith(r.root.toLowerCase()) ? p.slice(r.root.length).replace(/^[\\/]+/, "") || p : p);
  const s = r.skipped;
  return (
    <div className="scan">
      <nav className="crumbs small" aria-label={t("scan.title")}>
        {crumbs.map((c, i) => (
          <span key={c.path}>
            {i > 0 && " › "}
            {i < crumbs.length - 1 ? (
              <button type="button" className="link" onClick={() => post({ type: "scanStart", root: c.path })}>
                {c.label}
              </button>
            ) : (
              <strong>{c.label}</strong>
            )}
          </span>
        ))}
      </nav>
      <div className="small">
        {t("scan.total")}: {fmtBytes(r.totalBytes, lang)} · {t("scan.files", { n: fmtNum(r.files, lang) })}
        {state.usedBytes !== null && (
          <>
            {" "}
            · {t("scan.usedOnDrive")}: {fmtBytes(state.usedBytes, lang)}
          </>
        )}
      </div>
      <h3 className="scan-title">{t("scan.title")}</h3>
      <ul className="scan-list">
        {r.largest.slice(0, MAX_ROWS).map((c) => (
          <li key={c.path}>
            <button type="button" className="link scan-name" title={c.path} onClick={() => post({ type: "scanStart", root: c.path })}>
              {rel(c.path)}
            </button>
            <span className="bar scan-bar" aria-hidden="true">
              <span className="fill ok" style={{ width: `${barPercent(c.bytes, r.totalBytes)}%` }} />
            </span>
            <span className="small scan-size">{fmtBytes(c.bytes, lang)}</span>
            <button type="button" className="btn-2 sm" onClick={() => post({ type: "revealPath", path: c.path })}>
              {t("scan.reveal")}
            </button>
          </li>
        ))}
      </ul>
      <p className="small muted">{t("scan.note.hardlinks")}</p>
      {r.truncated && <p className="small muted">{t("scan.note.truncated")}</p>}
      {r.trimmed && <p className="small muted">{t("scan.note.trimmed")}</p>}
      {s.denied + s.reparse + s.cloud > 0 && <p className="small muted">{t("scan.note.skipped", { denied: s.denied, reparse: s.reparse, cloud: s.cloud })}</p>}
      <button type="button" className="btn-2 sm" onClick={() => setClosed(true)}>
        {t("scan.close")}
      </button>
    </div>
  );
}

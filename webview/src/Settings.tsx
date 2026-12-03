import { useEffect, useState } from "react";
import type { StringKey } from "../../src/i18n/strings";
import { GLOBAL_DEFAULT_DIR, isGlobalDir } from "../../src/shared/handoffDir";
import type { HandoffScope, HandoffState, HostToWebview, Snapshot, WebviewToHost } from "../../src/shared/protocol";
import { type HandoffForm, type WindowRow, formFromValues, payloadFromForm, recordToRows, rowsToRecord } from "./settingsModel";

type T = (key: StringKey, vars?: Record<string, string | number>) => string;
interface Props {
  snap: Snapshot;
  t: T;
  post: (m: WebviewToHost) => void;
  onBack: () => void;
}

const Seg = <V extends string>({ value, options, onPick }: { value: V; options: { v: V; label: string }[]; onPick: (v: V) => void }) => (
  <span className="lang" role="group">
    {options.map((o) => (
      <button key={o.v} className={o.v === value ? "active" : ""} aria-pressed={o.v === value} onClick={() => onPick(o.v)}>
        {o.label}
      </button>
    ))}
  </span>
);

function WindowTable({ rows, onChange, t }: { rows: WindowRow[]; onChange: (r: WindowRow[]) => void; t: T }) {
  return (
    <div>
      {rows.map((r, i) => (
        <div className="row" key={i}>
          <input
            type="text"
            placeholder={t("settings.windows.model")}
            value={r.key}
            onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
          />
          <input
            type="number"
            min={1000}
            value={r.value}
            onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
          />
          <button onClick={() => onChange(rows.filter((_, j) => j !== i))}>{t("settings.windows.remove")}</button>
        </div>
      ))}
      <button onClick={() => onChange([...rows, { key: "", value: "1000000" }])}>{t("settings.windows.add")}</button>
    </div>
  );
}

export function SettingsPage({ snap, t, post, onBack }: Props) {
  return (
    <main>
      <header className="row between">
        <h1>{t("settings.title")}</h1>
        <button onClick={onBack}>{t("settings.back")}</button>
      </header>
      <General snap={snap} t={t} post={post} />
      <ContextSettings snap={snap} t={t} post={post} />
      <Handoff t={t} post={post} />
    </main>
  );
}

function General({ snap, t, post }: Omit<Props, "onBack">) {
  const set = (key: "language" | "update.mode", value: string) => post({ type: "setSetting", key, value });
  return (
    <section>
      <h2>{t("settings.general")}</h2>
      <div className="row between">
        <span>{t("settings.language")}</span>
        <Seg
          value={snap.langSetting}
          options={[
            { v: "auto", label: t("settings.lang.auto") },
            { v: "vi", label: "VI" },
            { v: "en", label: "EN" },
          ]}
          onPick={(v) => set("language", v)}
        />
      </div>
      <div className="row between">
        <span>{t("settings.update")}</span>
        <Seg
          value={snap.update.mode}
          options={[
            { v: "off", label: t("settings.update.off") },
            { v: "notify", label: t("settings.update.notify") },
            { v: "auto", label: t("settings.update.auto") },
          ]}
          onPick={(v) => set("update.mode", v)}
        />
      </div>
      <div className="row">
        <button onClick={() => post({ type: "setToken" })}>{t("settings.setToken")}</button>
        <button onClick={() => post({ type: "checkUpdate" })}>{t("settings.checkNow")}</button>
      </div>
    </section>
  );
}

function ContextSettings({ snap, t, post }: Omit<Props, "onBack">) {
  const sig = JSON.stringify(snap.windows) + JSON.stringify(snap.thresholds);
  const [def, setDef] = useState(String(snap.windows.default ?? 1000000));
  const [rows, setRows] = useState<WindowRow[]>(recordToRows(snap.windows, true));
  const [compact, setCompact] = useState(String(snap.thresholds.compact));
  const [warn, setWarn] = useState(String(snap.thresholds.warn));
  useEffect(() => {
    setDef(String(snap.windows.default ?? 1000000));
    setRows(recordToRows(snap.windows, true));
    setCompact(String(snap.thresholds.compact));
    setWarn(String(snap.thresholds.warn));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const rec = rowsToRecord([{ key: "default", value: def }, ...rows]);
  const c = Number(compact);
  const w = Number(warn);
  const thrOk = c > 0 && w <= 100 && c < w;
  return (
    <section>
      <h2>{t("settings.context")}</h2>
      <h3>{t("settings.windows")}</h3>
      <div className="row">
        <span>{t("settings.windows.default")}</span>
        <input type="number" min={1000} value={def} onChange={(e) => setDef(e.target.value)} />
      </div>
      <WindowTable rows={rows} onChange={setRows} t={t} />
      <button disabled={!rec} onClick={() => rec && post({ type: "setSetting", key: "contextWindows", value: rec })}>
        {t("settings.apply")}
      </button>
      <h3>{t("settings.thresholds")}</h3>
      <div className="row">
        <span>{t("settings.compact")}</span>
        <input type="number" min={1} max={100} value={compact} onChange={(e) => setCompact(e.target.value)} />
        <span>{t("settings.warn")}</span>
        <input type="number" min={1} max={100} value={warn} onChange={(e) => setWarn(e.target.value)} />
      </div>
      <button disabled={!thrOk} onClick={() => post({ type: "setSetting", key: "contextThresholds", value: { compact: c, warn: w } })}>
        {t("settings.apply")}
      </button>
    </section>
  );
}

function Handoff({ t, post }: Pick<Props, "t" | "post">) {
  const [scope, setScope] = useState<HandoffScope>({ kind: "user" });
  const [state, setState] = useState<HandoffState | null>(null);
  const [form, setForm] = useState<HandoffForm | null>(null);
  const [result, setResult] = useState<{ ok: boolean; errors: { field: string; code: string }[]; file: string } | null>(null);
  const [dirFail, setDirFail] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onMsg = (e: MessageEvent<HostToWebview>) => {
      const m = e.data;
      if (m?.type === "handoffState") {
        setState(m.state);
        setForm(formFromValues(m.state.values));
      } else if (m?.type === "handoffSaved") setResult({ ok: m.ok, errors: m.errors, file: m.file });
      else if (m?.type === "handoffDirPicked") {
        setDirFail(m.dir === null);
        if (m.dir !== null) setForm((f) => (f ? { ...f, handoffDir: m.dir as string } : f));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  useEffect(() => {
    setResult(null);
    post({ type: "hoLoad", scope });
  }, [scope, post]);

  const up = (patch: Partial<HandoffForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const kinds: { v: HandoffScope["kind"]; label: string }[] = [
    { v: "user", label: t("settings.scope.user") },
    { v: "workspace", label: t("settings.scope.workspace") },
    { v: "submodule", label: t("settings.scope.submodule") },
  ];
  const repos = state?.scopes.repos ?? [];
  const pickKind = (k: HandoffScope["kind"]) => {
    if (k === "submodule") setScope(repos[0] ? { kind: "submodule", path: repos[0] } : scope);
    else setScope({ kind: k });
  };
  const noScope = !!state && !state.file;
  const cwOk = form ? (form.cwKind === "number" ? true : !!rowsToRecord(form.cwRows)) : true;

  return (
    <section>
      <h2>{t("settings.handoff")}</h2>
      <p className="muted small">{t("settings.handoff.note")}</p>
      <PluginBox state={state} t={t} post={post} copied={copied} onCopy={() => { post({ type: "copyInstall" }); setCopied(true); }} />
      <div className="row between">
        <span>{t("settings.scope")}</span>
        <Seg value={scope.kind} options={kinds} onPick={pickKind} />
      </div>
      {scope.kind === "submodule" && (
        <select value={scope.path} onChange={(e) => setScope({ kind: "submodule", path: e.target.value })}>
          {repos.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      )}
      {state && (
        <p className="small muted">
          {t("settings.file")}: {state.file || t("settings.file.noScope")}
          {state.file && !state.exists ? ` (${t("settings.file.new")})` : ""}
        </p>
      )}
      {state?.broken && <p className="banner over">{t("settings.file.broken")}</p>}
      {state && state.invalid.length > 0 && <p className="banner warn">{t("settings.file.invalid", { keys: state.invalid.join(", ") })}</p>}
      {form && !noScope && (
        <div className="form">
          <label>
            {t("ho.mode")}
            <Seg value={form.mode} options={(["off", "remind", "auto"] as const).map((v) => ({ v, label: t(`ho.mode.${v}`) }))} onPick={(mode) => up({ mode })} />
          </label>
          <label>
            {t("ho.remindAt")}
            <input type="number" min={1} max={100} value={form.remindAt} onChange={(e) => up({ remindAt: e.target.value })} />
          </label>
          <label>
            {t("ho.autoAt")}
            <input type="number" min={1} max={100} value={form.autoAt} onChange={(e) => up({ autoAt: e.target.value })} />
          </label>
          <label>
            {t("ho.maxChain")}
            <input type="number" min={1} max={20} value={form.maxChain} onChange={(e) => up({ maxChain: e.target.value })} />
          </label>
          <label>
            <input type="checkbox" checked={form.continue} onChange={(e) => up({ continue: e.target.checked })} /> {t("ho.continue")}
          </label>
          {form.continue && <p className="banner warn">{t("ho.continue.warn")}</p>}
          <label>
            <input type="checkbox" checked={form.perSubmodule} onChange={(e) => up({ perSubmodule: e.target.checked })} /> {t("ho.perSubmodule")}
          </label>
          <label>
            {t("ho.gitnexusIndex")}
            <Seg value={form.gitnexusIndex} options={(["off", "auto"] as const).map((v) => ({ v, label: t(`ho.gitnexusIndex.${v}`) }))} onPick={(gitnexusIndex) => up({ gitnexusIndex })} />
          </label>
          <label>
            {t("ho.language")}
            <Seg
              value={form.language}
              options={[
                { v: "auto", label: t("settings.lang.auto") },
                { v: "vi", label: "VI" },
                { v: "en", label: "EN" },
              ]}
              onPick={(language) => up({ language })}
            />
          </label>
          <div>
            {t("ho.contextWindow")}
            <Seg
              value={form.cwKind}
              options={[
                { v: "number", label: t("ho.cw.number") },
                { v: "table", label: t("ho.cw.table") },
              ]}
              onPick={(cwKind) => up({ cwKind })}
            />
            {form.cwKind === "number" ? (
              <input type="number" min={1000} value={form.cwNumber} onChange={(e) => up({ cwNumber: e.target.value })} />
            ) : (
              <WindowTable rows={form.cwRows} onChange={(cwRows) => up({ cwRows })} t={t} />
            )}
          </div>
          <div>
            {t("ho.handoffDir")}
            <div className="row">
              <button onClick={() => up({ handoffDir: GLOBAL_DEFAULT_DIR })}>{t("ho.dir.global")}</button>
              <button onClick={() => up({ handoffDir: ".claude/handoff" })}>{t("ho.dir.project")}</button>
              <button onClick={() => up({ handoffDir: "docs/handoff", perSubmodule: true })}>{t("ho.dir.submodule")}</button>
              <button onClick={() => post({ type: "hoPickDir", scope })}>{t("ho.dir.pick")}</button>
            </div>
            <input type="text" value={form.handoffDir} onChange={(e) => up({ handoffDir: e.target.value })} />
            {dirFail && <p className="banner warn">{t("ho.dir.pickFail")}</p>}
            {isGlobalDir(form.handoffDir.trim().replace(/\\/g, "/")) && <p className="small muted">{t("ho.dir.globalNote")}</p>}
          </div>
          <button
            disabled={!cwOk || state?.broken}
            onClick={() => {
              setResult(null);
              post({ type: "hoSave", scope, config: payloadFromForm(form) });
            }}
          >
            {t("ho.save")}
          </button>
          {result && (
            <div className={`banner ${result.ok ? "ok" : "over"}`}>
              {result.ok ? t("ho.saved", { file: result.file }) : t("ho.notSaved")}
              {result.errors.map((e, i) => (
                <div key={i} className="small">
                  {e.field}: {t(`err.${e.code}` as StringKey)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function PluginBox({ state, t, copied, onCopy }: { state: HandoffState | null; t: T; post: Props["post"]; copied: boolean; onCopy: () => void }) {
  if (!state) return null;
  if (state.plugin.installed)
    return <p className="small">{t("plugin.installed", { version: state.plugin.version || "?" })}</p>;
  return (
    <div className="banner warn">
      <div>{t("plugin.missing")}</div>
      <pre className="small">
        {"claude plugin marketplace add https://github.com/havv-workspaces/session-handoff.git#dev\nclaude plugin install session-handoff@session-handoff-marketplace"}
      </pre>
      <button onClick={onCopy}>{copied ? t("plugin.copied") : t("plugin.copy")}</button>
    </div>
  );
}

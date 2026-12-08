import { type ReactNode, useEffect, useId, useState } from "react";
import type { StringKey } from "../../src/i18n/strings";
import { GLOBAL_DEFAULT_DIR, isGlobalDir } from "../../src/shared/handoffDir";
import { RESOURCE_DEFAULTS } from "../../src/shared/resourceDefaults";
import { USER_ONLY_KEYS } from "../../src/shared/userOnly";
import type { HandoffScope, HandoffState, HostToWebview, SettingKey, Snapshot, WebviewToHost } from "../../src/shared/protocol";
import { type HandoffForm, type WindowRow, formFromValues, payloadForScope, recordToRows, rowsToRecord } from "./settingsModel";

type T = (key: StringKey, vars?: Record<string, string | number>) => string;
type Post = (m: WebviewToHost) => void;
interface Props {
  snap: Snapshot;
  t: T;
  post: Post;
  onBack: () => void;
}

// ---------- small building blocks ----------

const Icon = ({ d }: { d: string }) => (
  <svg className="ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
export const ICON_BACK = "M10 3 5 8l5 5";
export const ICON_GEAR =
  "M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM6.7 1.5h2.6l.4 1.6 1.1.6 1.6-.5 1.3 2.2-1.2 1.2v1.2l1.2 1.2-1.3 2.2-1.6-.5-1.1.6-.4 1.6H6.7l-.4-1.6-1.1-.6-1.6.5-1.3-2.2 1.2-1.2V7.6L2.3 6.4l1.3-2.2 1.6.5 1.1-.6.4-1.6Z";
const ICON_X = "M4 4l8 8M12 4l-8 8";
export const GearIcon = () => <Icon d={ICON_GEAR} />;

/** Segmented control (radio group): 2-4 short choices, arrow keys move the selection. */
function Seg<V extends string>({ value, options, onPick, label }: { value: V; options: { v: V; label: string }[]; onPick: (v: V) => void; label: string }) {
  const move = (dir: number) => {
    const i = options.findIndex((o) => o.v === value);
    const n = options[(i + dir + options.length) % options.length];
    if (n) onPick(n.v);
  };
  return (
    <div
      className="seg"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") (e.preventDefault(), move(1));
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") (e.preventDefault(), move(-1));
      }}
    >
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={o.v === value}
          tabIndex={o.v === value ? 0 : -1}
          className={o.v === value ? "on" : ""}
          onClick={() => onPick(o.v)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A settings row: label + short description on the left, control on the right; wraps below when narrow. */
function Field({ label, desc, error, wide, children, htmlFor }: { label: string; desc?: string; error?: string; wide?: boolean; children: ReactNode; htmlFor?: string }) {
  return (
    <div className={`field${wide ? " wide" : ""}`}>
      <div className="field-text">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="field-label">
            {label}
          </label>
        ) : (
          <span className="field-label">{label}</span>
        )}
        {desc && <div className="desc">{desc}</div>}
      </div>
      <div className="field-ctl">{children}</div>
      {error && (
        <div className="err" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

const NumInput = ({ id, value, onChange, unit, min, max, ariaLabel, onBlur, onEnter }: { id?: string; value: string; onChange: (v: string) => void; unit: string; min?: number; max?: number; ariaLabel?: string; onBlur?: () => void; onEnter?: () => void }) => (
  <span className="num-in">
    <input id={id} type="number" inputMode="numeric" min={min} max={max} value={value} aria-label={ariaLabel} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} onKeyDown={(e) => e.key === "Enter" && onEnter?.()} />
    <span className="unit">{unit}</span>
  </span>
);

function Card({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="card" open={open}>
      <summary>
        <span className="chev" aria-hidden="true" />
        <h2>{title}</h2>
      </summary>
      <div className="card-body">{children}</div>
    </details>
  );
}

function WindowTable({ rows, onChange, t }: { rows: WindowRow[]; onChange: (r: WindowRow[]) => void; t: T }) {
  return (
    <div className="wtable">
      {rows.map((r, i) => (
        <div className="wrow" key={i}>
          <input
            type="text"
            aria-label={t("settings.windows.model")}
            placeholder={t("settings.windows.model")}
            value={r.key}
            onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
          />
          <NumInput
            ariaLabel={t("settings.windows")}
            value={r.value}
            min={1000}
            unit={t("unit.tokens")}
            onChange={(v) => onChange(rows.map((x, j) => (j === i ? { ...x, value: v } : x)))}
          />
          <button type="button" className="icon-btn" title={t("settings.windows.remove")} aria-label={t("settings.windows.remove")} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Icon d={ICON_X} />
          </button>
        </div>
      ))}
      <button type="button" className="btn-2 sm" onClick={() => onChange([...rows, { key: "", value: "1000000" }])}>
        + {t("settings.windows.add")}
      </button>
    </div>
  );
}

/** "C:\very\long\path\x" -> "C:\very\l...ng\path\x" (keeps both ends); the full path stays in the tooltip. */
export function midTruncate(s: string, max = 52): string {
  if (s.length <= max) return s;
  const head = Math.ceil((max - 1) * 0.4);
  return `${s.slice(0, head)}\u2026${s.slice(s.length - (max - 1 - head))}`;
}

// ---------- page ----------

export function SettingsPage({ snap, t, post, onBack }: Props) {
  const h = useHandoff(post);
  return (
    <main className="sp">
      <header className="page-head">
        <button type="button" className="btn-ghost" onClick={onBack} aria-label={t("settings.back")}>
          <Icon d={ICON_BACK} /> {t("settings.back")}
        </button>
        <h1>{t("settings.title")}</h1>
      </header>
      <General snap={snap} t={t} post={post} />
      <ContextCard snap={snap} t={t} post={post} />
      <IdleCard snap={snap} t={t} post={post} />
      <ResourceCard snap={snap} t={t} post={post} />
      <HandoffCard h={h} t={t} post={post} />
      <PluginCard h={h} t={t} post={post} />
      <SaveBar h={h} t={t} post={post} />
    </main>
  );
}

function General({ snap, t, post }: Omit<Props, "onBack">) {
  const set = (key: "language" | "update.mode", value: string) => post({ type: "setSetting", key, value });
  return (
    <Card title={t("settings.general")}>
      <p className="desc note">{t("settings.instant")}</p>
      <Field label={t("settings.language")} desc={t("settings.language.desc")}>
        <Seg
          label={t("settings.language")}
          value={snap.langSetting}
          options={[
            { v: "auto", label: t("settings.lang.auto") },
            { v: "vi", label: "VI" },
            { v: "en", label: "EN" },
          ]}
          onPick={(v) => set("language", v)}
        />
      </Field>
      <Field label={t("settings.update")} desc={t("settings.update.desc")}>
        <Seg
          label={t("settings.update")}
          value={snap.update.mode}
          options={[
            { v: "off", label: t("settings.update.off") },
            { v: "notify", label: t("settings.update.notify") },
            { v: "auto", label: t("settings.update.auto") },
          ]}
          onPick={(v) => set("update.mode", v)}
        />
      </Field>
      <div className="btn-row">
        <button type="button" className="btn-2 sm" onClick={() => post({ type: "setToken" })}>
          {t("settings.setToken")}
        </button>
        <button type="button" className="btn-2 sm" onClick={() => post({ type: "checkUpdate" })}>
          {t("settings.checkNow")}
        </button>
      </div>
    </Card>
  );
}

function ContextCard({ snap, t, post }: Omit<Props, "onBack">) {
  const baseSig = JSON.stringify([snap.windows, snap.thresholds]);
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
  }, [baseSig]);
  const rec = rowsToRecord([{ key: "default", value: def }, ...rows]);
  const c = Number(compact);
  const w = Number(warn);
  const thrOk = c > 0 && w <= 100 && c < w;
  const cur = JSON.stringify([rec ?? "x", c, w]);
  const dirty = cur !== JSON.stringify([rowsToRecord(recordToRows(snap.windows)) ?? "x", Number(snap.thresholds.compact), Number(snap.thresholds.warn)]);
  const save = () => {
    if (rec) post({ type: "setSetting", key: "contextWindows", value: rec });
    if (thrOk) post({ type: "setSetting", key: "contextThresholds", value: { compact: c, warn: w } });
  };
  const canSave = !!rec && thrOk && dirty;
  return (
    <Card title={t("settings.context")}>
      <Field label={t("settings.windows")} desc={t("settings.windows.desc")} wide error={rec ? undefined : t("err.contextWindow")}>
        <div className="wtable">
          <div className="wrow">
            <span className="wdef">{t("settings.windows.default")}</span>
            <NumInput ariaLabel={t("settings.windows.default")} value={def} min={1000} unit={t("unit.tokens")} onChange={setDef} />
          </div>
        </div>
        <WindowTable rows={rows} onChange={setRows} t={t} />
      </Field>
      <Field label={t("settings.thresholds")} desc={t("settings.thresholds.desc")} wide error={thrOk ? undefined : t("settings.thresholds.err")}>
        <div className="pair">
          <label className="mini">
            <span>{t("settings.compact")}</span>
            <NumInput value={compact} min={1} max={100} unit="%" onChange={setCompact} />
          </label>
          <label className="mini">
            <span>{t("settings.warn")}</span>
            <NumInput value={warn} min={1} max={100} unit="%" onChange={setWarn} />
          </label>
        </div>
      </Field>
      <div className="btn-row">
        <button type="button" className="btn-1 sm" disabled={!canSave} onClick={save}>
          {t("ui.save")}
        </button>
        <span className="status" role="status">
          {dirty ? t("ui.dirty") : ""}
        </span>
      </div>
    </Card>
  );
}

function IdleCard({ snap, t, post }: Omit<Props, "onBack">) {
  const s = snap.idleSettings;
  const set = (key: SettingKey, value: unknown) => post({ type: "setSetting", key, value });
  const num = (key: SettingKey, label: StringKey, desc: StringKey, value: number, min: number, max: number, unit: string) => (
    <IdleNum key={key} label={t(label)} desc={t(desc)} value={value} min={min} max={max} unit={unit} onCommit={(v) => set(key, v)} />
  );
  return (
    <Card title={t("settings.idle")}>
      <p className="desc note">{t("settings.idle.note")}</p>
      <label className="check">
        <input type="checkbox" checked={s.enabled} onChange={(e) => set("idleWarning.enabled", e.target.checked)} />
        <span>
          <span className="field-label">{t("settings.idle.enabled")}</span>
        </span>
      </label>
      <div className={s.enabled ? "" : "dim"}>
        {num("idleWarning.idleMinutes", "settings.idle.idleMinutes", "settings.idle.idleMinutes.desc", s.idleMinutes, 1, 1440, t("unit.min"))}
        {num("idleWarning.threshold", "settings.idle.threshold", "settings.idle.threshold.desc", s.threshold, 0, 100, "%")}
        {num("idleWarning.recentMinutes", "settings.idle.recentMinutes", "settings.idle.recentMinutes.desc", s.recentMinutes, 1, 10080, t("unit.min"))}
        {num("idleWarning.cooldownMinutes", "settings.idle.cooldownMinutes", "settings.idle.cooldownMinutes.desc", s.cooldownMinutes, 1, 10080, t("unit.min"))}
      </div>
    </Card>
  );
}

/** Thresholds of the RAM and drive warnings (agentdeck.resourceWarning.*, machine scope, written at user level). */
function ResourceCard({ snap, t, post }: Omit<Props, "onBack">) {
  const s = snap.resourceSettings;
  const set = (key: SettingKey, value: unknown) => post({ type: "setSetting", key, value });
  const num = (key: SettingKey, label: StringKey, desc: StringKey, value: number, min: number, max: number, unit: string) => (
    <IdleNum key={key} label={t(label)} desc={t(desc)} value={value} min={min} max={max} unit={unit} onCommit={(v) => set(key, v)} />
  );
  const drives = [...new Set([...snap.hardware.disks.map((d) => d.label.toUpperCase()), ...s.excludeDrives])].sort();
  const toggle = (d: string, on: boolean) => set("resourceWarning.excludeDrives", on ? [...new Set([...s.excludeDrives, d])] : s.excludeDrives.filter((x) => x !== d));
  const reset = () => {
    const D = RESOURCE_DEFAULTS;
    set("resourceWarning.enabled", D.enabled);
    set("resourceWarning.ramPercent", D.ramPercent);
    set("resourceWarning.diskPercent", D.diskPercent);
    set("resourceWarning.criticalPercent", D.criticalPercent);
    set("resourceWarning.cooldownMinutes", D.cooldownMinutes);
    set("resourceWarning.excludeDrives", D.excludeDrives);
  };
  return (
    <Card title={t("settings.resource")}>
      <p className="desc note">{t("settings.resource.note")}</p>
      <label className="check">
        <input type="checkbox" checked={s.enabled} onChange={(e) => set("resourceWarning.enabled", e.target.checked)} />
        <span>
          <span className="field-label">{t("settings.resource.enabled")}</span>
        </span>
      </label>
      <div className={s.enabled ? "" : "dim"}>
        {num("resourceWarning.ramPercent", "settings.resource.ramPercent", "settings.resource.ramPercent.desc", s.ramPercent, 1, 100, "%")}
        {num("resourceWarning.diskPercent", "settings.resource.diskPercent", "settings.resource.diskPercent.desc", s.diskPercent, 1, 100, "%")}
        {num("resourceWarning.criticalPercent", "settings.resource.criticalPercent", "settings.resource.criticalPercent.desc", s.criticalPercent, 1, 100, "%")}
        {num("resourceWarning.cooldownMinutes", "settings.resource.cooldownMinutes", "settings.resource.cooldownMinutes.desc", s.cooldownMinutes, 1, 10080, t("unit.min"))}
        <Field label={t("settings.resource.excludeDrives")}>
          {drives.length === 0 ? (
            <span className="muted small">-</span>
          ) : (
            drives.map((d) => (
              <label key={d} className="check">
                <input type="checkbox" checked={s.excludeDrives.includes(d)} onChange={(e) => toggle(d, e.target.checked)} />
                <span>{d}</span>
              </label>
            ))
          )}
        </Field>
      </div>
      <div className="btn-row">
        <button type="button" className="btn-2 sm" onClick={reset}>
          {t("settings.resource.reset")}
        </button>
      </div>
    </Card>
  );
}

/** Number field that writes on blur/Enter (not on every keystroke); invalid input reverts. */
function IdleNum({ label, desc, value, min, max, unit, onCommit }: { label: string; desc: string; value: number; min: number; max: number; unit: string; onCommit: (v: number) => void }) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (Number.isInteger(n) && n >= min && n <= max) {
      if (n !== value) onCommit(n);
    } else setText(String(value));
  };
  return (
    <Field label={label} desc={desc} htmlFor={id}>
      <NumInput
        id={id}
        value={text}
        min={min}
        max={max}
        unit={unit}
        onChange={setText}
        onBlur={commit}
        onEnter={commit}
      />
    </Field>
  );
}

// ---------- session-handoff (file owned by the plugin) ----------

interface HandoffCtl {
  scope: HandoffScope;
  setScope: (s: HandoffScope) => void;
  state: HandoffState | null;
  form: HandoffForm | null;
  up: (p: Partial<HandoffForm>) => void;
  dirty: boolean;
  result: { ok: boolean; errors: { field: string; code: string }[]; file: string } | null;
  clearResult: () => void;
  dirFail: boolean;
  customOpen: boolean;
  setCustomOpen: (b: boolean) => void;
  copied: boolean;
  setCopied: (b: boolean) => void;
}

function useHandoff(post: Post): HandoffCtl {
  const [scope, setScope] = useState<HandoffScope>({ kind: "user" });
  const [state, setState] = useState<HandoffState | null>(null);
  const [form, setForm] = useState<HandoffForm | null>(null);
  const [baseline, setBaseline] = useState("");
  const [result, setResult] = useState<HandoffCtl["result"]>(null);
  const [dirFail, setDirFail] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onMsg = (e: MessageEvent<HostToWebview>) => {
      const m = e.data;
      if (m?.type === "handoffState") {
        const f = formFromValues(m.state.values);
        setState(m.state);
        setForm(f);
        setBaseline(JSON.stringify(payloadForScope(f, m.state.scope)));
        setCustomOpen(false);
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
    setDirFail(false);
    post({ type: "hoLoad", scope });
  }, [scope, post]);

  return {
    scope,
    setScope,
    state,
    form,
    up: (p) => setForm((f) => (f ? { ...f, ...p } : f)),
    dirty: !!form && JSON.stringify(payloadForScope(form, scope)) !== baseline,
    result,
    clearResult: () => setResult(null),
    dirFail,
    customOpen,
    setCustomOpen,
    copied,
    setCopied,
  };
}

function HandoffCard({ h, t, post }: { h: HandoffCtl; t: T; post: Post }) {
  const { scope, state, form, up, result } = h;
  const uid = useId();
  const id = (n: string) => `${uid}-${n}`;
  const errOf = (field: string) => {
    const e = result && !result.ok ? result.errors.find((x) => x.field === field) : undefined;
    return e ? t(`err.${e.code}` as StringKey) : undefined;
  };
  const repos = state?.scopes.repos ?? [];
  const pickKind = (k: HandoffScope["kind"]) => {
    if (k === "submodule") h.setScope(repos[0] ? { kind: "submodule", path: repos[0] } : scope);
    else h.setScope({ kind: k });
  };
  const noScope = !!state && !state.file;
  const proj_ = scope.kind !== "user";
  const tableOk = form ? form.cwKind === "number" || !!rowsToRecord(form.cwRows) : true;
  const dir = form ? form.handoffDir.trim() : "";
  const sub = "docs/handoff";
  const proj = ".claude/handoff";
  const choice: "global" | "project" | "sub" | "custom" = h.customOpen ? "custom" : dir === GLOBAL_DEFAULT_DIR ? "global" : dir === proj ? "project" : dir === sub ? "sub" : "custom";
  const choose = (c: typeof choice) => {
    if (!form) return;
    if (c === "global") (up({ handoffDir: GLOBAL_DEFAULT_DIR }), h.setCustomOpen(false));
    else if (c === "project") (up({ handoffDir: proj }), h.setCustomOpen(false));
    else if (c === "sub") (up({ handoffDir: sub, perSubmodule: true }), h.setCustomOpen(false));
    else {
      h.setCustomOpen(true);
      post({ type: "hoPickDir", scope });
    }
  };
  const opts: { c: typeof choice; name: string; path: string }[] = [
    { c: "global", name: t("ho.dir.global"), path: GLOBAL_DEFAULT_DIR },
    { c: "project", name: t("ho.dir.project"), path: proj },
    { c: "sub", name: t("ho.dir.submodule"), path: sub },
    { c: "custom", name: t("ho.dir.pick"), path: choice === "custom" && dir ? dir : t("ho.dir.pickHint") },
  ];

  return (
    <Card title={t("settings.handoff")}>
      <p className="desc note">{t("settings.handoff.note")}</p>
      <Field label={t("settings.scope")} desc={t("settings.scope.desc")}>
        <Seg
          label={t("settings.scope")}
          value={scope.kind}
          options={[
            { v: "user", label: t("settings.scope.user") },
            { v: "workspace", label: t("settings.scope.workspace") },
            { v: "submodule", label: t("settings.scope.submodule") },
          ]}
          onPick={pickKind}
        />
      </Field>
      {scope.kind === "submodule" && (
        <select className="full" aria-label={t("settings.scope.submodule")} value={scope.path} onChange={(e) => h.setScope({ kind: "submodule", path: e.target.value })}>
          {repos.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      )}
      {state && (
        <div className="filebox">
          <span className="desc">{t("ho.file.label")}</span>
          <code className="path" title={state.file}>
            {state.file ? midTruncate(state.file) : t("settings.file.noScope")}
          </code>
          {state.file && !state.exists && <span className="desc">({t("settings.file.new")})</span>}
        </div>
      )}
      {state?.broken && <p className="banner over">{t("settings.file.broken")}</p>}
      {state && state.invalid.length > 0 && <p className="banner warn">{t("settings.file.invalid", { keys: state.invalid.join(", ") })}</p>}
      {state && state.ignored.length > 0 && <p className="banner warn">{t("settings.file.ignored", { keys: state.ignored.join(", ") })}</p>}

      {form && !noScope && (
        <>
          {proj_ ? (
            <div className="banner">
              <div>{t("ho.userOnly.note", { keys: USER_ONLY_KEYS.join(", ") })}</div>
              <button type="button" className="btn-2 sm" onClick={() => h.setScope({ kind: "user" })}>
                {t("ho.userOnly.go")}
              </button>
            </div>
          ) : (
            <>
          <Field label={t("ho.mode")} desc={t("ho.mode.desc")} error={errOf("mode")}>
            <Seg label={t("ho.mode")} value={form.mode} options={(["off", "remind", "auto"] as const).map((v) => ({ v, label: t(`ho.mode.${v}`) }))} onPick={(mode) => up({ mode })} />
          </Field>
          <Field label={t("ho.remindAt")} desc={t("ho.remindAt.desc")} htmlFor={id("remind")} error={errOf("remindAt")}>
            <NumInput id={id("remind")} value={form.remindAt} min={1} max={100} unit="%" onChange={(remindAt) => up({ remindAt })} />
          </Field>
          <Field label={t("ho.autoAt")} desc={t("ho.autoAt.desc")} htmlFor={id("auto")} error={errOf("autoAt")}>
            <NumInput id={id("auto")} value={form.autoAt} min={1} max={100} unit="%" onChange={(autoAt) => up({ autoAt })} />
          </Field>
          <Field label={t("ho.maxChain")} desc={t("ho.maxChain.desc")} htmlFor={id("chain")} error={errOf("maxChain")}>
            <NumInput id={id("chain")} value={form.maxChain} min={1} max={20} unit="" onChange={(maxChain) => up({ maxChain })} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={form.continue} onChange={(e) => up({ continue: e.target.checked })} />
            <span>
              <span className="field-label">{t("ho.continue")}</span>
              <span className="desc">{t("ho.continue.desc")}</span>
              {form.continue && <span className="warn-text">{t("ho.continue.warn")}</span>}
            </span>
          </label>
          <Field label={t("ho.continueMode")} desc={t("ho.continueMode.desc")} error={errOf("continueMode")}>
            <div className={form.continue ? "" : "dim"}>
              <Seg
                label={t("ho.continueMode")}
                value={form.continueMode}
                options={(["headless", "terminal"] as const).map((v) => ({ v, label: t(`ho.continueMode.${v}`) }))}
                onPick={(continueMode) => up({ continueMode })}
              />
            </div>
          </Field>
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={form.perSubmodule} onChange={(e) => up({ perSubmodule: e.target.checked })} />
            <span>
              <span className="field-label">{t("ho.perSubmodule")}</span>
              <span className="desc">{t("ho.perSubmodule.desc")}</span>
            </span>
          </label>
          {!proj_ && (
          <Field label={t("ho.gitnexusIndex")} desc={t("ho.gitnexusIndex.desc")} error={errOf("gitnexusIndex")}>
            <Seg label={t("ho.gitnexusIndex")} value={form.gitnexusIndex} options={(["off", "auto"] as const).map((v) => ({ v, label: t(`ho.gitnexusIndex.${v}`) }))} onPick={(gitnexusIndex) => up({ gitnexusIndex })} />
          </Field>
          )}
          <Field label={t("ho.language")} desc={t("ho.language.desc")} error={errOf("language")}>
            <Seg
              label={t("ho.language")}
              value={form.language}
              options={[
                { v: "auto", label: t("settings.lang.auto") },
                { v: "vi", label: "VI" },
                { v: "en", label: "EN" },
              ]}
              onPick={(language) => up({ language })}
            />
          </Field>
          <h3 className="subhead">{t("ho.hygiene")}</h3>
          <Field label={t("ho.archiveAfterDays")} desc={t("ho.archiveAfterDays.desc")} htmlFor={id("archive")} error={errOf("archiveAfterDays")}>
            <NumInput id={id("archive")} value={form.archiveAfterDays} min={1} max={3650} unit={t("unit.days")} onChange={(archiveAfterDays) => up({ archiveAfterDays })} />
          </Field>
          <Field label={t("ho.maxHandoffTokens")} desc={t("ho.maxHandoffTokens.desc")} htmlFor={id("budget")} error={errOf("maxHandoffTokens")}>
            <NumInput id={id("budget")} value={form.maxHandoffTokens} min={500} max={50000} unit={t("unit.tokens")} onChange={(maxHandoffTokens) => up({ maxHandoffTokens })} />
          </Field>
          {!proj_ && (
          <Field label={t("ho.contextWindow")} desc={t("ho.contextWindow.desc")} wide error={errOf("contextWindow") ?? (tableOk ? undefined : t("err.contextWindow"))}>
            <Seg
              label={t("ho.contextWindow")}
              value={form.cwKind}
              options={[
                { v: "number", label: t("ho.cw.number") },
                { v: "table", label: t("ho.cw.table") },
              ]}
              onPick={(cwKind) => up({ cwKind })}
            />
            <div className="gap-top">
              {form.cwKind === "number" ? (
                <NumInput ariaLabel={t("ho.contextWindow")} value={form.cwNumber} min={1000} unit={t("unit.tokens")} onChange={(cwNumber) => up({ cwNumber })} />
              ) : (
                <WindowTable rows={form.cwRows} onChange={(cwRows) => up({ cwRows })} t={t} />
              )}
            </div>
          </Field>
          )}
          <Field label={t("ho.handoffDir")} desc={t("ho.handoffDir.desc")} wide error={errOf("handoffDir") ?? (h.dirFail ? t("ho.dir.pickFail") : undefined)}>
            <div className="opts" role="radiogroup" aria-label={t("ho.handoffDir")}>
              {opts.map((o) => (
                <label key={o.c} className={`opt${choice === o.c ? " on" : ""}`}>
                  <input type="radio" name={id("dir")} checked={choice === o.c} onChange={() => choose(o.c)} />
                  <span className="opt-text">
                    <span className="opt-name">{o.name}</span>
                    <code className="opt-path">{o.path}</code>
                  </span>
                </label>
              ))}
            </div>
            {choice === "custom" && (
              <input className="full gap-top mono" type="text" aria-label={t("ho.dir.customPath")} value={form.handoffDir} onChange={(e) => up({ handoffDir: e.target.value })} />
            )}
            {isGlobalDir(dir.replace(/\\/g, "/")) && <p className="desc gap-top">{t("ho.dir.globalNote")}</p>}
          </Field>
        </>
      )}
    </Card>
  );
}

function PluginCard({ h, t, post }: { h: HandoffCtl; t: T; post: Post }) {
  const p = h.state?.plugin;
  return (
    <Card title={t("plugin.title")}>
      {!p ? null : p.installed ? (
        <p className="ok-text">{t("plugin.installed", { version: p.version || "?" })}</p>
      ) : (
        <div className="banner warn">
          <div>{t("plugin.missing")}</div>
          <pre className="mono">
            {"claude plugin marketplace add https://github.com/havv-workspaces/session-handoff.git#dev\nclaude plugin install session-handoff@session-handoff-marketplace"}
          </pre>
          <button
            type="button"
            className="btn-2 sm"
            onClick={() => {
              post({ type: "copyInstall" });
              h.setCopied(true);
            }}
          >
            {h.copied ? t("plugin.copied") : t("plugin.copy")}
          </button>
        </div>
      )}
    </Card>
  );
}

/** Sticky bar at the bottom of the page: the one primary Save for the session-handoff block + status. */
function SaveBar({ h, t, post }: { h: HandoffCtl; t: T; post: Post }) {
  const { form, state, result } = h;
  if (!form || !state?.file) return null;
  const tableOk = form.cwKind === "number" || !!rowsToRecord(form.cwRows);
  const fieldErrs = result && !result.ok ? result.errors : [];
  let status = "";
  let kind = "";
  if (fieldErrs.length) (status = t("ho.notSaved"), (kind = "bad"));
  else if (h.dirty) (status = t("ui.dirty"), (kind = "dirty"));
  else if (result?.ok) (status = t("ui.saved"), (kind = "ok"));
  return (
    <div className="savebar">
      <button
        type="button"
        className="btn-1"
        disabled={!tableOk || state.broken || !h.dirty}
        onClick={() => {
          h.clearResult();
          post({ type: "hoSave", scope: h.scope, config: payloadForScope(form, h.scope) });
        }}
      >
        {t("ui.save")}
      </button>
      <span className={`status ${kind}`} role="status" aria-live="polite">
        {kind && <span className={`mark ${kind}`} aria-hidden="true" />}
        {status}
      </span>
      <span className="savebar-file desc" title={state.file}>
        {midTruncate(state.file, 40)}
      </span>
    </div>
  );
}

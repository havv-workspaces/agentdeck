import { useEffect, useRef, useState } from "react";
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
import { adviceFor, fmtAgo, fmtBytes, fmtTokens, fmtUSD, shortId } from "./format";

declare function acquireVsCodeApi(): { postMessage(m: WebviewToHost): void };
const vscode = acquireVsCodeApi();

const sumTokens = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite;

export function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [cpu, setCpu] = useState<number[]>([]);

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

  if (!snap) return <p className="muted pad">Loading...</p>;
  return (
    <main>
      <header className="row between">
        <h1>AgentDeck</h1>
        <button onClick={() => vscode.postMessage({ type: "refresh" })}>Refresh</button>
      </header>
      <Overview snap={snap} />
      <Repos rows={snap.repos} />
      <Sessions rows={snap.sessions} thresholds={snap.thresholds} now={snap.generatedAt} />
      <Agents rows={snap.agents} now={snap.generatedAt} />
      <Hardware hw={snap.hardware} cpu={cpu} />
      <Capacity state={snap.capacity} />
      {snap.skippedLines > 0 && <p className="muted">{snap.skippedLines} unreadable lines skipped.</p>}
    </main>
  );
}

function Overview({ snap }: { snap: Snapshot }) {
  const t = snap.totals;
  return (
    <section className="cards">
      <Card label="Total cost" value={fmtUSD(t.costUSD)} />
      <Card label="Output tokens" value={fmtTokens(t.tokens.output)} />
      <Card label="Cache read" value={fmtTokens(t.tokens.cacheRead)} />
      <Card label="Running sessions" value={String(t.runningSessions)} />
    </section>
  );
}

const Card = ({ label, value }: { label: string; value: string }) => (
  <div className="card">
    <div className="muted small">{label}</div>
    <div className="big">{value}</div>
  </div>
);

function Repos({ rows }: { rows: RepoRow[] }) {
  return (
    <section>
      <h2>By repo</h2>
      {rows.length === 0 ? (
        <p className="muted">No usage found.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Repo</th>
              <th className="num">Today</th>
              <th className="num">Total</th>
              <th className="num">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td title={`${r.sessions} sessions`}>{r.label}</td>
                <td className="num">{fmtTokens(sumTokens(r.today))}</td>
                <td className="num">{fmtTokens(sumTokens(r.total))}</td>
                <td className="num" title={r.costPartial ? "Some model costs are unknown" : undefined}>
                  {fmtUSD(r.costUSD, r.costEstimated)}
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

function Sessions({ rows, thresholds, now }: { rows: SessionRow[]; thresholds: Snapshot["thresholds"]; now: number }) {
  return (
    <section>
      <h2>Sessions</h2>
      <p className="muted small">
        Context advice at {thresholds.compact}% (compact) / {thresholds.warn}% (warn). Defaults are unverified; set in
        settings.
      </p>
      {rows.length === 0 ? (
        <p className="muted">No sessions.</p>
      ) : (
        <ul className="list">
          {rows.map((s) => (
            <li key={s.sessionId}>
              <div className="row between">
                <span>
                  <span className={`dot ${s.alive ? "on" : "off"}`} /> {shortId(s.sessionId)} · {s.repo}
                </span>
                <span className="muted small">
                  {s.status || "-"} · {fmtAgo(s.lastActivity, now)}
                </span>
              </div>
              <div className="row between small muted">
                <span>{s.model || "-"}</span>
                <span>{fmtUSD(s.costUSD, s.costEstimated)}</span>
              </div>
              {s.context && (
                <div title={`${s.context.used} / ${s.context.window} tokens`}>
                  <div className="bar">
                    <div className={`fill ${s.context.level}`} style={{ width: `${Math.min(100, s.context.percent)}%` }} />
                  </div>
                  <div className="small">
                    Context {s.context.percent.toFixed(0)}%{" "}
                    {s.context.level !== "ok" && <strong className={`advice ${s.context.level}`}>{adviceFor(s.context.level)}</strong>}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Agents({ rows, now }: { rows: AgentRow[]; now: number }) {
  if (rows.length === 0) return null;
  return (
    <section>
      <h2>Subagents</h2>
      <ul className="list">
        {rows.map((a) => (
          <li key={`${a.sessionId}/${a.agentId}`} className="row between">
            <span>
              <span className={`dot ${a.finished ? "off" : "on"}`} /> {a.agentType || "agent"} · {shortId(a.agentId)}
            </span>
            <span className="muted small">
              {fmtTokens(sumTokens(a.tokens))} · {fmtAgo(a.lastActivity, now)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Hardware({ hw, cpu }: { hw: HardwareInfo; cpu: number[] }) {
  const used = hw.ramTotal - hw.ramFree;
  const pct = hw.ramTotal ? (used / hw.ramTotal) * 100 : 0;
  return (
    <section>
      <h2>Machine</h2>
      <div className="small">
        RAM {fmtBytes(used)} / {fmtBytes(hw.ramTotal)} ({pct.toFixed(0)}%)
      </div>
      <div className="bar">
        <div className={`fill ${pct >= 90 ? "warn" : pct >= 75 ? "compact" : "ok"}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="small">CPU {hw.cpuPercent === null ? "..." : `${hw.cpuPercent.toFixed(0)}%`}</div>
      <Spark values={cpu} />
      <div className="small muted">GPU {hw.gpu}</div>
    </section>
  );
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 200;
  const h = 32;
  const pts = values.map((v, i) => `${((i / 59) * w).toFixed(1)},${(h - (v / 100) * h).toFixed(1)}`).join(" ");
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="CPU history">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function Capacity({ state }: { state: CapacityState }) {
  if (state.kind === "hidden") return null;
  if (state.kind === "unsupported") {
    return (
      <section>
        <h2>Capacity</h2>
        <p className="muted">{state.reason}</p>
      </section>
    );
  }
  const v: CapacityView = state.view;
  const pa = v.parallelAgents;
  return (
    <section>
      <h2>Capacity</h2>
      <p className="muted small">
        {v.tool} · schema {v.schemaVersion} · {v.generatedAt}
      </p>
      <div className="small">
        {v.machine.os} · {v.machine.cpuModel} ({v.machine.physicalCores}C/{v.machine.logicalCores}T) · RAM{" "}
        {fmtBytes(v.machine.totalBytes)}
        {v.machine.gpus.length ? " · " + v.machine.gpus.map((g) => g.name).join(", ") : " · no GPU"}
      </div>
      <div className="small muted">
        {v.runtime.name} {v.runtime.version} ({v.runtime.backend}){v.runtime.nCtx ? ` · ctx ${v.runtime.nCtx}` : ""}
      </div>
      {v.agentWarning && (
        <p className={`banner ${v.agentWarning.level}`}>{v.agentWarning.message}</p>
      )}
      {pa && (
        <p className="small">
          Parallel agents: safe <strong>{pa.safe}</strong>, max <strong>{pa.max}</strong> (available RAM{" "}
          {fmtBytes(pa.availableRamBytes)}, ~{fmtBytes(pa.agentRssBytes)} per agent)
          {pa.basis ? <span className="muted"> — {pa.basis}</span> : null}
        </p>
      )}
      {v.results.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Model</th>
              <th className="num">gen t/s</th>
              <th className="num">TTFT</th>
              <th className="num">Peak RSS</th>
            </tr>
          </thead>
          <tbody>
            {v.results.map((r, i) => (
              <tr key={i}>
                <td title={r.error}>
                  {r.model} {r.quant}
                  {r.status !== "ok" ? ` (${r.status})` : ""}
                </td>
                <td className="num">{r.genTokensPerSec?.toFixed(1) ?? "-"}</td>
                <td className="num">{r.ttftMs !== undefined ? `${r.ttftMs.toFixed(0)} ms` : "-"}</td>
                <td className="num">{r.peakRssBytes !== undefined ? fmtBytes(r.peakRssBytes) : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {v.models.length > 0 && (
        <>
          <h3>Recommended models</h3>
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

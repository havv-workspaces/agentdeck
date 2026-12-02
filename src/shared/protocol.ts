import type { Lang } from "../i18n/strings";

// Data contract between the extension host and the webview. Numbers/status only, never content.

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export type ContextLevel = "ok" | "compact" | "warn";

export interface ContextInfo {
  used: number;
  window: number;
  percent: number;
  level: ContextLevel;
  /** true when no contextWindows entry matched the model and the default window was assumed */
  windowAssumed: boolean;
}

export interface RepoRow {
  label: string;
  total: Tokens;
  today: Tokens;
  costUSD: number;
  /** true when part of the cost is an estimate (hasUnknownModelCost + configured pricing) */
  costEstimated: boolean;
  /** true when some session has unknown model cost and no pricing is configured */
  costPartial: boolean;
  sessions: number;
}

export interface SessionRow {
  sessionId: string;
  /** display title: user-set sessions/*.json name, else latest transcript ai-title, else "". Local display only; never log or persist. */
  title: string;
  repo: string;
  model: string;
  /** status from sessions/*.json, "ended" when the process is gone, "" when unknown */
  status: string;
  alive: boolean;
  tokens: Tokens;
  costUSD: number;
  costEstimated: boolean;
  costPartial: boolean;
  context: ContextInfo | null;
  lastActivity: number;
}

export interface AgentRow {
  agentId: string;
  sessionId: string;
  agentType: string;
  model: string;
  finished: boolean;
  tokens: Tokens;
  lastActivity: number;
}

export interface HardwareInfo {
  ramTotal: number;
  ramFree: number;
  /** 0..100, null until two samples exist */
  cpuPercent: number | null;
  gpu: "n/a";
}

export interface CapacityResultRow {
  model: string;
  quant: string;
  status: string;
  genTokensPerSec?: number;
  promptTokensPerSec?: number;
  ttftMs?: number;
  peakRssBytes?: number;
  error?: string;
}

export interface CapacityView {
  schemaVersion: string;
  generatedAt: string;
  tool: string;
  machine: {
    os: string;
    cpuModel: string;
    physicalCores: number;
    logicalCores: number;
    totalBytes: number;
    availableBytes: number;
    gpus: { name: string; vramTotalBytes?: number }[];
  };
  runtime: { name: string; version: string; backend: string; nCtx?: number; threads?: number };
  results: CapacityResultRow[];
  parallelAgents: {
    safe: number;
    max: number;
    availableRamBytes: number;
    agentRssBytes: number;
    basis: string;
  } | null;
  models: { model: string; quant: string; reason: string }[];
  notes: string[];
  /** compares running agent count with parallelAgents */
  agentWarning: { level: "ok" | "warn" | "over"; running: number; message: string } | null;
}

/** Result of reading the optional capacity file. */
export type CapacityState =
  | { kind: "hidden" }
  | { kind: "unsupported"; reason: string }
  | { kind: "ok"; view: CapacityView };

export interface UpdateStatus {
  /** off: updates disabled (default) | no-token: enabled but no GitHub token | installed: reload to apply */
  /** configured agentdeck.update.mode */
  mode: "off" | "notify" | "auto";
  state: "off" | "no-token" | "up-to-date" | "available" | "installed" | "error";
  version?: string;
}

export interface Snapshot {
  /** resolved UI language (setting agentdeck.language + VS Code language) */
  lang: Lang;
  update: UpdateStatus;
  generatedAt: number;
  repos: RepoRow[];
  sessions: SessionRow[];
  agents: AgentRow[];
  totals: { tokens: Tokens; costUSD: number; runningSessions: number };
  hardware: HardwareInfo;
  capacity: CapacityState;
  thresholds: { compact: number; warn: number };
  skippedLines: number;
}

export type HostToWebview = { type: "snapshot"; snapshot: Snapshot };
export type WebviewToHost =
  | { type: "ready" }
  | { type: "refresh" }
  | { type: "visible"; visible: boolean }
  | { type: "updateAction"; action: "enable" | "disable" }
  | { type: "setLanguage"; value: "vi" | "en" };

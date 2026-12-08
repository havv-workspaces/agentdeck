import type { Lang, LangSetting } from "../i18n/strings";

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

export interface ProcessGroup {
  name: string;
  count: number;
  rssBytes: number;
}

export interface DiskInfo {
  mount: string;
  label: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export interface ResourceSettings {
  enabled: boolean;
  ramPercent: number;
  diskPercent: number;
  criticalPercent: number;
  cooldownMinutes: number;
  /** drives not monitored, as "C:" */
  excludeDrives: string[];
}

export interface ResourceAlert {
  id: string;
  kind: "ram" | "disk";
  label: string;
  level: "warn" | "critical";
  percent: number;
}

export interface HardwareInfo {
  ramTotal: number;
  ramFree: number;
  /** 0..100 */
  ramUsedPercent: number;
  /** fixed drives (empty until the first disk sample) */
  disks: DiskInfo[];
  /** false when the drive list could not be read in full (fallback used) */
  disksComplete: boolean;
  /** heaviest processes by name; null when not sampled (no view open) or the command failed */
  topProcesses: ProcessGroup[] | null;
  /** resources currently over their threshold */
  alerts: ResourceAlert[];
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
  /** set with state "error": what to tell the user (no token, no account name) */
  error?: { status?: number; repo: string; retryMin?: number };
}

/** Where the session-handoff plugin config is read/written. `path` must be one of the known repos. */
export type HandoffScope = { kind: "user" } | { kind: "workspace" } | { kind: "submodule"; path: string };

/** Keys and value shapes of the plugin's session-handoff.json (owned by the session-handoff plugin). */
export interface HandoffValues {
  mode: "off" | "remind" | "auto";
  remindAt: number;
  autoAt: number;
  contextWindow: number | Record<string, number>;
  maxChain: number;
  /** prune lists done handoffs older than this many days as archive candidates (plugin 0.2.0+) */
  archiveAfterDays: number;
  /** estimated token budget for one handoff file (plugin 0.2.0+) */
  maxHandoffTokens: number;
  continue: boolean;
  /** how continue:true opens the next session (plugin 0.1.2+) */
  continueMode: "headless" | "terminal";
  handoffDir: string;
  perSubmodule: boolean;
  gitnexusIndex: "off" | "auto";
  language: "auto" | "vi" | "en";
}

export interface PluginStatus {
  installed: boolean;
  version: string;
}

export interface HandoffState {
  scope: HandoffScope;
  /** file that Save would write; "" when the scope cannot be resolved (no workspace / unknown repo) */
  file: string;
  exists: boolean;
  /** known keys present in the file */
  present: string[];
  /** known keys present but invalid (the plugin ignores them) */
  invalid: string[];
  /** project scope: user-only keys present in the file; the plugin ignores them there (honoured only in the user file) */
  ignored: string[];
  /** file exists but is not a JSON object: saving is refused */
  broken: boolean;
  /** file values over the plugin defaults */
  values: HandoffValues;
  plugin: PluginStatus;
  scopes: { workspace: string | null; repos: string[] };
}

/** Settings writable from the webview (VS Code settings, Global). */
export type SettingKey =
  | "language"
  | "update.mode"
  | "contextWindows"
  | "contextThresholds"
  | "idleWarning.enabled"
  | "idleWarning.idleMinutes"
  | "idleWarning.threshold"
  | "idleWarning.recentMinutes"
  | "idleWarning.cooldownMinutes"
  | "resourceWarning.enabled"
  | "resourceWarning.ramPercent"
  | "resourceWarning.diskPercent"
  | "resourceWarning.criticalPercent"
  | "resourceWarning.cooldownMinutes"
  | "resourceWarning.excludeDrives";

export interface Snapshot {
  /** resolved UI language (setting agentdeck.language + VS Code language) */
  lang: Lang;
  /** raw agentdeck.language (auto|vi|en) */
  langSetting: LangSetting;
  /** minutes of inactivity after which a live session shows the "idle" badge; 0 = idle warning disabled */
  idleMinutes: number;
  /** effective agentdeck.resourceWarning.* (for the Settings page and the meters) */
  resourceSettings: ResourceSettings;
  /** effective agentdeck.idleWarning.* (for the Settings page) */
  idleSettings: { enabled: boolean; idleMinutes: number; threshold: number; recentMinutes: number; cooldownMinutes: number };
  /** effective agentdeck.contextWindows (default entry included) */
  windows: Record<string, number>;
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

/** Output of agentdeck-scan (schema 1). */
export interface ScanResult {
  schema: 1;
  root: string;
  totalBytes: number;
  files: number;
  dirs: number;
  skipped: { denied: number; reparse: number; cloud: number; errors: number };
  elapsedMs: number;
  truncated: boolean;
  trimmed: boolean;
  children: { path: string; bytes: number; files: number }[];
  largest: { path: string; bytes: number }[];
}

export type ScanState =
  | { status: "idle" }
  | { status: "running"; root: string; startedAt: number }
  | { status: "done"; result: ScanResult; usedBytes: number | null }
  | { status: "error"; message: string }
  | { status: "unavailable"; reason: "platform" | "missing" | "busy" };

export type HostToWebview =
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "scanState"; state: ScanState }
  | { type: "handoffState"; state: HandoffState }
  | { type: "handoffSaved"; ok: boolean; errors: { field: string; code: string }[]; file: string }
  | { type: "handoffDirPicked"; dir: string | null };
export type WebviewToHost =
  | { type: "ready" }
  | { type: "refresh" }
  | { type: "visible"; visible: boolean }
  | { type: "updateAction"; action: "enable" | "disable" }
  | { type: "setLanguage"; value: "vi" | "en" }
  | { type: "setSetting"; key: SettingKey; value: unknown }
  | { type: "hoLoad"; scope: HandoffScope }
  | { type: "hoSave"; scope: HandoffScope; config: unknown }
  | { type: "hoPickDir"; scope: HandoffScope }
  | { type: "copyInstall" }
  | { type: "checkUpdate" }
  | { type: "setToken" }
  | { type: "scanStart"; root: string }
  | { type: "scanCancel" }
  | { type: "revealPath"; path: string };

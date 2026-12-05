import { homedir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { type Lang, parseLangSetting, resolveLang, sessionLabel, t } from "../i18n/strings";
import { type Candidate, HANDOFF_COMMAND, IdleMonitor, normalizeIdleSettings } from "./idleWarning";
import { effectiveHandoffConfig, recentHandoff, resolveHandoffDir } from "./handoff/resolver";
import type { CapacityState, HostToWebview, Snapshot, UpdateStatus, WebviewToHost } from "../shared/protocol";
import { readMachineSetting } from "./machineConfig";
import { normalizeMode } from "./updater/core";
import { claudeHomeDir } from "./handoff/config";
import { type SettingsDeps, handleSettingsMessage } from "./settingsService";
import { RepoAssigner, loadSubmodules } from "./assign";
import { readCapacityFile, withAgentWarning } from "./capacity";
import { normalizeContextSettings } from "./context";
import { HardwareSampler } from "./hardware";
import { Scanner } from "./scanner";
import { buildSnapshot, normalizePricing, pidAlive } from "./snapshot";
import { shouldPost, snapshotKey } from "./snapshotDiff";
import { type WatchHandle, startWatching } from "./watcher";

interface Target {
  webview: vscode.Webview;
  visible: () => boolean;
}

const SETTINGS_TYPES = new Set(["setSetting", "hoLoad", "hoSave", "hoPickDir", "copyInstall", "checkUpdate", "setToken"]);
const SAMPLE_MS = 2000;
const HEARTBEAT_MS = 5000;
const IDLE_TICK_MS = 60_000;
const CAPACITY_REFRESH_MS = 5000;

export class Controller implements vscode.Disposable {
  private scanner!: Scanner;
  private watch: WatchHandle | undefined;
  private readonly sampler = new HardwareSampler();
  private readonly targets = new Set<Target>();
  private assigner = new RepoAssigner([]);
  private repoPaths: string[] = [];
  private updateStatus: Omit<UpdateStatus, "mode"> = { state: "off" };
  private capacity: CapacityState = { kind: "hidden" };
  private capacityAt = 0;
  private lastSent: { key: string; at: number } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private idleTimer: NodeJS.Timeout | undefined;
  private readonly idle: IdleMonitor;
  private readonly subs: vscode.Disposable[] = [];

  constructor(private readonly ctx: vscode.ExtensionContext) {
    this.idle = new IdleMonitor({
      now: () => Date.now(),
      settings: () => this.idleSettings(),
      pluginConfig: (cwd) => effectiveHandoffConfig(cwd, claudeHomeDir()),
      resolveDir: (cwd, cfg) => resolveHandoffDir(cwd, cfg),
      recent: recentHandoff,
      show: async (req) => {
        const lang = this.lang();
        const open = t(lang, "idle.btn.open");
        const copy = t(lang, "idle.btn.copy");
        const ignore = t(lang, "idle.btn.ignore");
        const msg =
          t(lang, "idle.msg", { label: req.label, percent: req.percent, min: req.idleMin }) +
          (req.unknownDir ? " " + t(lang, "idle.msg.unknownDir") : "");
        const pick = await vscode.window.showInformationMessage(msg, open, copy, ignore);
        return pick === open ? "open" : pick === copy ? "copy" : pick === ignore ? "ignore" : undefined;
      },
      onChoice: (choice) => {
        if (choice === "open") void vscode.commands.executeCommand("agentdeck.openPanel");
        else if (choice === "copy") void vscode.env.clipboard.writeText(HANDOFF_COMMAND);
      },
    });
    this.subs.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("agentdeck")) void this.configure().then(() => this.post());
      }),
    );
  }

  async start(): Promise<void> {
    await this.configure();
    this.timer = setInterval(() => {
      if (this.anyVisible()) void this.post();
    }, SAMPLE_MS);
    this.idleTimer = setInterval(() => void this.idleTick(), IDLE_TICK_MS);
  }

  private idleSettings() {
    const g = (n: string) => vscode.workspace.getConfiguration("agentdeck.idleWarning").get(n);
    return normalizeIdleSettings({
      enabled: g("enabled"),
      idleMinutes: g("idleMinutes"),
      threshold: g("threshold"),
      recentMinutes: g("recentMinutes"),
      cooldownMinutes: g("cooldownMinutes"),
    });
  }

  /** Once a minute (also when no view is open): look for idle sessions with high context and no recent handoff. */
  private async idleTick(): Promise<void> {
    if (!this.idleSettings().enabled) return;
    try {
      await this.scanner.scan();
      const snap = await this.build();
      const files = new Map(this.scanner.sessionFiles.map((f) => [f.sessionId, f.cwd]));
      const sessions: Candidate[] = snap.sessions.map((s) => ({
        sessionId: s.sessionId,
        alive: s.alive,
        status: s.status,
        lastActivity: s.lastActivity,
        percent: s.context ? s.context.percent : null,
        label: sessionLabel(s.sessionId, s.title),
        cwd: this.scanner.store.sessions.get(s.sessionId)?.cwd || files.get(s.sessionId) || "",
      }));
      await this.idle.check(sessions);
    } catch {
      // never let the warning loop throw; it is best-effort
    }
  }

  /** Writes agentdeck.language to user settings; the config listener re-posts the snapshot. */
  async setLanguage(value: unknown): Promise<void> {
    const v = parseLangSetting(value);
    if (v) await this.cfg().update("language", v, vscode.ConfigurationTarget.Global);
  }

  setUpdateStatus(s: Omit<UpdateStatus, "mode">): void {
    this.updateStatus = s;
    void this.post();
  }

  /** Resolved UI language from agentdeck.language ("auto" follows the VS Code language). */
  lang(): Lang {
    return resolveLang(this.cfg().get<string>("language"), vscode.env.language);
  }

  private cfg() {
    return vscode.workspace.getConfiguration("agentdeck");
  }

  private async configure(): Promise<void> {
    const cfg = this.cfg();
    const dir = (readMachineSetting<string>(cfg, "claudeDir") ?? "").trim() || join(homedir(), ".claude");
    if (!this.scanner || this.scanner.claudeDir !== dir) {
      this.watch?.dispose();
      this.scanner = new Scanner(dir);
      this.watch = startWatching(this.scanner, () => void this.post(), { isVisible: () => this.anyVisible() });
    }
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const override = (readMachineSetting<string[]>(cfg, "repos") ?? []).filter((p) => typeof p === "string" && p.trim());
    const paths = override.length ? override : root ? await loadSubmodules(root) : [];
    this.repoPaths = paths;
    this.assigner = new RepoAssigner(paths, root);
    this.capacityAt = 0;
  }

  async refresh(): Promise<void> {
    await this.scanner.scan();
    await this.post(true);
  }

  /** Registers a webview; returns a disposable that unregisters it. */
  attach(webview: vscode.Webview, visible: () => boolean): vscode.Disposable {
    const t: Target = { webview, visible };
    this.targets.add(t);
    const sub = webview.onDidReceiveMessage((m: WebviewToHost) => {
      if (m?.type === "ready") void this.post(true);
      else if (m?.type === "visible") void this.refresh();
      else if (m && typeof m === "object" && SETTINGS_TYPES.has(m.type))
        void handleSettingsMessage(m, this.settingsDeps(), (msg) => void webview.postMessage(msg));
      else if (m?.type === "refresh") void this.refresh();
      else if (m?.type === "setLanguage" && (m.value === "vi" || m.value === "en")) void this.setLanguage(m.value);
      else if (m?.type === "updateAction" && (m.action === "enable" || m.action === "disable"))
        void vscode.commands.executeCommand(m.action === "enable" ? "agentdeck.enableAutoUpdate" : "agentdeck.disableAutoUpdate");
    });
    return new vscode.Disposable(() => {
      this.targets.delete(t);
      sub.dispose();
    });
  }

  private settingsDeps(): SettingsDeps {
    return {
      claudeHome: claudeHomeDir(),
      workspaceRoot: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
      repos: this.repoPaths,
      updateSetting: async (key, value) => {
        const dot = key.indexOf(".");
        const [section, name] = dot < 0 ? ["agentdeck", key] : [`agentdeck.${key.slice(0, dot)}`, key.slice(dot + 1)];
        await vscode.workspace.getConfiguration(section).update(name, value, vscode.ConfigurationTarget.Global);
      },
      pickFolder: async (defaultDir) => {
        const r = await vscode.window.showOpenDialog({
          canSelectFolders: true,
          canSelectFiles: false,
          canSelectMany: false,
          ...(defaultDir ? { defaultUri: vscode.Uri.file(defaultDir) } : {}),
        });
        return r?.[0]?.fsPath;
      },
      copy: (text) => Promise.resolve(vscode.env.clipboard.writeText(text)),
      checkUpdateNow: () => Promise.resolve(vscode.commands.executeCommand("agentdeck.checkUpdateNow")).then(() => undefined),
      setToken: () => Promise.resolve(vscode.commands.executeCommand("agentdeck.setGithubToken")).then(() => undefined),
    };
  }

  private anyVisible(): boolean {
    for (const t of this.targets) if (t.visible()) return true;
    return false;
  }

  private async capacityState(): Promise<CapacityState> {
    const now = Date.now();
    if (now - this.capacityAt > CAPACITY_REFRESH_MS) {
      this.capacityAt = now;
      this.capacity = await readCapacityFile((readMachineSetting<string>(this.cfg(), "capacityPath") ?? "").trim());
    }
    return this.capacity;
  }

  private async build(): Promise<Snapshot> {
    const cfg = this.cfg();
    const capacity = await this.capacityState();
    return buildSnapshot({
      store: this.scanner.store,
      sessionFiles: this.scanner.sessionFiles,
      metas: this.scanner.metas,
      assigner: this.assigner,
      context: normalizeContextSettings({
        thresholds: cfg.get("contextThresholds"),
        windows: cfg.get("contextWindows"),
      }),
      pricing: normalizePricing(cfg.get("pricing")),
      hardware: this.sampler.sample(),
      capacity: (running) => withAgentWarning(capacity, running, this.lang()),
      lang: this.lang(),
      langSetting: parseLangSetting(cfg.get("language")) ?? "auto",
      idle: this.idleSettings(),
      update: { ...this.updateStatus, mode: normalizeMode(readMachineSetting<string>(vscode.workspace.getConfiguration("agentdeck.update"), "mode")) },
      isAlive: pidAlive,
      now: Date.now(),
    });
  }

  /** force: a webview just attached/became visible or the user asked; always send. */
  private async post(force = false): Promise<void> {
    if (this.targets.size === 0) return;
    const snapshot = await this.build();
    const key = snapshotKey(snapshot);
    if (!shouldPost(this.lastSent, key, snapshot.generatedAt, HEARTBEAT_MS, force)) return;
    this.lastSent = { key, at: snapshot.generatedAt };
    const msg: HostToWebview = { type: "snapshot", snapshot };
    for (const t of this.targets) void t.webview.postMessage(msg);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.watch?.dispose();
    for (const s of this.subs) s.dispose();
  }
}

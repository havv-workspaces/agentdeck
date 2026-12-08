import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { freemem, homedir, setPriority as osSetPriority, totalmem } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { type Lang, parseLangSetting, resolveLang, sessionLabel, t } from "../i18n/strings";
import { type Candidate, HANDOFF_COMMAND, IdleMonitor, normalizeIdleSettings } from "./idleWarning";
import { effectiveHandoffConfig, recentHandoff, resolveHandoffDir } from "./handoff/resolver";
import type { CapacityState, DiskInfo, HostToWebview, ProcessGroup, ResourceAlert, ResourceSettings, ScanState, Snapshot, UpdateStatus, WebviewToHost } from "../shared/protocol";
import { type Alert, ResourceMonitor, type Sample, normalizeResourceSettings } from "./resourceWarning";
import { DriveLister, diskSamples, listProcesses, nodeExec, ramSample, readDisk, topProcesses } from "./resources";
import { ScanRunner, isRevealAllowed, nodeSpawn, parseScanMessage, resolveScanBinary } from "./scanRunner";
import { FileSharedState } from "./sharedState";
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
const RESOURCE_TICK_MS = 10_000;
const DISK_REFRESH_MS = 30_000;
const TOP_REFRESH_MS = 15_000;
const SCAN_TYPES = new Set(["scanStart", "scanCancel", "revealPath"]);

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
  // resource monitor (RAM, fixed drives, heaviest processes) and the drive scan
  private resourceTimer: NodeJS.Timeout | undefined;
  private readonly shared: FileSharedState;
  private readonly drives: DriveLister;
  private readonly resource: ResourceMonitor;
  private readonly scanRunner: ScanRunner;
  private scanState: ScanState = { status: "idle" };
  private disks: DiskInfo[] = [];
  private disksAt = 0;
  private disksComplete = true;
  private driveNames: string[] = [];
  private top: ProcessGroup[] | null = null;
  private topAt = 0;
  private alerts: ResourceAlert[] = [];
  private lastResource: ResourceSettings;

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
    // State shared by every VS Code window of this user lives in a file (see sharedState.ts), not in Memento.
    this.shared = new FileSharedState(join(ctx.globalStorageUri.fsPath, "resource"), () => Date.now());
    this.lastResource = this.resourceSettings();
    this.drives = new DriveLister(nodeExec, () => this.fallbackDrives(), () => Date.now());
    this.resource = new ResourceMonitor({
      now: () => Date.now(),
      settings: () => this.resourceSettings(),
      samples: () => this.resourceSamples(),
      top: () => this.refreshTop(),
      state: this.shared,
      show: (req) => this.showResourceAlert(req),
      onChoice: (choice, alert) => this.onResourceChoice(choice, alert),
    });
    this.scanRunner = new ScanRunner({
      binPath: resolveScanBinary(ctx.extensionPath, process.platform, process.arch, existsSync),
      platform: process.platform,
      spawn: nodeSpawn,
      setPriority: (pid, p) => osSetPriority(pid, p),
      state: this.shared,
      windowId: randomUUID(),
      now: () => Date.now(),
      drives: () => this.driveNames,
      onState: (s) => this.onScanState(s),
      usedBytes: (root) => this.usedOnDrive(root),
    });
    this.subs.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("agentdeck")) void this.configure().then(() => this.post());
        if (e.affectsConfiguration("agentdeck.resourceWarning")) void this.onResourceConfigChanged();
      }),
    );
  }

  async start(): Promise<void> {
    await this.configure();
    this.timer = setInterval(() => {
      if (this.anyVisible()) void this.post();
    }, SAMPLE_MS);
    this.idleTimer = setInterval(() => void this.idleTick(), IDLE_TICK_MS);
    this.resourceTimer = setInterval(() => void this.resourceTick(), RESOURCE_TICK_MS);
    void this.resourceTick();
  }

  private resourceSettings(): ResourceSettings {
    const cfg = vscode.workspace.getConfiguration("agentdeck.resourceWarning");
    const g = (n: string) => readMachineSetting<unknown>(cfg, n);
    return normalizeResourceSettings({
      enabled: g("enabled"),
      ramPercent: g("ramPercent"),
      diskPercent: g("diskPercent"),
      criticalPercent: g("criticalPercent"),
      cooldownMinutes: g("cooldownMinutes"),
      excludeDrives: g("excludeDrives"),
    });
  }

  /** Used when PowerShell cannot list the drives: the system drive and the drives of the open folders. */
  private fallbackDrives(): string[] {
    const set = new Set<string>();
    const sys = process.env.SystemDrive;
    if (sys && /^[A-Za-z]:$/.test(sys)) set.add(sys.toUpperCase());
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      const m = /^[A-Za-z]:/.exec(f.uri.fsPath);
      if (m) set.add(m[0].toUpperCase());
    }
    return [...set];
  }

  /** RAM now, plus every fixed drive (re-read at most every DISK_REFRESH_MS). */
  private async resourceSamples(): Promise<Sample[]> {
    const now = Date.now();
    if (now - this.disksAt >= DISK_REFRESH_MS) {
      this.disksAt = now;
      const { drives, complete } = await this.drives.list();
      this.driveNames = drives;
      this.disksComplete = complete;
      const infos = await Promise.all(drives.map((d) => readDisk(d, (p) => statfs(p))));
      this.disks = infos.filter((d): d is DiskInfo => d !== null);
    }
    return [ramSample(totalmem(), freemem()), ...diskSamples(this.disks)];
  }

  /** Heaviest processes by name, refreshed at most every TOP_REFRESH_MS and only when someone asks for them. */
  private async refreshTop(): Promise<ProcessGroup[] | null> {
    const now = Date.now();
    if (now - this.topAt >= TOP_REFRESH_MS) {
      this.topAt = now;
      const all = await listProcesses(nodeExec, process.platform);
      this.top = all ? topProcesses(all, 5) : null;
    }
    return this.top;
  }

  private async resourceTick(): Promise<void> {
    this.alerts = await this.resource.tick();
  }

  private async showResourceAlert(req: { alert: Alert; top: ProcessGroup[] | null }): Promise<"open" | "scan" | "ignore" | undefined> {
    const { alert, top } = req;
    const lang = this.lang();
    const open = t(lang, "resource.btn.open");
    const ignore = t(lang, "resource.btn.ignore");
    const scan = alert.kind === "disk" ? t(lang, "resource.btn.scan") : undefined;
    const percent = Math.round(alert.percent);
    const heavy = top?.length ? top.map((p) => `${p.name} ${Math.round(p.rssBytes / 1048576)} MB`).join(", ") : "";
    const msg =
      alert.kind === "ram"
        ? t(lang, "resource.notify.ram", { percent }) + (heavy ? " " + t(lang, "resource.notify.ram.top", { top: heavy }) : "")
        : t(lang, "resource.notify.disk", { label: alert.label, percent });
    const show = alert.level === "critical" ? vscode.window.showErrorMessage : vscode.window.showWarningMessage;
    const pick = await show(msg, open, ...(scan ? [scan] : []), ignore);
    return pick === open ? "open" : pick === scan ? "scan" : pick === ignore ? "ignore" : undefined;
  }

  private onResourceChoice(choice: "open" | "scan", alert: Alert): void {
    void vscode.commands.executeCommand("agentdeck.openPanel");
    if (choice === "scan") void this.startScan(alert.label.endsWith(":") ? `${alert.label}\\` : alert.label);
  }

  private async startScan(root: string): Promise<void> {
    if (this.driveNames.length === 0) await this.resourceSamples();
    await this.scanRunner.start(root);
  }

  private onScanState(s: ScanState): void {
    this.scanState = s;
    const msg: HostToWebview = { type: "scanState", state: s };
    for (const target of this.targets) void target.webview.postMessage(msg);
  }

  private usedOnDrive(root: string): number | null {
    const up = root.toUpperCase();
    const d = this.disks.find((x) => up.startsWith(x.mount.toUpperCase()));
    return d ? d.totalBytes - d.freeBytes : null;
  }

  /** A changed threshold or excluded-drive list clears the "already warned / ignored" state of what it affects. */
  private async onResourceConfigChanged(): Promise<void> {
    const next = this.resourceSettings();
    const prev = this.lastResource;
    this.lastResource = next;
    const ram = prev.ramPercent !== next.ramPercent || prev.criticalPercent !== next.criticalPercent;
    const disk = prev.diskPercent !== next.diskPercent || prev.criticalPercent !== next.criticalPercent || prev.excludeDrives.join() !== next.excludeDrives.join();
    if (ram || disk) {
      await this.shared.update((f) => {
        const warn = { ...f.warn };
        for (const id of Object.keys(warn)) if ((id === "ram" && ram) || (id.startsWith("disk:") && disk)) delete warn[id];
        return { next: { ...f, warn }, result: undefined };
      });
    }
    await this.resourceTick();
    await this.post();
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
      if (m?.type === "ready") {
        void this.post(true);
        void webview.postMessage({ type: "scanState", state: this.scanState } satisfies HostToWebview);
      }
      else if (m?.type === "visible") void this.refresh();
      else if (m && typeof m === "object" && SETTINGS_TYPES.has(m.type))
        void handleSettingsMessage(m, this.settingsDeps(), (msg) => void webview.postMessage(msg));
      else if (m?.type === "refresh") void this.refresh();
      else if (m?.type === "setLanguage" && (m.value === "vi" || m.value === "en")) void this.setLanguage(m.value);
      else if (m?.type === "updateAction" && (m.action === "enable" || m.action === "disable"))
        void vscode.commands.executeCommand(m.action === "enable" ? "agentdeck.enableAutoUpdate" : "agentdeck.disableAutoUpdate");
      else if (m && typeof m === "object" && SCAN_TYPES.has((m as { type: string }).type)) this.onScanMessage(parseScanMessage(m));
    });
    return new vscode.Disposable(() => {
      this.targets.delete(t);
      sub.dispose();
    });
  }

  private onScanMessage(sm: ReturnType<typeof parseScanMessage>): void {
    if (!sm) return;
    if (sm.type === "scanStart") void this.startScan(sm.root);
    else if (sm.type === "scanCancel") this.scanRunner.cancel();
    else if (isRevealAllowed(sm.path, this.scanRunner.lastResult())) void vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(sm.path));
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
    // The process list is only fetched while a view is open (and at most every TOP_REFRESH_MS).
    const hardware = {
      ...this.sampler.sample(),
      disks: this.disks,
      disksComplete: this.disksComplete,
      topProcesses: this.anyVisible() ? await this.refreshTop() : null,
      alerts: this.alerts,
    };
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
      hardware,
      resource: this.resourceSettings(),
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
    if (this.resourceTimer) clearInterval(this.resourceTimer);
    this.scanRunner.dispose();
    this.watch?.dispose();
    for (const s of this.subs) s.dispose();
  }
}

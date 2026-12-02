import { homedir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { type Lang, parseLangSetting, resolveLang } from "../i18n/strings";
import type { CapacityState, HostToWebview, Snapshot, UpdateStatus, WebviewToHost } from "../shared/protocol";
import { normalizeMode } from "./updater/core";
import { RepoAssigner, loadSubmodules } from "./assign";
import { readCapacityFile, withAgentWarning } from "./capacity";
import { normalizeContextSettings } from "./context";
import { HardwareSampler } from "./hardware";
import { Scanner } from "./scanner";
import { buildSnapshot, normalizePricing, pidAlive } from "./snapshot";
import { type WatchHandle, startWatching } from "./watcher";

interface Target {
  webview: vscode.Webview;
  visible: () => boolean;
}

const SAMPLE_MS = 2000;
const CAPACITY_REFRESH_MS = 5000;

export class Controller implements vscode.Disposable {
  private scanner!: Scanner;
  private watch: WatchHandle | undefined;
  private readonly sampler = new HardwareSampler();
  private readonly targets = new Set<Target>();
  private assigner = new RepoAssigner([]);
  private updateStatus: Omit<UpdateStatus, "mode"> = { state: "off" };
  private capacity: CapacityState = { kind: "hidden" };
  private capacityAt = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly subs: vscode.Disposable[] = [];

  constructor(private readonly ctx: vscode.ExtensionContext) {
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
    const dir = (cfg.get<string>("claudeDir") ?? "").trim() || join(homedir(), ".claude");
    if (!this.scanner || this.scanner.claudeDir !== dir) {
      this.watch?.dispose();
      this.scanner = new Scanner(dir);
      this.watch = startWatching(this.scanner, () => void this.post());
    }
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const override = (cfg.get<string[]>("repos") ?? []).filter((p) => typeof p === "string" && p.trim());
    const paths = override.length ? override : root ? await loadSubmodules(root) : [];
    this.assigner = new RepoAssigner(paths, root);
    this.capacityAt = 0;
  }

  async refresh(): Promise<void> {
    await this.scanner.scan();
    await this.post();
  }

  /** Registers a webview; returns a disposable that unregisters it. */
  attach(webview: vscode.Webview, visible: () => boolean): vscode.Disposable {
    const t: Target = { webview, visible };
    this.targets.add(t);
    const sub = webview.onDidReceiveMessage((m: WebviewToHost) => {
      if (m?.type === "ready" || m?.type === "visible") void this.post();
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

  private anyVisible(): boolean {
    for (const t of this.targets) if (t.visible()) return true;
    return false;
  }

  private async capacityState(): Promise<CapacityState> {
    const now = Date.now();
    if (now - this.capacityAt > CAPACITY_REFRESH_MS) {
      this.capacityAt = now;
      this.capacity = await readCapacityFile((this.cfg().get<string>("capacityPath") ?? "").trim());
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
      update: { ...this.updateStatus, mode: normalizeMode(vscode.workspace.getConfiguration("agentdeck.update").get("mode")) },
      isAlive: pidAlive,
      now: Date.now(),
    });
  }

  private async post(): Promise<void> {
    if (this.targets.size === 0) return;
    const snapshot = await this.build();
    const msg: HostToWebview = { type: "snapshot", snapshot };
    for (const t of this.targets) void t.webview.postMessage(msg);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.watch?.dispose();
    for (const s of this.subs) s.dispose();
  }
}

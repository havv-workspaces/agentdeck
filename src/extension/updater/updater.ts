import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { type Lang, type StringKey, t } from "../../i18n/strings";
import { describeUpdateError } from "../../i18n/updateError";
import type { UpdateStatus } from "../../shared/protocol";
import { readMachineSetting } from "../machineConfig";
import {
  type Candidate,
  UpdateError,
  type Fetch,
  DEFAULT_REPO,
  applyUpdate,
  runCheck,
  enableAutoUpdate,
  nextDelayMs,
  normalizeIntervalMs,
  normalizeMode,
} from "./core";

export const TOKEN_KEY = "agentdeck.githubToken";
const SKIP_KEY = "agentdeck.update.skippedVersion";
const FIRST_CHECK_MS = 15_000;

/**
 * Optional self-update from GitHub Releases. Default mode is "off" (no network at all).
 * The token comes from SecretStorage, then $GITHUB_TOKEN; it is never written to settings or logs.
 */
export class Updater implements vscode.Disposable {
  private timer: NodeJS.Timeout | undefined;
  private failures = 0;
  private running = false;
  private notified = "";
  private installed = "";
  private status: Omit<UpdateStatus, "mode"> = { state: "off" };
  private skipConfigEvent = false;
  private readonly subs: vscode.Disposable[] = [];

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly lang: () => Lang,
    private readonly onStatus: (s: Omit<UpdateStatus, "mode">) => void,
  ) {
    this.subs.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration("agentdeck.update")) return;
        if (this.skipConfigEvent) this.skipConfigEvent = false;
        else this.schedule(0);
      }),
      ctx.secrets.onDidChange((e) => {
        if (e.key === TOKEN_KEY) this.schedule(0);
      }),
    );
  }

  get current(): Omit<UpdateStatus, "mode"> {
    return this.status;
  }

  start(): void {
    this.schedule(FIRST_CHECK_MS);
  }

  private tr(key: StringKey, vars?: Record<string, string | number>): string {
    return t(this.lang(), key, vars);
  }

  private set(s: Omit<UpdateStatus, "mode">): void {
    this.status = s;
    this.onStatus(s);
  }

  private cfg() {
    return vscode.workspace.getConfiguration("agentdeck.update");
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.ctx.extensionMode === vscode.ExtensionMode.Development || normalizeMode(readMachineSetting<string>(this.cfg(), "mode")) === "off") {
      this.set({ state: "off" });
      return;
    }
    this.timer = setTimeout(() => void this.tick(), ms);
  }

  private async token(): Promise<string | undefined> {
    const stored = (await this.ctx.secrets.get(TOKEN_KEY))?.trim();
    return stored || process.env.GITHUB_TOKEN?.trim() || undefined;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let retryAfter: number | undefined;
    try {
      const mode = normalizeMode(readMachineSetting<string>(this.cfg(), "mode"));
      if (mode === "off") return this.set({ state: "off" });
      const token = await this.token();
      const repo = (readMachineSetting<string>(this.cfg(), "repo") ?? "").trim() || DEFAULT_REPO;
      const current = String(this.ctx.extension.packageJSON.version ?? "0.0.0");
      const r = await runCheck({ mode, fetch: fetch as unknown as Fetch, repo, token, current });
      if (r.kind === "off") return this.set({ state: "off" });
      if (r.kind === "no-token") return this.set({ state: "no-token" });
      if (r.kind === "up-to-date") {
        this.failures = 0;
        return this.set({ state: "up-to-date" });
      }
      if (r.kind === "error") {
        this.failures++;
        retryAfter = r.retryAfterMs;
        return this.set({
          state: "error",
          error: { repo, ...(r.status !== undefined ? { status: r.status } : {}), ...(r.retryAfterMs ? { retryMin: Math.max(1, Math.ceil(r.retryAfterMs / 60000)) } : {}) },
        });
      }
      this.failures = 0;
      const c = r.candidate;
      if (c.version === this.installed) return this.set({ state: "installed", version: c.version });
      this.set({ state: "available", version: c.version });
      if (mode === "auto") await this.install(c, repo, token!, current);
      else await this.notify(c, repo, token!, current);
    } catch {
      this.failures++;
      this.set({ state: "error" });
    } finally {
      this.running = false;
      const interval = normalizeIntervalMs(readMachineSetting<number>(this.cfg(), "intervalHours"));
      this.schedule(nextDelayMs(interval, this.failures, retryAfter));
    }
  }

  private async notify(c: Candidate, repo: string, token: string, current: string): Promise<void> {
    if (this.ctx.globalState.get<string>(SKIP_KEY) === c.version || this.notified === c.version) return;
    this.notified = c.version;
    const update = this.tr("ext.update.btnUpdate");
    const skip = this.tr("ext.update.btnSkip");
    const pick = await vscode.window.showInformationMessage(this.tr("ext.update.available", { version: c.version }), update, skip);
    if (pick === update) await this.install(c, repo, token, current);
    else if (pick === skip) await this.ctx.globalState.update(SKIP_KEY, c.version);
  }

  private async install(c: Candidate, repo: string, token: string, current: string): Promise<void> {
    try {
      await applyUpdate({
        fetch: fetch as unknown as Fetch,
        repo,
        token,
        candidate: c,
        current,
        save: async (name, data) => {
          const dir = this.ctx.globalStorageUri.fsPath;
          await mkdir(dir, { recursive: true });
          const path = join(dir, name);
          await writeFile(path, data);
          return path;
        },
        install: (path) =>
          Promise.resolve(vscode.commands.executeCommand("workbench.extensions.command.installFromVSIX", vscode.Uri.file(path))).then(() => undefined),
      });
    } catch (e) {
      this.failures++;
      this.set({ state: "error" });
      const reason = e instanceof UpdateError && e.status !== undefined ? describeUpdateError(this.lang(), { status: e.status, repo }) : e instanceof UpdateError && e.code ? describeUpdateError(this.lang(), { code: e.code, repo }) : e instanceof Error ? e.message : "unknown";
      void vscode.window.showWarningMessage(this.tr("ext.update.failed", { reason }));
      return;
    }
    this.installed = c.version;
    this.set({ state: "installed", version: c.version });
    // Never reload on our own: the user may have running work. Only on explicit click.
    const reload = this.tr("ext.update.btnReload");
    void vscode.window
      .showInformationMessage(this.tr("ext.update.installed", { version: c.version }), reload)
      .then((p) => (p === reload ? vscode.commands.executeCommand("workbench.action.reloadWindow") : undefined));
  }

  private async promptToken(): Promise<string | undefined> {
    return (await vscode.window.showInputBox({ prompt: this.tr("ext.token.prompt"), password: true, ignoreFocusOut: true }))?.trim() || undefined;
  }

  /** Command "Enable Auto-update": ensure a token, set mode=auto (Global), check now, report. */
  async enableAuto(): Promise<void> {
    const outcome = await enableAutoUpdate({
      getToken: () => this.token(),
      promptToken: () => this.promptToken(),
      storeToken: (v) => Promise.resolve(this.ctx.secrets.store(TOKEN_KEY, v)),
      setMode: async () => {
        this.skipConfigEvent = true;
        await this.cfg().update("mode", "auto", vscode.ConfigurationTarget.Global);
        this.skipConfigEvent = false;
      },
      checkNow: async () => {
        if (this.timer) clearTimeout(this.timer);
        await this.tick();
        return this.status.state;
      },
    });
    const key: StringKey =
      outcome === "no-token" ? "ext.auto.noToken" : outcome === "error" ? "ext.auto.error" : outcome === "available" ? "ext.auto.available" : "ext.auto.enabled";
    void vscode.window.showInformationMessage(this.tr(key, { version: this.status.version ?? "" }));
  }

  /** "Check now" from the Settings page. Mode off: no network, just tell the user. */
  async checkNow(): Promise<void> {
    if (normalizeMode(readMachineSetting<string>(this.cfg(), "mode")) === "off") {
      void vscode.window.showInformationMessage(this.tr("ext.update.off"));
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    await this.tick();
    const s = this.status;
    if (s.state === "error") {
      void vscode.window.showWarningMessage(describeUpdateError(this.lang(), s.error ?? { repo: "" }));
      return;
    }
    const key: StringKey | null = s.state === "no-token" ? "ext.auto.noToken" : s.state === "up-to-date" ? "ext.update.upToDate" : null;
    if (key) void vscode.window.showInformationMessage(this.tr(key));
  }

  /** Command "Disable Auto-update": mode=off (Global); stops any pending check. */
  async disableAuto(): Promise<void> {
    await this.cfg().update("mode", "off", vscode.ConfigurationTarget.Global);
    this.schedule(0);
    void vscode.window.showInformationMessage(this.tr("ext.auto.disabled"));
  }

  async setToken(): Promise<void> {
    const v = await vscode.window.showInputBox({ prompt: this.tr("ext.token.prompt"), password: true, ignoreFocusOut: true });
    if (v === undefined) return;
    if (v.trim()) {
      await this.ctx.secrets.store(TOKEN_KEY, v.trim());
      void vscode.window.showInformationMessage(this.tr("ext.token.saved"));
    } else {
      await this.ctx.secrets.delete(TOKEN_KEY);
      void vscode.window.showInformationMessage(this.tr("ext.token.cleared"));
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const s of this.subs) s.dispose();
  }
}

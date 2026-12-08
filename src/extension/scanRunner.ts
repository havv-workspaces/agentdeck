import { spawn } from "node:child_process";
import { constants as osConstants } from "node:os";
import * as path from "node:path";
import type { ScanResult, ScanState } from "../shared/protocol";
import type { FileSharedState } from "./sharedState";

// Host side of the folder scan: validates what the webview asks for, runs agentdeck-scan (argv array, no shell,
// fixed binary path, lowered priority, one scan per machine), and validates what it prints. vscode-free.

const MAX_PATH_LEN = 1024;
const MAX_OUTPUT_BYTES = 512 * 1024;
const MAX_LIST = 100;
const LOCK_TTL_MS = 15 * 60_000;
const SCAN_ARGS = ["--depth", "3", "--top", "30", "--max-seconds", "600"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Returns the normalised scan root, or null. Must be an absolute path with no "..", on a monitored drive. */
export function validateScanRoot(root: unknown, drives: string[], platform: NodeJS.Platform = process.platform): string | null {
  if (typeof root !== "string" || root.length === 0 || root.length > MAX_PATH_LEN || root.includes("\0")) return null;
  if (platform === "win32") {
    if (!/^[A-Za-z]:[\\/]/.test(root)) return null; // not UNC, not \\?\, not "C:" (current dir of the drive), not relative
    if (root.split(/[\\/]+/).includes("..")) return null;
    const norm = path.win32.normalize(root);
    const drive = norm.slice(0, 2).toUpperCase();
    if (!drives.some((d) => d.toUpperCase() === drive)) return null;
    let out = drive + norm.slice(2);
    if (out.length > 3) out = out.replace(/\\+$/, "");
    return out;
  }
  if (!root.startsWith("/") || root.split("/").includes("..")) return null;
  let norm = path.posix.normalize(root);
  if (norm.length > 1) norm = norm.replace(/\/+$/, "");
  const inDrive = drives.some((d) => norm === d || norm.startsWith(d.endsWith("/") ? d : `${d}/`));
  return inDrive ? norm : null;
}

/** Strict reader of the JSON printed by agentdeck-scan: schema 1 only, known fields only, bounded sizes. */
export function parseScanOutput(text: string): ScanResult | null {
  if (typeof text !== "string" || text.length > MAX_OUTPUT_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.schema !== 1) return null;
  const sk = raw.skipped;
  if (typeof raw.root !== "string" || raw.root.length > 4096) return null;
  if (!num(raw.totalBytes) || !num(raw.files) || !num(raw.dirs) || !num(raw.elapsedMs)) return null;
  if (!isObj(sk) || !num(sk.denied) || !num(sk.reparse) || !num(sk.cloud) || !num(sk.errors)) return null;
  if (typeof raw.truncated !== "boolean") return null;
  if (!Array.isArray(raw.children) || !Array.isArray(raw.largest) || raw.children.length > MAX_LIST || raw.largest.length > MAX_LIST) return null;
  const children: ScanResult["children"] = [];
  for (const c of raw.children) {
    if (!isObj(c) || typeof c.path !== "string" || c.path.length > 4096 || !num(c.bytes) || !num(c.files)) return null;
    children.push({ path: c.path, bytes: c.bytes, files: c.files });
  }
  const largest: ScanResult["largest"] = [];
  for (const c of raw.largest) {
    if (!isObj(c) || typeof c.path !== "string" || c.path.length > 4096 || !num(c.bytes)) return null;
    largest.push({ path: c.path, bytes: c.bytes });
  }
  return {
    schema: 1,
    root: raw.root,
    totalBytes: raw.totalBytes,
    files: raw.files,
    dirs: raw.dirs,
    skipped: { denied: sk.denied, reparse: sk.reparse, cloud: sk.cloud, errors: sk.errors },
    elapsedMs: raw.elapsedMs,
    truncated: raw.truncated,
    trimmed: raw.trimmed === true,
    children,
    largest,
  };
}

const key = (p: string, platform: NodeJS.Platform) => (platform === "win32" ? p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase() : p.replace(/\/+$/, ""));

/** Reveal in the OS file manager is only allowed for the scanned root and the paths of the last result. */
export function isRevealAllowed(p: string, last: ScanResult | null, platform: NodeJS.Platform = process.platform): boolean {
  if (!last || typeof p !== "string") return false;
  const want = key(p, platform);
  return [last.root, ...last.children.map((c) => c.path), ...last.largest.map((c) => c.path)].some((x) => key(x, platform) === want);
}

/** Bundled scanner for this machine, or null (only Windows x64 ships a binary) or when the file is not there. */
export function resolveScanBinary(extensionPath: string, platform: NodeJS.Platform, arch: string, exists: (p: string) => boolean): string | null {
  if (platform !== "win32" || arch !== "x64") return null;
  const p = path.win32.join(extensionPath, "bin", "agentdeck-scan-win32-x64.exe");
  return exists(p) ? p : null;
}

export type ScanMessage = { type: "scanStart"; root: string } | { type: "scanCancel" } | { type: "revealPath"; path: string };

export function parseScanMessage(raw: unknown): ScanMessage | null {
  if (!isObj(raw)) return null;
  if (raw.type === "scanCancel") return { type: "scanCancel" };
  if (raw.type === "scanStart" && typeof raw.root === "string" && raw.root.length <= MAX_PATH_LEN) return { type: "scanStart", root: raw.root };
  if (raw.type === "revealPath" && typeof raw.path === "string" && raw.path.length <= MAX_PATH_LEN) return { type: "revealPath", path: raw.path };
  return null;
}

export interface ScanChild {
  pid?: number;
  stdout: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  on(event: "close", cb: (code: number | null) => void): unknown;
  on(event: "error", cb: (e: Error) => void): unknown;
  kill(): boolean;
}
export type SpawnFn = (cmd: string, args: string[]) => ScanChild;

/** Production SpawnFn: no shell, no console window, stdin and stderr ignored. */
export const nodeSpawn: SpawnFn = (cmd, args) => {
  const c = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  return c as unknown as ScanChild;
};

export interface ScanRunnerDeps {
  /** absolute path of the binary, or null when this platform/build has none */
  binPath: string | null;
  platform: NodeJS.Platform;
  spawn: SpawnFn;
  setPriority(pid: number, priority: number): void;
  state: Pick<FileSharedState, "update">;
  /** identifies this window in the machine-wide scan lock */
  windowId: string;
  now(): number;
  drives(): string[];
  onState(s: ScanState): void;
  /** bytes used on the drive that holds `root` (to show next to the scanned total), or null */
  usedBytes(root: string): number | null;
}

export class ScanRunner {
  private child: ScanChild | null = null;
  private busy = false;
  private cancelled = false;
  private last: ScanResult | null = null;

  constructor(private readonly deps: ScanRunnerDeps) {}

  lastResult(): ScanResult | null {
    return this.last;
  }

  async start(rootInput: unknown): Promise<void> {
    const d = this.deps;
    if (this.busy) return;
    if (d.platform !== "win32") return d.onState({ status: "unavailable", reason: "platform" });
    if (!d.binPath) return d.onState({ status: "unavailable", reason: "missing" });
    const root = validateScanRoot(rootInput, d.drives(), d.platform);
    if (root === null) return d.onState({ status: "error", message: "invalid folder" });
    this.busy = true;
    this.cancelled = false;
    try {
      const now = d.now();
      const got = await d.state.update<boolean>((f) => {
        const l = f.scanLock;
        if (l && l.until > now && l.by !== d.windowId) return { next: f, result: false };
        return { next: { ...f, scanLock: { by: d.windowId, until: now + LOCK_TTL_MS } }, result: true };
      });
      if (!got) {
        this.busy = false;
        return d.onState({ status: "unavailable", reason: "busy" });
      }
      d.onState({ status: "running", root, startedAt: now });
      this.run(d.binPath, root);
    } catch {
      this.busy = false;
      d.onState({ status: "error", message: "could not start the scan" });
    }
  }

  private run(bin: string, root: string): void {
    const d = this.deps;
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = async (state: ScanState): Promise<void> => {
      if (settled) return;
      settled = true;
      this.child = null;
      await this.release();
      this.busy = false;
      d.onState(state);
    };
    let child: ScanChild;
    try {
      child = d.spawn(bin, ["--root", root, ...SCAN_ARGS]);
    } catch {
      void finish({ status: "error", message: "could not start the scanner" });
      return;
    }
    this.child = child;
    if (child.pid !== undefined) {
      try {
        d.setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // the child may already be gone; the scan still runs at normal CPU priority
      }
    }
    child.stdout.on("data", (chunk) => {
      if (settled) return;
      const b = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += b.length;
      if (size > MAX_OUTPUT_BYTES) {
        child.kill();
        void finish({ status: "error", message: "scanner output too large" });
        return;
      }
      chunks.push(b);
    });
    child.on("error", () => void finish({ status: "error", message: "could not run the scanner" }));
    child.on("close", (code) => {
      if (this.cancelled) return void finish({ status: "idle" });
      if (code !== 0) return void finish({ status: "error", message: `the scanner stopped with code ${code ?? "none"}` });
      const result = parseScanOutput(Buffer.concat(chunks).toString("utf8"));
      if (!result) return void finish({ status: "error", message: "the scanner printed something unreadable" });
      this.last = result;
      void finish({ status: "done", result, usedBytes: d.usedBytes(result.root) });
    });
  }

  private async release(): Promise<void> {
    const id = this.deps.windowId;
    try {
      await this.deps.state.update<void>((f) => {
        if (f.scanLock?.by !== id) return { next: f, result: undefined };
        const { scanLock: _drop, ...rest } = f;
        return { next: rest, result: undefined };
      });
    } catch {
      // the lock expires by itself
    }
  }

  cancel(): void {
    if (!this.child) return;
    this.cancelled = true;
    this.child.kill();
  }

  dispose(): void {
    this.cancel();
  }
}

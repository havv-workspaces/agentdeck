import { execFile } from "node:child_process";
import type { DiskInfo, ProcessGroup } from "../shared/protocol";
import type { Sample } from "./resourceWarning";

export type { DiskInfo, ProcessGroup };

// Samplers for the resource monitor: process list (names and RAM only, never command lines), fixed drives and
// RAM. Parsers are pure; commands run through an injected Exec (argv array, no shell) so everything is testable.

export type Exec = (cmd: string, args: string[], timeoutMs: number) => Promise<string>;
export type StatfsFn = (path: string) => Promise<{ bsize: number; blocks: number; bavail: number }>;

/** Production Exec: execFile with an argv array, no shell, no console window. Rejects on error or timeout. */
export const nodeExec: Exec = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" }, (err, stdout) =>
      err ? reject(err) : resolve(String(stdout)),
    );
  });

function group(items: { name: string; rssBytes: number }[]): ProcessGroup[] {
  const map = new Map<string, ProcessGroup>();
  for (const it of items) {
    const key = it.name.toLowerCase();
    const g = map.get(key);
    if (g) {
      g.count += 1;
      g.rssBytes += it.rssBytes;
    } else map.set(key, { name: it.name, count: 1, rssBytes: it.rssBytes });
  }
  return [...map.values()].sort((a, b) => b.rssBytes - a.rssBytes);
}

/** `tasklist /FO CSV /NH`: field 0 = image name, field 4 = memory ("12,345 K", "12.345 K", NBSP...). Only digits are read. */
export function parseTasklistCsv(text: string): ProcessGroup[] {
  const items: { name: string; rssBytes: number }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('"') || !line.endsWith('"')) continue;
    const f = line.slice(1, -1).split('","');
    if (f.length < 5) continue;
    const digits = f[4]!.replace(/\D/g, "");
    if (!digits || !f[0]) continue;
    items.push({ name: f[0], rssBytes: Number(digits) * 1024 });
  }
  return group(items);
}

/** `ps -A -o comm=,rss=`: "<command> <rss KiB>". */
export function parsePsOutput(text: string): ProcessGroup[] {
  const items: { name: string; rssBytes: number }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^(.+?)\s+(\d+)$/.exec(raw.trim());
    if (!m) continue;
    const name = m[1]!.split(/[\\/]/).pop()!;
    if (name) items.push({ name, rssBytes: Number(m[2]) * 1024 });
  }
  return group(items);
}

export function topProcesses(groups: ProcessGroup[], n: number): ProcessGroup[] {
  return groups.slice(0, n);
}

/** %SystemRoot%\System32, or C:\Windows\System32 when SystemRoot is missing or not an absolute drive path. System tools are
 *  started by absolute path: on Windows a bare name is looked up in the working directory first, where a cloned repo could plant one. */
export function windowsSystem32(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot;
  const base = typeof root === "string" && /^[A-Za-z]:\\/.test(root) ? root.replace(/\\+$/, "") : "C:\\Windows";
  return `${base}\\System32`;
}

/** null when the command fails; an empty list when it prints nothing usable. */
export async function listProcesses(exec: Exec, platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env): Promise<ProcessGroup[] | null> {
  try {
    if (platform === "win32") return parseTasklistCsv(await exec(`${windowsSystem32(env)}\\tasklist.exe`,["/FO", "CSV", "/NH"], 10_000));
    return parsePsOutput(await exec("/bin/ps", ["-A", "-o", "comm=,rss="], 10_000));
  } catch {
    return null;
  }
}

/** A bare "C:" means the current directory of drive C on Windows, so it is addressed as its root. */
export async function readDisk(mount: string, statfs: StatfsFn): Promise<DiskInfo | null> {
  try {
    const path = /^[A-Za-z]:$/.test(mount) ? `${mount}\\` : mount;
    const s = await statfs(path);
    if (!(s.blocks > 0)) return null;
    return {
      mount,
      label: mount,
      totalBytes: s.blocks * s.bsize,
      freeBytes: s.bavail * s.bsize,
      usedPercent: ((s.blocks - s.bavail) / s.blocks) * 100,
    };
  } catch {
    return null;
  }
}

export function ramSample(total: number, free: number): Sample {
  return { id: "ram", kind: "ram", label: "RAM", usedPercent: total > 0 ? ((total - free) / total) * 100 : 0 };
}

export function diskSamples(disks: DiskInfo[]): Sample[] {
  return disks.map((d) => ({ id: `disk:${d.mount}`, kind: "disk", label: d.label, usedPercent: d.usedPercent }));
}

export function parseDriveList(text: string): string[] {
  const out = new Set<string>();
  for (const l of text.split(/\r?\n/)) {
    const t = l.trim();
    if (/^[A-Za-z]:$/.test(t)) out.add(t.toUpperCase());
  }
  return [...out];
}

const DRIVE_TTL_MS = 10 * 60_000;
const DRIVE_FAIL_TTL_MS = DRIVE_TTL_MS; // a failing PowerShell (blocked by policy, hung) is not retried more often than a working one
const PS_COMMAND = "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID }";

/** Fixed drives. Windows: one PowerShell call, cached 10 minutes (1 minute after a failure, which falls back). */
export class DriveLister {
  private cache: { at: number; ttl: number; value: { drives: string[]; complete: boolean } } | undefined;

  constructor(
    private readonly exec: Exec,
    private readonly fallback: () => string[],
    private readonly now: () => number,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  async list(): Promise<{ drives: string[]; complete: boolean }> {
    if (this.platform !== "win32") return { drives: ["/"], complete: true };
    const t = this.now();
    if (this.cache && t - this.cache.at < this.cache.ttl) return this.cache.value;
    let value: { drives: string[]; complete: boolean };
    let ttl = DRIVE_TTL_MS;
    try {
      const drives = parseDriveList(await this.exec(`${windowsSystem32(this.env)}\\WindowsPowerShell\\v1.0\\powershell.exe`,["-NoProfile", "-NonInteractive", "-Command", PS_COMMAND], 15_000));
      if (drives.length === 0) throw new Error("no drives");
      value = { drives, complete: true };
    } catch {
      value = { drives: this.fallback(), complete: false };
      ttl = DRIVE_FAIL_TTL_MS;
    }
    this.cache = { at: t, ttl, value };
    return value;
  }
}

/** Heaviest processes, refreshed at most once per ttl. get() never waits (the dashboard must not block on tasklist). */
export class TopProcessesCache {
  private value: ProcessGroup[] | null = null;
  private at = Number.NEGATIVE_INFINITY;
  private inflight: Promise<ProcessGroup[] | null> | undefined;

  constructor(
    private readonly list: () => Promise<ProcessGroup[] | null>,
    private readonly now: () => number,
    private readonly ttlMs = 15_000,
    private readonly n = 5,
  ) {}

  get(): ProcessGroup[] | null {
    return this.value;
  }

  refresh(): Promise<ProcessGroup[] | null> {
    if (this.inflight) return this.inflight;
    if (this.now() - this.at < this.ttlMs) return Promise.resolve(this.value);
    this.inflight = this.list()
      .then((all) => {
        this.value = all ? topProcesses(all, this.n) : null;
        this.at = this.now();
        return this.value;
      })
      .finally(() => {
        this.inflight = undefined;
      });
    return this.inflight;
  }
}

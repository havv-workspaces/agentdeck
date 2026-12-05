import { createHash } from "node:crypto";

// Self-update core: no vscode import, all I/O injected, so it is testable without network.
// Only talks to api.github.com for the configured repo. Sends Authorization + a generic User-Agent,
// nothing about sessions/costs/the user. Error messages never contain the token or response bodies.

export type UpdateMode = "off" | "notify" | "auto";

export interface ReleaseAsset {
  id: number;
  name: string;
  size: number;
  digest?: string;
}
export interface Release {
  tag: string;
  prerelease: boolean;
  assets: ReleaseAsset[];
}

export const USER_AGENT = "agentdeck-updater";
export const DEFAULT_REPO = "havv-workspaces/agentdeck";
export const MAX_VSIX_BYTES = 100 * 1024 * 1024;
const API = "https://api.github.com";
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VSIX_RE = /^agentdeck-(\d+\.\d+\.\d+)\.vsix$/;

export type Version = [number, number, number];

/** "v1.2.3" / "1.2.3" -> tuple; anything else (pre-release suffixes included) -> null. */
export function parseVersion(s: string): Version | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(s.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

export const isNewer = (candidate: string, current: string): boolean => {
  const c = parseVersion(candidate);
  const k = parseVersion(current);
  return !!c && !!k && compareVersions(c, k) > 0;
};

export interface Candidate {
  version: string;
  vsix: ReleaseAsset;
  sha256Asset?: ReleaseAsset;
}

/** Picks agentdeck-x.y.z.vsix whose version equals the tag; also a sidecar checksum file if present. */
export function pickAsset(rel: Release): Candidate | null {
  if (rel.prerelease) return null;
  const tag = parseVersion(rel.tag);
  if (!tag) return null;
  const version = tag.join(".");
  const vsix = rel.assets.find((a) => VSIX_RE.exec(a.name)?.[1] === version);
  if (!vsix) return null;
  const sha256Asset = rel.assets.find((a) => a.name === `${vsix.name}.sha256` || a.name === "SHA256SUMS");
  return { version, vsix, ...(sha256Asset ? { sha256Asset } : {}) };
}

export type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<FetchResponse>;
export interface FetchResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export class UpdateError extends Error {
  constructor(
    message: string,
    /** ms to wait before retrying when the server told us (rate limit) */
    readonly retryAfterMs?: number,
    /** HTTP status when the failure came from GitHub */
    readonly status?: number,
    /** stable code the UI maps to a localized message */
    readonly code?: "no-checksum",
  ) {
    super(message);
  }
}

const headers = (token: string, accept: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: accept,
  "User-Agent": USER_AGENT,
  "X-GitHub-Api-Version": "2022-11-28",
});

function httpError(what: string, r: FetchResponse, now: number): UpdateError {
  let wait: number | undefined;
  if (r.status === 403 || r.status === 429) {
    const ra = Number(r.headers.get("retry-after"));
    const reset = Number(r.headers.get("x-ratelimit-reset"));
    if (Number.isFinite(ra) && ra > 0) wait = ra * 1000;
    else if (r.headers.get("x-ratelimit-remaining") === "0" && Number.isFinite(reset) && reset > 0)
      wait = Math.max(0, reset * 1000 - now);
  }
  return new UpdateError(`${what} failed: HTTP ${r.status}`, wait, r.status);
}

export function validRepo(repo: string): boolean {
  return REPO_RE.test(repo);
}

export async function fetchLatest(fetch: Fetch, repo: string, token: string, now = Date.now()): Promise<Release> {
  if (!validRepo(repo)) throw new UpdateError("invalid update repo setting");
  let r: FetchResponse;
  try {
    r = await fetch(`${API}/repos/${repo}/releases/latest`, { headers: headers(token, "application/vnd.github+json") });
  } catch {
    throw new UpdateError("network error while checking for updates");
  }
  if (!r.ok) throw httpError("release check", r, now);
  const j = (await r.json()) as Record<string, unknown> | null;
  const assets = Array.isArray(j?.assets) ? (j!.assets as Record<string, unknown>[]) : [];
  return {
    tag: typeof j?.tag_name === "string" ? j.tag_name : "",
    prerelease: j?.prerelease === true || j?.draft === true,
    assets: assets.flatMap((a) =>
      typeof a?.id === "number" && typeof a?.name === "string" && typeof a?.size === "number"
        ? [{ id: a.id, name: a.name, size: a.size, ...(typeof a.digest === "string" ? { digest: a.digest } : {}) }]
        : [],
    ),
  };
}

async function getAsset(fetch: Fetch, repo: string, token: string, a: ReleaseAsset, now: number): Promise<Buffer> {
  let r: FetchResponse;
  try {
    r = await fetch(`${API}/repos/${repo}/releases/assets/${a.id}`, { headers: headers(token, "application/octet-stream") });
  } catch {
    throw new UpdateError("network error while downloading update");
  }
  if (!r.ok) throw httpError("download", r, now);
  return Buffer.from(await r.arrayBuffer());
}

const HEX64 = /\b[0-9a-f]{64}\b/i;

/** Expected sha256 from the asset digest ("sha256:<hex>") or from a sidecar file; null when none (caller must refuse). */
async function expectedSha(fetch: Fetch, repo: string, token: string, c: Candidate, now: number): Promise<string | null> {
  const d = /^sha256:([0-9a-f]{64})$/i.exec(c.vsix.digest ?? "");
  if (d) return d[1]!.toLowerCase();
  if (!c.sha256Asset) return null;
  const text = (await getAsset(fetch, repo, token, c.sha256Asset, now)).toString("utf8");
  // "<hex>  agentdeck-x.y.z.vsix" lines (SHA256SUMS) or a bare hash
  for (const line of text.split(/\r?\n/)) {
    const m = HEX64.exec(line);
    if (m && (!line.includes(".vsix") || line.includes(c.vsix.name))) return m[0].toLowerCase();
  }
  throw new UpdateError("checksum file has no usable hash");
}

/** Downloads and verifies the vsix (length, size cap, SHA256 required). Fails closed when no checksum is published. */
export async function downloadVerified(fetch: Fetch, repo: string, token: string, c: Candidate, now = Date.now()): Promise<Buffer> {
  if (c.vsix.size <= 0 || c.vsix.size > MAX_VSIX_BYTES) throw new UpdateError("update asset has an invalid size");
  const want = await expectedSha(fetch, repo, token, c, now);
  if (!want) throw new UpdateError("release publishes no checksum, update refused", undefined, undefined, "no-checksum");
  const buf = await getAsset(fetch, repo, token, c.vsix, now);
  if (buf.length !== c.vsix.size) throw new UpdateError("downloaded size does not match the release asset");
  if (createHash("sha256").update(buf).digest("hex") !== want) throw new UpdateError("SHA256 mismatch, update discarded");
  return buf;
}

export type CheckResult =
  | { kind: "no-token" }
  | { kind: "up-to-date" }
  | { kind: "available"; candidate: Candidate }
  | { kind: "error"; message: string; retryAfterMs?: number; status?: number };

/** One check. Never throws. No token -> no request at all. Never offers an older/equal version. */
export async function checkForUpdate(d: { fetch: Fetch; repo: string; token: string | undefined; current: string; now?: number }): Promise<CheckResult> {
  if (!d.token) return { kind: "no-token" };
  try {
    const rel = await fetchLatest(d.fetch, d.repo, d.token, d.now);
    const c = pickAsset(rel);
    if (!c || !isNewer(c.version, d.current)) return { kind: "up-to-date" };
    return { kind: "available", candidate: c };
  } catch (e) {
    return { kind: "error", message: e instanceof UpdateError ? e.message : "update check failed", ...(e instanceof UpdateError && e.retryAfterMs !== undefined ? { retryAfterMs: e.retryAfterMs } : {}), ...(e instanceof UpdateError && e.status !== undefined ? { status: e.status } : {}) };
  }
}

/** Entry used by the scheduler: mode "off" returns without touching the network. */
export async function runCheck(d: { mode: UpdateMode; fetch: Fetch; repo: string; token: string | undefined; current: string }): Promise<CheckResult | { kind: "off" }> {
  if (d.mode === "off") return { kind: "off" };
  return checkForUpdate(d);
}

/** Download + verify + save + install. Throws UpdateError with token-free messages. */
export async function applyUpdate(d: {
  fetch: Fetch;
  repo: string;
  token: string;
  candidate: Candidate;
  current: string;
  save: (fileName: string, data: Buffer) => Promise<string>;
  install: (path: string) => Promise<void>;
}): Promise<void> {
  if (!isNewer(d.candidate.version, d.current)) throw new UpdateError("refusing to install a non-newer version");
  const buf = await downloadVerified(d.fetch, d.repo, d.token, d.candidate);
  const path = await d.save(d.candidate.vsix.name, buf);
  try {
    await d.install(path);
  } catch {
    throw new UpdateError("installing the update failed");
  }
}

const MIN_BACKOFF = 5 * 60_000;
const MAX_BACKOFF = 6 * 3_600_000;

/** Delay before the next check: normal interval after success; exponential backoff after failures. */
export function nextDelayMs(intervalMs: number, failures: number, retryAfterMs?: number): number {
  if (failures <= 0) return intervalMs;
  const backoff = Math.min(MAX_BACKOFF, MIN_BACKOFF * 2 ** (failures - 1));
  return Math.max(backoff, retryAfterMs ?? 0, 0);
}

export function normalizeMode(v: unknown): UpdateMode {
  return v === "notify" || v === "auto" ? v : "off";
}
export function normalizeIntervalMs(hours: unknown): number {
  const h = typeof hours === "number" && Number.isFinite(hours) ? hours : 24;
  return Math.max(1, Math.min(24 * 30, h)) * 3_600_000;
}

export type EnableOutcome = "up-to-date" | "available" | "no-token" | "error";

/**
 * Flow behind the "Enable Auto-update" command/button. Pure: all effects are injected.
 * No token (stored or env) -> ask once; cancel/blank -> nothing is changed (mode stays as is).
 * The token goes only to storeToken; this function never returns or logs it.
 */
export async function enableAutoUpdate(d: {
  getToken: () => Promise<string | undefined>;
  promptToken: () => Promise<string | undefined>;
  storeToken: (token: string) => Promise<void>;
  setMode: (mode: "auto") => Promise<void>;
  checkNow: () => Promise<"up-to-date" | "available" | "no-token" | "error" | "off" | "installed">;
}): Promise<EnableOutcome> {
  if (!(await d.getToken())) {
    const entered = (await d.promptToken())?.trim();
    if (!entered) return "no-token";
    await d.storeToken(entered);
  }
  await d.setMode("auto");
  const s = await d.checkNow();
  return s === "available" || s === "installed" ? "available" : s === "error" ? "error" : s === "no-token" ? "no-token" : "up-to-date";
}

import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { describeUpdateError } from "../src/i18n/updateError";
import {
  type Fetch,
  type FetchResponse,
  UpdateError,
  applyUpdate,
  checkForUpdate,
  enableAutoUpdate,
  compareVersions,
  fetchLatest,
  isNewer,
  nextDelayMs,
  normalizeIntervalMs,
  normalizeMode,
  parseVersion,
  pickAsset,
  runCheck,
} from "../src/extension/updater/core";

const TOKEN = "ghp_SECRET_TOKEN_123";
const repo = "havv-workspaces/agentdeck";
const bytes = Buffer.from("fake-vsix-bytes");
const sha = createHash("sha256").update(bytes).digest("hex");

type FetchMock = ReturnType<typeof vi.fn<Fetch>>;

const res = (status: number, body: unknown, headers: Record<string, string> = {}): FetchResponse => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (n) => headers[n.toLowerCase()] ?? null },
  json: async () => body,
  text: async () => (Buffer.isBuffer(body) ? body.toString("utf8") : String(body)),
  arrayBuffer: async () => {
    const b = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  },
});

const release = (tag: string, extra: object = {}) => ({
  tag_name: tag,
  prerelease: false,
  assets: [
    { id: 11, name: `agentdeck-${tag.replace(/^v/, "")}.vsix`, size: bytes.length, ...extra },
    { id: 12, name: "notes.txt", size: 5 },
  ],
});

describe("semver", () => {
  it("parses and compares", () => {
    expect(parseVersion("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersion("1.2")).toBeNull();
    expect(parseVersion("1.2.3-beta")).toBeNull();
    expect(compareVersions([1, 10, 0], [1, 9, 9])).toBe(1);
    expect(isNewer("v0.2.0", "0.1.0")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("0.0.9", "0.1.0")).toBe(false); // never downgrade
    expect(isNewer("garbage", "0.1.0")).toBe(false);
  });
});

describe("pickAsset", () => {
  it("picks agentdeck-x.y.z.vsix matching the tag, skips prereleases and mismatches", () => {
    const c = pickAsset({
      tag: "v0.2.0",
      prerelease: false,
      assets: [
        { id: 1, name: "other.vsix", size: 1 },
        { id: 2, name: "agentdeck-0.2.0.vsix", size: 9 },
        { id: 3, name: "agentdeck-0.2.0.vsix.sha256", size: 70 },
      ],
    });
    expect(c?.vsix.id).toBe(2);
    expect(c?.sha256Asset?.id).toBe(3);
    expect(pickAsset({ tag: "v0.2.0", prerelease: true, assets: [{ id: 2, name: "agentdeck-0.2.0.vsix", size: 9 }] })).toBeNull();
    expect(pickAsset({ tag: "v0.3.0", prerelease: false, assets: [{ id: 2, name: "agentdeck-0.2.0.vsix", size: 9 }] })).toBeNull();
  });
});

describe("check", () => {
  it("mode off never calls fetch", async () => {
    const f = vi.fn<Fetch>();
    expect(await runCheck({ mode: "off", fetch: f, repo, token: TOKEN, current: "0.1.0" })).toEqual({ kind: "off" });
    expect(f).not.toHaveBeenCalled();
  });

  it("no token means no request at all", async () => {
    const f = vi.fn<Fetch>();
    expect(await checkForUpdate({ fetch: f, repo, token: undefined, current: "0.1.0" })).toEqual({ kind: "no-token" });
    expect(f).not.toHaveBeenCalled();
  });

  it("offers a newer release, not an equal or older one; sends only Authorization + generic UA", async () => {
    const f = vi.fn<Fetch>(async () => res(200, release("v0.2.0")));
    const r = await checkForUpdate({ fetch: f, repo, token: TOKEN, current: "0.1.0" });
    expect(r.kind).toBe("available");
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(`https://api.github.com/repos/${repo}/releases/latest`);
    expect(Object.keys(init.headers).sort()).toEqual(["Accept", "Authorization", "User-Agent", "X-GitHub-Api-Version"]);
    expect(init.headers["User-Agent"]).toBe("agentdeck-updater");
    expect((await checkForUpdate({ fetch: f, repo, token: TOKEN, current: "0.2.0" })).kind).toBe("up-to-date");
    expect((await checkForUpdate({ fetch: f, repo, token: TOKEN, current: "0.3.0" })).kind).toBe("up-to-date");
  });

  it("rejects a malformed repo setting without any request", async () => {
    const f = vi.fn<Fetch>();
    const r = await checkForUpdate({ fetch: f, repo: "evil.com/x/../y", token: TOKEN, current: "0.1.0" });
    expect(r.kind).toBe("error");
    expect(f).not.toHaveBeenCalled();
  });

  it("errors never contain the token; rate limit sets retryAfter", async () => {
    const boom: Fetch = async () => {
      throw new Error(`connect failed using ${TOKEN}`);
    };
    const e1 = await checkForUpdate({ fetch: boom, repo, token: TOKEN, current: "0.1.0" });
    expect(e1.kind).toBe("error");
    expect(JSON.stringify(e1)).not.toContain(TOKEN);
    const limited: Fetch = async () =>
      res(403, {}, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600) });
    const e2 = await checkForUpdate({ fetch: limited, repo, token: TOKEN, current: "0.1.0" });
    expect(e2.kind).toBe("error");
    expect(JSON.stringify(e2)).not.toContain(TOKEN);
    expect(e2.kind === "error" ? (e2.retryAfterMs ?? 0) : 0).toBeGreaterThan(500_000);
    const e3 = await checkForUpdate({ fetch: async () => res(401, { message: TOKEN }), repo, token: TOKEN, current: "0.1.0" });
    expect(JSON.stringify(e3)).not.toContain(TOKEN);
  });
});

describe("backoff", () => {
  it("normal interval on success, exponential and capped after failures, honors retry-after", () => {
    const day = normalizeIntervalMs(24);
    expect(nextDelayMs(day, 0)).toBe(day);
    expect(nextDelayMs(day, 1)).toBe(5 * 60_000);
    expect(nextDelayMs(day, 2)).toBe(10 * 60_000);
    expect(nextDelayMs(day, 30)).toBe(6 * 3_600_000);
    expect(nextDelayMs(day, 1, 3_600_000)).toBe(3_600_000);
    expect(normalizeIntervalMs("x")).toBe(day);
    expect(normalizeMode("auto")).toBe("auto");
    expect(normalizeMode("weird")).toBe("off");
  });
});

describe("applyUpdate", () => {
  const setup = (over: { body?: Buffer; digest?: string; size?: number } = {}) => {
    const rel = release("v0.2.0", { ...(over.digest ? { digest: over.digest } : {}), size: over.size ?? bytes.length });
    const fetch: FetchMock = vi.fn<Fetch>(async (url) => {
      if (url.endsWith("/releases/latest")) return res(200, rel);
      if (url.endsWith("/assets/11")) return res(200, over.body ?? bytes);
      return res(404, {});
    });
    const save = vi.fn(async (name: string, _data: Buffer) => `/store/${name}`);
    const install = vi.fn(async (_path: string) => {});
    return { fetch, save, install };
  };
  const run = async (s: ReturnType<typeof setup>, current = "0.1.0") => {
    const r = await checkForUpdate({ fetch: s.fetch, repo, token: TOKEN, current });
    if (r.kind !== "available") throw new Error("expected available");
    return applyUpdate({ fetch: s.fetch, repo, token: TOKEN, candidate: r.candidate, current, save: s.save, install: s.install });
  };

  it("downloads via the assets endpoint with octet-stream, verifies digest, saves, installs", async () => {
    const s = setup({ digest: `sha256:${sha}` });
    await run(s);
    const call = s.fetch.mock.calls.find((c) => c[0].endsWith("/assets/11"))!;
    expect(call[0]).toBe(`https://api.github.com/repos/${repo}/releases/assets/11`);
    expect(call[1].headers.Accept).toBe("application/octet-stream");
    expect(s.save).toHaveBeenCalledWith("agentdeck-0.2.0.vsix", expect.any(Buffer));
    expect(s.install).toHaveBeenCalledWith("/store/agentdeck-0.2.0.vsix");
  });

  it("fails closed without any checksum: nothing saved or installed, coded error", async () => {
    const s = setup();
    const err = (await run(s).catch((e: unknown) => e)) as UpdateError;
    expect(err).toBeInstanceOf(UpdateError);
    expect(err.code).toBe("no-checksum");
    expect(err.message).not.toContain(TOKEN);
    expect(s.save).not.toHaveBeenCalled();
    expect(s.install).not.toHaveBeenCalled();
    expect(describeUpdateError("en", { code: err.code, repo })).toMatch(/no SHA-256/);
    expect(describeUpdateError("vi", { code: err.code, repo })).toMatch(/SHA-256/);
  });

  it("rejects digest mismatch and size mismatch; installs nothing", async () => {
    const bad = setup({ digest: `sha256:${"0".repeat(64)}` });
    await expect(run(bad)).rejects.toThrow(/SHA256/);
    expect(bad.install).not.toHaveBeenCalled();
    const sz = setup({ body: Buffer.from("short"), digest: `sha256:${sha}` });
    await expect(run(sz)).rejects.toThrow(/size/);
    expect(sz.install).not.toHaveBeenCalled();
    const huge = setup({ size: 200 * 1024 * 1024 });
    await expect(run(huge)).rejects.toThrow(/size/);
  });

  it("verifies against a sidecar checksum file", async () => {
    const rel = {
      tag_name: "v0.2.0",
      prerelease: false,
      assets: [
        { id: 11, name: "agentdeck-0.2.0.vsix", size: bytes.length },
        { id: 13, name: "agentdeck-0.2.0.vsix.sha256", size: 80 },
      ],
    };
    const mk = (hash: string) =>
      vi.fn<Fetch>(async (url) =>
        url.endsWith("/releases/latest")
          ? res(200, rel)
          : url.endsWith("/assets/13")
            ? res(200, Buffer.from(`${hash}  agentdeck-0.2.0.vsix\n`))
            : res(200, bytes),
      );
    const install = vi.fn(async (_p: string) => {});
    for (const [hash, ok] of [[sha, true], ["f".repeat(64), false]] as const) {
      const fetch = mk(hash);
      const r = await checkForUpdate({ fetch, repo, token: TOKEN, current: "0.1.0" });
      if (r.kind !== "available") throw new Error("x");
      const p = applyUpdate({ fetch, repo, token: TOKEN, candidate: r.candidate, current: "0.1.0", save: async (n) => n, install });
      if (ok) await p;
      else await expect(p).rejects.toThrow(/SHA256/);
    }
    expect(install).toHaveBeenCalledTimes(1);
  });

  it("refuses a non-newer candidate even if called directly", async () => {
    const s = setup();
    const r = await checkForUpdate({ fetch: s.fetch, repo, token: TOKEN, current: "0.1.0" });
    if (r.kind !== "available") throw new Error("x");
    await expect(
      applyUpdate({ fetch: s.fetch, repo, token: TOKEN, candidate: r.candidate, current: "0.2.0", save: s.save, install: s.install }),
    ).rejects.toThrow();
    expect(s.install).not.toHaveBeenCalled();
  });

  it("install failure is reported without leaking the token", async () => {
    const s = setup();
    s.install.mockRejectedValue(new Error(`boom ${TOKEN}`));
    const err = await run(s).catch((e: Error) => e);
    expect((err as Error).message).not.toContain(TOKEN);
  });
});

describe("fetchLatest", () => {
  it("tolerates odd payloads", async () => {
    const r = await fetchLatest(async () => res(200, { tag_name: 5, assets: [{ id: "x" }, null] }), repo, TOKEN);
    expect(r).toEqual({ tag: "", prerelease: false, assets: [] });
  });
});

describe("enableAutoUpdate (button / command flow)", () => {
  const mk = (over: { token?: string; entered?: string | undefined; state?: "up-to-date" | "available" | "error" | "no-token" } = {}) => {
    const setMode = vi.fn(async (_m: "auto") => {});
    const storeToken = vi.fn(async (_t: string) => {});
    const promptToken = vi.fn(async () => ("entered" in over ? over.entered : TOKEN));
    const checkNow = vi.fn(async () => over.state ?? "up-to-date");
    const getToken = vi.fn(async () => over.token);
    return { setMode, storeToken, promptToken, checkNow, getToken };
  };

  it("with an existing token: no prompt, sets mode auto, checks now", async () => {
    const d = mk({ token: TOKEN });
    expect(await enableAutoUpdate(d)).toBe("up-to-date");
    expect(d.promptToken).not.toHaveBeenCalled();
    expect(d.storeToken).not.toHaveBeenCalled();
    expect(d.setMode).toHaveBeenCalledWith("auto");
    expect(d.checkNow).toHaveBeenCalledTimes(1);
  });

  it("without a token: prompts, stores it, then enables", async () => {
    const d = mk({ entered: `  ${TOKEN} ` });
    expect(await enableAutoUpdate(d)).toBe("up-to-date");
    expect(d.storeToken).toHaveBeenCalledWith(TOKEN);
    expect(d.setMode).toHaveBeenCalledWith("auto");
  });

  it("user cancels or enters nothing: mode is NOT enabled, no check", async () => {
    for (const entered of [undefined, "", "   "]) {
      const d = mk({ entered });
      expect(await enableAutoUpdate(d)).toBe("no-token");
      expect(d.setMode).not.toHaveBeenCalled();
      expect(d.storeToken).not.toHaveBeenCalled();
      expect(d.checkNow).not.toHaveBeenCalled();
    }
  });

  it("maps check results and never exposes the token in the outcome or setMode args", async () => {
    const outcomes: string[] = [];
    for (const state of ["available", "error", "no-token", "up-to-date"] as const) {
      const d = mk({ token: TOKEN, state });
      outcomes.push(await enableAutoUpdate(d));
      expect(JSON.stringify(d.setMode.mock.calls)).not.toContain(TOKEN);
    }
    expect(outcomes).toEqual(["available", "error", "no-token", "up-to-date"]);
    expect(JSON.stringify(outcomes)).not.toContain(TOKEN);
  });
});

describe("update error messages", () => {
  const SECRET = "ghp_SECRET_TOKEN_123";
  const withStatus = async (status: number, headers: Record<string, string> = {}) =>
    checkForUpdate({ fetch: async () => res(status, { message: SECRET }, headers), repo, token: SECRET, current: "0.1.0" });

  it("HTTP status travels with the error result", async () => {
    for (const s of [404, 401, 403, 500]) {
      const r = await withStatus(s);
      expect(r.kind === "error" && r.status).toBe(s);
      expect(JSON.stringify(r)).not.toContain(SECRET);
    }
  });

  it("maps 404/401/403/network/other to guidance in both languages, without secrets", async () => {
    const e404 = describeUpdateError("en", { status: 404, repo });
    expect(e404).toContain(`repo ${repo} (HTTP 404)`);
    expect(e404).toMatch(/Resource owner/);
    expect(e404).toMatch(/Contents: Read-only/);
    const v404 = describeUpdateError("vi", { status: 404, repo });
    expect(v404).toContain(`repo ${repo} (HTTP 404)`);
    expect(v404).toMatch(/Resource owner/);
    expect(v404).toMatch(/tổ chức/);
    expect(describeUpdateError("en", { status: 401, repo })).toMatch(/401.*wrong or expired/);
    expect(describeUpdateError("vi", { status: 401, repo })).toMatch(/401.*sai hoặc hết hạn/);
    expect(describeUpdateError("en", { status: 403, repo })).toMatch(/403.*rate limit.*organization policy/);
    expect(describeUpdateError("en", { status: 403, repo, retryMin: 12 })).toContain("12 min");
    expect(describeUpdateError("vi", { status: 403, repo, retryMin: 12 })).toContain("12 phút");
    expect(describeUpdateError("en", { repo })).toMatch(/Network error/);
    expect(describeUpdateError("vi", { status: 500, repo })).toContain("HTTP 500");
    for (const lang of ["vi", "en"] as const)
      for (const status of [undefined, 404, 401, 403, 500]) expect(describeUpdateError(lang, { status, repo })).not.toMatch(/ghp_|Bearer/);
  });

  it("rate limit hint reaches the message", async () => {
    const r = await withStatus(403, { "retry-after": "600" });
    const min = r.kind === "error" && r.retryAfterMs ? Math.ceil(r.retryAfterMs / 60000) : 0;
    expect(min).toBe(10);
    expect(describeUpdateError("en", { status: 403, repo, retryMin: min })).toContain("10 min");
  });
});

import { statSync } from "node:fs";
import { mkdir, utimes } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FileSharedState, type SharedFile } from "../src/extension/sharedState";
import { tmpDir } from "./helpers";

const entry = { level: "warn" as const, percent: 80, at: 1, ignored: false };
const read = (s: FileSharedState) => s.update<SharedFile>((f) => ({ next: f, result: f }));

describe("FileSharedState", () => {
  it("starts empty and persists what update writes", async () => {
    const dir = await tmpDir();
    const s = new FileSharedState(dir, Date.now);
    expect(await read(s)).toEqual({ warn: {} });
    await s.update((f) => ({ next: { ...f, warn: { ram: entry } }, result: undefined }));
    expect((await read(new FileSharedState(dir, Date.now))).warn).toEqual({ ram: entry });
  });

  it("20 parallel updates from two instances on one directory lose none", async () => {
    const dir = await tmpDir();
    const a = new FileSharedState(dir, Date.now);
    const b = new FileSharedState(dir, Date.now);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? a : b).update((f) => ({ next: { ...f, warn: { ...f.warn, [`k${i}`]: entry } }, result: undefined })),
      ),
    );
    expect(Object.keys((await read(a)).warn)).toHaveLength(20);
  });

  it("treats a corrupted file as empty", async () => {
    const dir = await tmpDir();
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(dir, "state.json"), "{not json");
    expect(await read(new FileSharedState(dir, Date.now))).toEqual({ warn: {} });
  });

  it("takes over a stale lock (older than 10 s)", async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, "lock"));
    const old = new Date(Date.now() - 20_000);
    await utimes(join(dir, "lock"), old, old);
    const s = new FileSharedState(dir, Date.now);
    await s.update((f) => ({ next: { ...f, warn: { ram: entry } }, result: undefined }));
    expect((await read(s)).warn).toEqual({ ram: entry });
  });

  it("still returns the callback result when the lock is held (warnings are never blocked)", async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, "lock")); // fresh lock that never goes away
    const s = new FileSharedState(dir, Date.now);
    const started = Date.now();
    const r = await s.update((f) => ({ next: { ...f, warn: { ...f.warn, ram: entry } }, result: 42 }));
    expect(r).toBe(42);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("an update that changes nothing takes no lock and does not rewrite the file", async () => {
    const dir = await tmpDir();
    const s = new FileSharedState(dir, Date.now);
    await s.update((f) => ({ next: { ...f, warn: { ram: entry } }, result: undefined }));
    const old = new Date(2020, 0, 1);
    await utimes(join(dir, "state.json"), old, old);
    await mkdir(join(dir, "lock")); // held: an unchanged update must not even look at it
    const t0 = Date.now();
    const r = await s.update((f) => ({ next: f, result: f.warn.ram?.percent }));
    expect(r).toBe(80);
    expect(Date.now() - t0).toBeLessThan(300);
    expect(statSync(join(dir, "state.json")).mtimeMs).toBe(old.getTime());
  });

  it("a changing update re-reads under the lock, so two racing windows cannot both win", async () => {
    const dir = await tmpDir();
    const a = new FileSharedState(dir, Date.now);
    const b = new FileSharedState(dir, Date.now);
    const claim = (id: string) => (f: SharedFile) => (f.warn.ram ? { next: f, result: false } : { next: { ...f, warn: { ram: { ...entry, percent: id === "a" ? 1 : 2 } } }, result: true });
    const [x, y] = await Promise.all([a.update(claim("a")), b.update(claim("b"))]);
    expect([x, y].filter(Boolean)).toHaveLength(1);
  });
});

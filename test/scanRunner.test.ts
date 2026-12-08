import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ScanResult, ScanState } from "../src/shared/protocol";
import { FileSharedState } from "../src/extension/sharedState";
import { ScanRunner, type ScanChild, type ScanRunnerDeps } from "../src/extension/scanRunner";
import { tmpDir } from "./helpers";

class FakeChild extends EventEmitter implements ScanChild {
  pid = 1234;
  stdout = new EventEmitter();
  killed = false;
  kill(): boolean {
    this.killed = true;
    this.emit("close", null);
    return true;
  }
  finish(code: number, out: string): void {
    this.stdout.emit("data", Buffer.from(out));
    this.emit("close", code);
  }
}

const result: ScanResult = {
  schema: 1,
  root: "C:\\x",
  totalBytes: 10,
  files: 1,
  dirs: 1,
  skipped: { denied: 0, reparse: 0, cloud: 0, errors: 0 },
  elapsedMs: 1,
  truncated: false,
  trimmed: false,
  children: [],
  largest: [],
};

async function setup(over: Partial<ScanRunnerDeps> = {}, dir?: string, id = "w1") {
  const d = dir ?? (await tmpDir());
  const states: ScanState[] = [];
  const children: FakeChild[] = [];
  const spawn = vi.fn<ScanRunnerDeps["spawn"]>(() => {
    const c = new FakeChild();
    children.push(c);
    return c;
  });
  const setPriority = vi.fn();
  const runner = new ScanRunner({
    binPath: "C:\\ext\\bin\\agentdeck-scan-win32-x64.exe",
    platform: "win32",
    spawn,
    setPriority,
    state: new FileSharedState(d, Date.now),
    windowId: id,
    now: () => Date.now(),
    drives: () => ["C:", "D:"],
    onState: (s) => states.push(s),
    usedBytes: () => 123,
    ...over,
  });
  return { runner, states, children, spawn, setPriority, dir: d };
}

const last = (s: ScanState[]) => s[s.length - 1]!;

describe("ScanRunner", () => {
  it("reports unavailable for a platform without a binary and for a missing binary", async () => {
    const a = await setup({ platform: "linux" });
    await a.runner.start("/home");
    expect(last(a.states)).toEqual({ status: "unavailable", reason: "platform" });
    const b = await setup({ binPath: null });
    await b.runner.start("C:\\");
    expect(last(b.states)).toEqual({ status: "unavailable", reason: "missing" });
    expect(a.spawn).not.toHaveBeenCalled();
    expect(b.spawn).not.toHaveBeenCalled();
  });

  it("rejects an invalid root before spawning anything", async () => {
    const r = await setup();
    await r.runner.start("C:\\Users\\..\\Windows");
    await r.runner.start("E:\\x");
    expect(r.spawn).not.toHaveBeenCalled();
    expect(last(r.states).status).toBe("error");
  });

  it("spawns with an argv array, lowers the priority and ends in done with the used bytes", async () => {
    const r = await setup();
    await r.runner.start("C:\\Users");
    expect(r.spawn).toHaveBeenCalledWith("C:\\ext\\bin\\agentdeck-scan-win32-x64.exe", ["--root", "C:\\Users", "--depth", "3", "--top", "30", "--max-seconds", "600"]);
    expect(r.setPriority).toHaveBeenCalledWith(1234, expect.any(Number));
    expect(last(r.states)).toMatchObject({ status: "running", root: "C:\\Users" });
    r.children[0]!.finish(0, JSON.stringify(result));
    await vi.waitFor(() => expect(last(r.states).status).toBe("done"));
    expect(last(r.states)).toMatchObject({ status: "done", usedBytes: 123 });
    expect(r.runner.lastResult()).toEqual(result);
  });

  it("a setPriority that throws does not fail the scan", async () => {
    const r = await setup({
      setPriority: () => {
        throw new Error("ESRCH");
      },
    });
    await r.runner.start("C:\\");
    expect(last(r.states).status).toBe("running");
  });

  it("refuses a second start while one is running", async () => {
    const r = await setup();
    await r.runner.start("C:\\");
    await r.runner.start("D:\\");
    expect(r.spawn).toHaveBeenCalledTimes(1);
  });

  it("cancel kills the child and goes back to idle", async () => {
    const r = await setup();
    await r.runner.start("C:\\");
    r.runner.cancel();
    expect(r.children[0]!.killed).toBe(true);
    await vi.waitFor(() => expect(last(r.states).status).toBe("idle"));
  });

  it("a lock held by another window gives busy; the lock is released after a scan", async () => {
    const a = await setup({}, undefined, "w1");
    const b = await setup({}, a.dir, "w2");
    await a.runner.start("C:\\");
    await b.runner.start("D:\\");
    expect(last(b.states)).toEqual({ status: "unavailable", reason: "busy" });
    expect(b.spawn).not.toHaveBeenCalled();
    a.children[0]!.finish(0, JSON.stringify(result));
    await vi.waitFor(() => expect(last(a.states).status).toBe("done"));
    await b.runner.start("D:\\");
    expect(b.spawn).toHaveBeenCalledTimes(1);
  });

  it("an expired lock of another window does not block", async () => {
    const dir = await tmpDir();
    await new FileSharedState(dir, Date.now).update((f) => ({ next: { ...f, scanLock: { by: "gone", until: Date.now() - 1000 } }, result: undefined }));
    const r = await setup({}, dir);
    await r.runner.start("C:\\");
    expect(r.spawn).toHaveBeenCalledTimes(1);
  });

  it("drill-down: after done a new start on another root works", async () => {
    const r = await setup();
    await r.runner.start("C:\\");
    r.children[0]!.finish(0, JSON.stringify(result));
    await vi.waitFor(() => expect(last(r.states).status).toBe("done"));
    await r.runner.start("C:\\Users");
    expect(r.spawn).toHaveBeenCalledTimes(2);
  });

  it("a non-zero exit, unreadable output, a spawn error and oversized output all end in error and free the runner", async () => {
    const r = await setup();
    await r.runner.start("C:\\");
    r.children[0]!.finish(3, "");
    await vi.waitFor(() => expect(last(r.states).status).toBe("error"));
    await r.runner.start("C:\\");
    r.children[1]!.finish(0, "garbage");
    await vi.waitFor(() => expect(last(r.states).status).toBe("error"));
    await r.runner.start("C:\\");
    r.children[2]!.emit("error", new Error("EPERM"));
    await vi.waitFor(() => expect(last(r.states).status).toBe("error"));
    await r.runner.start("C:\\");
    r.children[3]!.stdout.emit("data", Buffer.alloc(600 * 1024, 32));
    await vi.waitFor(() => expect(last(r.states)).toMatchObject({ status: "error" }));
    expect(r.children[3]!.killed).toBe(true);
    expect(r.spawn).toHaveBeenCalledTimes(4);
  });

  it("dispose kills a running scan", async () => {
    const r = await setup();
    await r.runner.start("C:\\");
    r.runner.dispose();
    expect(r.children[0]!.killed).toBe(true);
    // the lock release that follows is asynchronous: wait for it so the test leaves nothing behind in its temp dir
    await vi.waitFor(() => expect(last(r.states).status).toBe("idle"));
  });
});

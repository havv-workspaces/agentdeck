import { describe, expect, it, vi } from "vitest";
import type { ProcessGroup } from "../src/shared/protocol";
import {
  DriveLister,
  TopProcessesCache,
  type Exec,
  diskSamples,
  listProcesses,
  parseDriveList,
  parsePsOutput,
  parseTasklistCsv,
  ramSample,
  readDisk,
  topProcesses,
} from "../src/extension/resources";

const NBSP = "\u00a0";
const row = (name: string, pid: number, mem: string) => `"${name}","${pid}","Console","1","${mem}"`;

describe("parseTasklistCsv", () => {
  it("parses English output with comma thousands", () => {
    const text = [row("node.exe", 10, "123,456 K"), row("Code.exe", 11, "1,000 K")].join("\r\n");
    expect(parseTasklistCsv(text)).toEqual([
      { name: "node.exe", count: 1, rssBytes: 123456 * 1024 },
      { name: "Code.exe", count: 1, rssBytes: 1000 * 1024 },
    ]);
  });

  it("parses Vietnamese output with dot thousands and a non-breaking space", () => {
    const text = row("node.exe", 10, `123.456${NBSP}K`);
    expect(parseTasklistCsv(text)).toEqual([{ name: "node.exe", count: 1, rssBytes: 123456 * 1024 }]);
  });

  it("groups by image name (case-insensitive), sums memory and sorts by size", () => {
    const text = [row("node.exe", 1, "100 K"), row("claude.exe", 2, "500 K"), row("Node.exe", 3, "50 K")].join("\n");
    expect(parseTasklistCsv(text)).toEqual([
      { name: "claude.exe", count: 1, rssBytes: 500 * 1024 },
      { name: "node.exe", count: 2, rssBytes: 150 * 1024 },
    ]);
  });

  it("skips garbage lines, a header and rows without a number, and never throws on empty input", () => {
    expect(parseTasklistCsv("")).toEqual([]);
    expect(parseTasklistCsv("INFO: No tasks are running which match the specified criteria.")).toEqual([]);
    expect(parseTasklistCsv(`"Image Name","PID","Session Name","Session#","Mem Usage"\n${row("a.exe", 1, "N/A")}\nnot,csv`)).toEqual([]);
  });

  it("does not read the PID column or anything past the memory column", () => {
    const text = `"a.exe","99999","Console","1","10 K","Running","DOMAIN\\user"`;
    expect(parseTasklistCsv(text)).toEqual([{ name: "a.exe", count: 1, rssBytes: 10 * 1024 }]);
  });
});

describe("parsePsOutput", () => {
  it("parses comm and rss (KiB), using the base name of a path and grouping", () => {
    const text = ["/usr/bin/node 2048", "node 1024", "claude 4096", "garbage", ""].join("\n");
    expect(parsePsOutput(text)).toEqual([
      { name: "claude", count: 1, rssBytes: 4096 * 1024 },
      { name: "node", count: 2, rssBytes: 3072 * 1024 },
    ]);
  });
});

describe("topProcesses", () => {
  it("returns the first n groups", () => {
    const g = [1, 2, 3].map((i) => ({ name: `p${i}`, count: 1, rssBytes: 10 - i }));
    expect(topProcesses(g, 2).map((x) => x.name)).toEqual(["p1", "p2"]);
    expect(topProcesses([], 5)).toEqual([]);
  });
});

describe("listProcesses", () => {
  it("runs tasklist and ps by absolute path (a bare name could be hijacked from the working directory)", async () => {
    const exec = vi.fn<Exec>(async () => row("a.exe", 1, "10 K"));
    expect(await listProcesses(exec, "win32", { SystemRoot: "C:\\Windows" })).toEqual([{ name: "a.exe", count: 1, rssBytes: 10240 }]);
    expect(exec).toHaveBeenCalledWith("C:\\Windows\\System32\\tasklist.exe", ["/FO", "CSV", "/NH"], expect.any(Number));
    const ps = vi.fn<Exec>(async () => "node 10");
    await listProcesses(ps, "linux", {});
    expect(ps).toHaveBeenCalledWith("/bin/ps", ["-A", "-o", "comm=,rss="], expect.any(Number));
  });

  it("ignores a SystemRoot that is not an absolute drive path", async () => {
    const exec = vi.fn<Exec>(async () => "");
    for (const bad of [undefined, "", "relative\\evil", "\\\\server\\share", ".\\x"]) {
      exec.mockClear();
      await listProcesses(exec, "win32", { SystemRoot: bad });
      expect(exec.mock.calls[0]![0], String(bad)).toBe("C:\\Windows\\System32\\tasklist.exe");
    }
  });

  it("returns null when the command fails and an empty list when it prints nothing", async () => {
    expect(await listProcesses(async () => Promise.reject(new Error("boom")), "win32")).toBeNull();
    expect(await listProcesses(async () => "", "win32")).toEqual([]);
  });
});

describe("TopProcessesCache", () => {
  const g = (n: number): ProcessGroup[] => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, count: 1, rssBytes: 100 - i }));

  it("get() never waits: it returns the last known value while a refresh is still running", async () => {
    let release!: (v: ProcessGroup[]) => void;
    const list = vi.fn(() => new Promise<ProcessGroup[] | null>((r) => (release = r)));
    const c = new TopProcessesCache(list, () => 0);
    expect(c.get()).toBeNull();
    const p = c.refresh();
    expect(c.get()).toBeNull(); // still pending: no blocking
    release(g(8));
    expect(await p).toHaveLength(5);
    expect(c.get()).toHaveLength(5);
  });

  it("refreshes at most once per ttl and shares one in-flight call", async () => {
    let t = 0;
    const list = vi.fn(async () => g(3));
    const c = new TopProcessesCache(list, () => t, 15_000);
    await Promise.all([c.refresh(), c.refresh(), c.refresh()]);
    expect(list).toHaveBeenCalledTimes(1);
    t = 14_999;
    await c.refresh();
    expect(list).toHaveBeenCalledTimes(1);
    t = 15_000;
    await c.refresh();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("keeps null after a failed listing and tries again after the ttl", async () => {
    let t = 0;
    const list = vi.fn(async () => null);
    const c = new TopProcessesCache(list, () => t, 15_000);
    expect(await c.refresh()).toBeNull();
    t = 15_000;
    await c.refresh();
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe("readDisk", () => {
  const stat = (blocks: number, bavail: number) => vi.fn(async (_p: string) => ({ bsize: 4096, blocks, bavail }));

  it("computes sizes and percent, and addresses a bare drive letter as its root", async () => {
    const s = stat(1000, 250);
    expect(await readDisk("C:", s)).toEqual({ mount: "C:", label: "C:", totalBytes: 4096000, freeBytes: 1024000, usedPercent: 75 });
    expect(s).toHaveBeenCalledWith("C:\\");
  });

  it("returns null when statfs throws (drive gone) or reports no blocks", async () => {
    expect(await readDisk("Z:", async () => Promise.reject(new Error("ENOENT")))).toBeNull();
    expect(await readDisk("C:", stat(0, 0))).toBeNull();
  });
});

describe("ramSample and diskSamples", () => {
  it("computes RAM used percent", () => {
    expect(ramSample(1000, 250)).toEqual({ id: "ram", kind: "ram", label: "RAM", usedPercent: 75 });
    expect(ramSample(0, 0).usedPercent).toBe(0);
  });

  it("maps disks to samples with stable ids", () => {
    const d = { mount: "C:", label: "C:", totalBytes: 100, freeBytes: 20, usedPercent: 80 };
    expect(diskSamples([d])).toEqual([{ id: "disk:C:", kind: "disk", label: "C:", usedPercent: 80 }]);
  });
});

describe("parseDriveList", () => {
  it("keeps only drive letters, uppercased and unique", () => {
    expect(parseDriveList("C:\r\nd:\r\n\r\nC:\r\nWARNING: x\r\nE:")).toEqual(["C:", "D:", "E:"]);
  });
});

describe("DriveLister", () => {
  it("lists fixed drives from PowerShell with safe flags and caches for 10 minutes", async () => {
    let t = 0;
    const exec = vi.fn<Exec>(async () => "C:\r\nD:\r\n");
    const l = new DriveLister(exec, () => ["C:"], () => t, "win32", { SystemRoot: "C:\\Windows" });
    expect(await l.list()).toEqual({ drives: ["C:", "D:"], complete: true });
    expect(exec.mock.calls[0]![0]).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(exec.mock.calls[0]![1]).toEqual(expect.arrayContaining(["-NoProfile", "-NonInteractive"]));
    t = 9 * 60_000;
    await l.list();
    expect(exec).toHaveBeenCalledTimes(1);
    t = 10 * 60_000 + 1;
    await l.list();
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("falls back with complete=false when the command fails or lists nothing", async () => {
    const failing = new DriveLister(async () => Promise.reject(new Error("timeout")), () => ["C:"], () => 0, "win32");
    expect(await failing.list()).toEqual({ drives: ["C:"], complete: false });
    const empty = new DriveLister(async () => "", () => ["C:"], () => 0, "win32");
    expect(await empty.list()).toEqual({ drives: ["C:"], complete: false });
  });

  it("after a failure it falls back and does not start PowerShell again for 10 minutes", async () => {
    let t = 0;
    const exec = vi.fn<Exec>(async () => Promise.reject(new Error("blocked by policy")));
    const l = new DriveLister(exec, () => ["C:"], () => t, "win32", { SystemRoot: "C:\\Windows" });
    await l.list();
    t = 9 * 60_000;
    expect(await l.list()).toEqual({ drives: ["C:"], complete: false });
    expect(exec).toHaveBeenCalledTimes(1);
    t = 10 * 60_000 + 1;
    await l.list();
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("returns the root on non-Windows without running anything", async () => {
    const exec = vi.fn<Exec>(async () => "");
    expect(await new DriveLister(exec, () => [], () => 0, "linux").list()).toEqual({ drives: ["/"], complete: true });
    expect(exec).not.toHaveBeenCalled();
  });
});

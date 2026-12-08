import { describe, expect, it } from "vitest";
import type { ScanResult } from "../src/shared/protocol";
import { isRevealAllowed, parseScanMessage, parseScanOutput, validateScanRoot } from "../src/extension/scanRunner";

const DRIVES = ["C:", "D:"];

describe("validateScanRoot (Windows)", () => {
  const ok = (r: unknown, drives = DRIVES) => validateScanRoot(r, drives, "win32");

  it("accepts a drive root and folders on monitored drives, normalised", () => {
    expect(ok("C:\\")).toBe("C:\\");
    expect(ok("C:\\Users")).toBe("C:\\Users");
    expect(ok("c:/Users/hathi/")).toBe("C:\\Users\\hathi");
    expect(ok("d:\\data\\x")).toBe("D:\\data\\x");
  });

  it("rejects parent traversal, UNC, verbatim and relative paths", () => {
    for (const bad of ["C:\\Users\\..\\Windows", "C:\\..\\x", "..\\x", "\\\\server\\share", "//server/share", "\\\\?\\C:\\x", "C:", "C:x", "Users", ".\\x", ""]) {
      expect(ok(bad), bad).toBeNull();
    }
  });

  it("rejects a drive that is not monitored (case-insensitive match otherwise)", () => {
    expect(ok("E:\\x")).toBeNull();
    expect(ok("c:\\x", ["C:"])).toBe("C:\\x");
  });

  it("rejects NUL, non-strings and overlong input", () => {
    expect(ok("C:\\a\0b")).toBeNull();
    for (const bad of [undefined, null, 5, {}, ["C:\\"]]) expect(ok(bad)).toBeNull();
    expect(ok("C:\\" + "a".repeat(1100))).toBeNull();
  });
});

describe("validateScanRoot (POSIX)", () => {
  it("accepts absolute paths without .. and rejects the rest", () => {
    expect(validateScanRoot("/home/x/", ["/"], "linux")).toBe("/home/x");
    expect(validateScanRoot("/home/../etc", ["/"], "linux")).toBeNull();
    expect(validateScanRoot("home", ["/"], "linux")).toBeNull();
  });
});

describe("parseScanOutput", () => {
  const good: ScanResult = {
    schema: 1,
    root: "C:\\x",
    totalBytes: 10,
    files: 2,
    dirs: 3,
    skipped: { denied: 0, reparse: 1, cloud: 0, errors: 0 },
    elapsedMs: 5,
    truncated: false,
    trimmed: false,
    children: [{ path: "C:\\x\\a", bytes: 7, files: 1 }],
    largest: [{ path: "C:\\x\\a", bytes: 7 }],
  };

  it("accepts a valid object and ignores unknown fields", () => {
    expect(parseScanOutput(JSON.stringify({ ...good, future: 1 }))).toEqual(good);
  });

  it("rejects an unknown schema, wrong types, negative numbers and non-JSON", () => {
    expect(parseScanOutput(JSON.stringify({ ...good, schema: 2 }))).toBeNull();
    expect(parseScanOutput(JSON.stringify({ ...good, totalBytes: "10" }))).toBeNull();
    expect(parseScanOutput(JSON.stringify({ ...good, totalBytes: -1 }))).toBeNull();
    expect(parseScanOutput(JSON.stringify({ ...good, children: [{ path: 5, bytes: 1, files: 1 }] }))).toBeNull();
    expect(parseScanOutput("not json")).toBeNull();
    expect(parseScanOutput("")).toBeNull();
    expect(parseScanOutput("null")).toBeNull();
  });

  it("rejects output over 512 KiB and lists over 100 entries", () => {
    expect(parseScanOutput(" ".repeat(600 * 1024) + JSON.stringify(good))).toBeNull();
    const many = Array.from({ length: 101 }, (_, i) => ({ path: `C:\\x\\${i}`, bytes: 1 }));
    expect(parseScanOutput(JSON.stringify({ ...good, largest: many }))).toBeNull();
  });
});

describe("isRevealAllowed", () => {
  const last = { root: "C:\\x", children: [{ path: "C:\\x\\a" }], largest: [{ path: "C:\\x\\a\\b" }] } as unknown as ScanResult;

  it("allows the root and paths listed in the last result only", () => {
    expect(isRevealAllowed("C:\\x", last, "win32")).toBe(true);
    expect(isRevealAllowed("C:\\x\\a", last, "win32")).toBe(true);
    expect(isRevealAllowed("c:\\X\\A\\B", last, "win32")).toBe(true);
    expect(isRevealAllowed("C:\\x\\other", last, "win32")).toBe(false);
    expect(isRevealAllowed("C:\\Windows", last, "win32")).toBe(false);
    expect(isRevealAllowed("C:\\x", null, "win32")).toBe(false);
  });
});

describe("parseScanMessage", () => {
  it("accepts the three message kinds with valid payloads", () => {
    expect(parseScanMessage({ type: "scanStart", root: "C:\\" })).toEqual({ type: "scanStart", root: "C:\\" });
    expect(parseScanMessage({ type: "scanCancel" })).toEqual({ type: "scanCancel" });
    expect(parseScanMessage({ type: "revealPath", path: "C:\\x" })).toEqual({ type: "revealPath", path: "C:\\x" });
  });

  it("rejects wrong types, missing or non-string fields and extra-large strings", () => {
    for (const bad of [null, 5, "x", {}, { type: "scanStart" }, { type: "scanStart", root: 5 }, { type: "revealPath", path: {} }, { type: "other" }, { type: "scanStart", root: "a".repeat(2000) }]) {
      expect(parseScanMessage(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

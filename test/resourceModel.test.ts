import { describe, expect, it } from "vitest";
import { RESOURCE_DEFAULTS as SHARED_DEFAULTS } from "../src/shared/resourceDefaults";
import { RESOURCE_DEFAULTS } from "../src/extension/resourceWarning";
import { barPercent, breadcrumbs, levelClass, meterClass } from "../webview/src/resourceModel";
import { resolveScanBinary } from "../src/extension/scanRunner";

describe("levelClass", () => {
  it("is ok below the threshold, warn from it, critical from the critical percent", () => {
    expect(levelClass(74, 75, 90)).toBe("ok");
    expect(levelClass(75, 75, 90)).toBe("warn");
    expect(levelClass(89.9, 75, 90)).toBe("warn");
    expect(levelClass(90, 75, 90)).toBe("critical");
    expect(levelClass(100, 75, 90)).toBe("critical");
  });

  it("maps to the existing bar colours", () => {
    expect(meterClass("ok")).toBe("ok");
    expect(meterClass("warn")).toBe("compact");
    expect(meterClass("critical")).toBe("warn");
  });
});

describe("barPercent", () => {
  it("clamps to 0..100 and survives a zero total", () => {
    expect(barPercent(50, 200)).toBe(25);
    expect(barPercent(300, 200)).toBe(100);
    expect(barPercent(-5, 200)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
  });
});

describe("breadcrumbs", () => {
  it("splits a Windows path into clickable parents", () => {
    expect(breadcrumbs("C:\\Users\\x\\AppData")).toEqual([
      { label: "C:", path: "C:\\" },
      { label: "Users", path: "C:\\Users" },
      { label: "x", path: "C:\\Users\\x" },
      { label: "AppData", path: "C:\\Users\\x\\AppData" },
    ]);
  });

  it("handles a drive root and a trailing separator", () => {
    expect(breadcrumbs("C:\\")).toEqual([{ label: "C:", path: "C:\\" }]);
    expect(breadcrumbs("D:\\data\\")).toEqual([
      { label: "D:", path: "D:\\" },
      { label: "data", path: "D:\\data" },
    ]);
  });

  it("splits a POSIX path", () => {
    expect(breadcrumbs("/home/x")).toEqual([
      { label: "/", path: "/" },
      { label: "home", path: "/home" },
      { label: "x", path: "/home/x" },
    ]);
  });
});

describe("shared defaults", () => {
  it("resourceWarning re-exports the same defaults the webview uses for Reset", () => {
    expect(RESOURCE_DEFAULTS).toBe(SHARED_DEFAULTS);
  });
});

describe("resolveScanBinary", () => {
  const exists = () => true;
  it("returns the bundled exe on win32 x64 only", () => {
    expect(resolveScanBinary("C:\\ext", "win32", "x64", exists)).toMatch(/agentdeck-scan-win32-x64\.exe$/);
    expect(resolveScanBinary("C:\\ext", "win32", "arm64", exists)).toBeNull();
    expect(resolveScanBinary("/ext", "linux", "x64", exists)).toBeNull();
    expect(resolveScanBinary("/ext", "darwin", "arm64", exists)).toBeNull();
  });

  it("returns null when the file is not there", () => {
    expect(resolveScanBinary("C:\\ext", "win32", "x64", () => false)).toBeNull();
  });
});

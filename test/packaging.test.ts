import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The vsix must carry the Windows scanner and nothing else from bin/, and CI must prove the binary works on Windows
// without turning the ubuntu jobs red. These tests read the repository files that decide that.
const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
const lines = (p: string) => read(p).split("\n").map((l) => l.trim()).filter(Boolean);

describe("vsix contents", () => {
  it(".vscodeignore is an allowlist that lets exactly the Windows scanner through from bin/", () => {
    const l = lines(".vscodeignore");
    expect(l[0]).toBe("**");
    expect(l.filter((x) => x.includes("bin"))).toEqual(["!bin/agentdeck-scan-win32-x64.exe"]);
    expect(l).not.toContain("!bin/**");
  });

  it(".gitignore keeps bin/ (the copied binary) out of git", () => {
    expect(lines(".gitignore")).toContain("bin/");
  });

  it("the package script builds the scanner before vsce package", () => {
    const s = JSON.parse(read("package.json")).scripts as Record<string, string>;
    expect(s["build:scan"]).toMatch(/cargo build --release --locked --manifest-path scan\/Cargo\.toml/);
    expect(s["build:scan"]).toMatch(/scripts\/copy-scan\.mjs/);
    expect(s.package).toMatch(/build:scan[\s\S]*vsce package/);
  });
});

describe("ci.yml", () => {
  const ci = read(".github/workflows/ci.yml");

  it("keeps the ubuntu TypeScript job and does not make it require the Windows binary", () => {
    expect(ci).toMatch(/check:\n\s+runs-on: ubuntu-latest/);
    const check = ci.slice(ci.indexOf("check:"), ci.indexOf("rust-windows:"));
    expect(check).not.toMatch(/AGENTDECK_REQUIRE_SCAN/);
  });

  it("has a Windows job that builds the binary and runs the extension tests with it required", () => {
    const win = ci.slice(ci.indexOf("rust-windows:"), ci.indexOf("rust-ubuntu:"));
    expect(win).toMatch(/runs-on: windows-latest/);
    expect(win).toMatch(/cargo test --locked --manifest-path scan\/Cargo\.toml/);
    expect(win).toMatch(/cargo clippy --locked --manifest-path scan\/Cargo\.toml --all-targets -- -D warnings/);
    expect(win).toMatch(/cargo build --release --locked --manifest-path scan\/Cargo\.toml/);
    expect(win).toMatch(/AGENTDECK_REQUIRE_SCAN: "1"/);
    expect(win).toMatch(/pnpm test/);
  });

  it("has an ubuntu job that only tests the crate", () => {
    const ub = ci.slice(ci.indexOf("rust-ubuntu:"));
    expect(ub).toMatch(/runs-on: ubuntu-latest/);
    expect(ub).toMatch(/cargo test --locked --manifest-path scan\/Cargo\.toml/);
    expect(ub).not.toMatch(/AGENTDECK_REQUIRE_SCAN/);
  });

  it("pins every third-party action by commit SHA", () => {
    for (const m of ci.matchAll(/uses:\s*([^\s]+)/g)) expect(m[1], m[1]).toMatch(/@[0-9a-f]{40}$/);
  });
});

describe("release.yml", () => {
  const rel = read(".github/workflows/release.yml");
  const job = (name: string, next?: string) => rel.slice(rel.indexOf(`\n  ${name}:`), next ? rel.indexOf(`\n  ${next}:`) : undefined);

  it("decides once, in its own job, so the daily schedule never builds Rust for an already released version", () => {
    const decide = job("decide", "scan");
    expect(decide).toMatch(/outputs:\n\s+go: \$\{\{ steps\.v\.outputs\.go \}\}/);
    expect(decide).toMatch(/tag: \$\{\{ steps\.v\.outputs\.tag \}\}/);
  });

  it("builds and tests the scanner on Windows only when there is something to release", () => {
    const scan = job("scan", "vsix");
    expect(scan).toMatch(/needs: decide/);
    expect(scan).toMatch(/if: needs\.decide\.outputs\.go == 'true'/);
    expect(scan).toMatch(/runs-on: windows-latest/);
    expect(scan).toMatch(/AGENTDECK_REQUIRE_SCAN: "1"/);
    expect(scan).toMatch(/upload-artifact@[0-9a-f]{40}/);
    expect(scan).toMatch(/if-no-files-found: error/);
  });

  it("uploads the scanner BEFORE any npm package is installed (a dependency's install script must not be able to swap the exe)", () => {
    const scan = job("scan", "vsix");
    const upload = scan.indexOf("upload-artifact@");
    expect(upload).toBeGreaterThan(-1);
    for (const later of ["pnpm install", "pnpm/action-setup", "actions/setup-node", "pnpm test"]) {
      expect(scan.indexOf(later), later).toBeGreaterThan(upload);
    }
  });

  it("records the sha256 of the exe in the scan job and verifies it in the vsix job", () => {
    const scan = job("scan", "vsix");
    expect(scan).toMatch(/outputs:\n\s+sha256: \$\{\{ steps\.hash\.outputs\.sha256 \}\}/);
    expect(scan).toMatch(/id: hash/);
    expect(scan.indexOf("id: hash")).toBeLessThan(scan.indexOf("upload-artifact@"));
    const vsix = job("vsix");
    expect(vsix).toMatch(/EXPECTED: \$\{\{ needs\.scan\.outputs\.sha256 \}\}/);
    expect(vsix).toMatch(/sha256sum -c/);
    expect(vsix.indexOf("sha256sum -c")).toBeGreaterThan(vsix.indexOf("download-artifact@"));
    expect(vsix.indexOf("sha256sum -c")).toBeLessThan(vsix.indexOf("vsce package"));
  });

  it("packages the vsix only after the scanner job and puts the binary into bin/", () => {
    const vsix = job("vsix");
    expect(vsix).toMatch(/needs: \[decide, scan\]/);
    expect(vsix).toMatch(/download-artifact@[0-9a-f]{40}/);
    expect(vsix).toMatch(/path: bin/);
    expect(vsix).toMatch(/agentdeck-scan-win32-x64\.exe/);
    expect(vsix).toMatch(/vsce package/);
  });

  it("pins every third-party action by commit SHA", () => {
    for (const m of rel.matchAll(/uses:\s*([^\s]+)/g)) expect(m[1], m[1]).toMatch(/@[0-9a-f]{40}$/);
  });
});

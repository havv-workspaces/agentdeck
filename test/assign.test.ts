import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OTHER, RepoAssigner, WORKSPACE, loadSubmodules, parseGitmodules } from "../src/extension/assign";
import { tmpDir } from "./helpers";

const GM = `[submodule "proto"]
\tpath = proto
\turl = x
[submodule "react/apps/my-resume"]
\tpath = react/apps/my-resume
[submodule "react"]
\tpath = react
`;

describe("repo assignment", () => {
  it("parses .gitmodules paths", () => {
    expect(parseGitmodules(GM)).toEqual(["proto", "react/apps/my-resume", "react"]);
  });

  it("uses the longest prefix on directory boundaries", async () => {
    const root = await tmpDir();
    await writeFile(join(root, ".gitmodules"), GM);
    const subs = await loadSubmodules(root);
    const a = new RepoAssigner(subs, root);
    expect(a.assign(join(root, "react", "apps", "my-resume", "src"))).toBe("react/apps/my-resume");
    expect(a.assign(join(root, "react", "shared"))).toBe("react");
    expect(a.assign(join(root, "reactor", "x"))).toBe(WORKSPACE); // not a prefix on a boundary
    expect(a.assign(join(root, "proto"))).toBe("proto");
    expect(a.assign(root)).toBe(WORKSPACE);
    expect(a.assign("Z:\\elsewhere")).toBe(OTHER);
    expect(a.assign("")).toBe(OTHER);
  });

  it("normalizes slashes and case on Windows", () => {
    const a = new RepoAssigner(["D:\\Workspaces\\go\\apps\\microservice"], "D:\\Workspaces");
    const r = a.assign("d:/workspaces/go/apps/microservice/cmd");
    expect(r).toBe(process.platform === "win32" ? "go/apps/microservice" : OTHER);
  });
});

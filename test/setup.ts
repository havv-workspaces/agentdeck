import { access } from "node:fs/promises";
import { afterAll, afterEach } from "vitest";
import { cleanupTmp, createdTmpDirs } from "./helpers";

const exists = (p: string) => access(p).then(() => true, () => false);

// Runs for every test file: temp directories (and the big generated files inside them) are removed right after
// each test, even when it failed; after the file, fail loudly if anything this file created is still on disk.
afterEach(async () => {
  await cleanupTmp();
});

afterAll(async () => {
  await cleanupTmp();
  const left: string[] = [];
  for (const d of createdTmpDirs()) if (await exists(d)) left.push(d);
  if (left.length) throw new Error(`test left ${left.length} temp directories behind: ${left.join(", ")}`);
});

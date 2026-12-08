// Copies the release build of agentdeck-scan to bin/ under the name the extension looks for (see resolveScanBinary).
// Only Windows x64 ships a scanner; on any other machine this does nothing and the vsix has no bin/ content.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";

if (process.platform !== "win32" || process.arch !== "x64") {
  console.log("copy-scan: only Windows x64 ships a scanner; nothing to copy");
  process.exit(0);
}
const src = "scan/target/release/agentdeck-scan.exe";
if (!existsSync(src)) {
  console.error(`copy-scan: ${src} not found; run cargo build --release --locked --manifest-path scan/Cargo.toml first`);
  process.exit(1);
}
mkdirSync("bin", { recursive: true });
copyFileSync(src, "bin/agentdeck-scan-win32-x64.exe");
console.log("copy-scan: bin/agentdeck-scan-win32-x64.exe");

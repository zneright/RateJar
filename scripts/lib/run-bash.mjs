// Runs a bash script from npm on any OS. On Windows, bash is usually not on
// PATH for PowerShell/cmd, so this finds Git Bash in its standard locations.
// Usage: node scripts/lib/run-bash.mjs <script.sh> [args...]

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

function findBash() {
  if (process.platform !== "win32") return "bash";
  const roots = [
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs"),
  ].filter(Boolean);
  for (const root of roots) {
    const candidate = join(root, "Git", "bin", "bash.exe");
    if (existsSync(candidate)) return candidate;
  }
  return "bash";
}

const [script, ...args] = process.argv.slice(2);
if (!script) {
  console.error("usage: node scripts/lib/run-bash.mjs <script.sh> [args...]");
  process.exit(2);
}

const result = spawnSync(findBash(), [script, ...args], { stdio: "inherit" });
if (result.error) {
  console.error(`Could not start bash (${result.error.message}). Install Git for Windows: https://git-scm.com/download/win`);
  process.exit(1);
}
process.exit(result.status ?? 1);

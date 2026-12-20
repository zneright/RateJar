// Starts the API server (:8787) and the web app (:5173) together, with
// prefixed output. Ctrl+C stops both. No extra dependencies needed.

import { spawn } from "node:child_process";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const jobs = [
  { name: "api", args: ["run", "dev", "-w", "server"] },
  { name: "web", args: ["run", "dev", "-w", "web"] },
];

const children = jobs.map(({ name, args }) => {
  const child = spawn(npm, args, { shell: process.platform === "win32", stdio: ["ignore", "pipe", "pipe"] });
  const prefix = (stream, out) =>
    stream.on("data", (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) if (line.trim()) out.write(`[${name}] ${line}\n`);
    });
  prefix(child.stdout, process.stdout);
  prefix(child.stderr, process.stderr);
  child.on("exit", (code) => {
    console.log(`[${name}] exited (${code ?? "signal"})`);
    stopAll();
  });
  return child;
});

let stopping = false;
function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  setTimeout(() => process.exit(0), 500);
}

process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
console.log("RateJar dev: API http://localhost:8787 · app http://localhost:5173  (Ctrl+C stops both)");

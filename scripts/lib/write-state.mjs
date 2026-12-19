// Merges key=value pairs into a JSON deployment state file.
// Usage: node write-state.mjs <file> key=value ...
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [file, ...pairs] = process.argv.slice(2);
const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
for (const pair of pairs) {
  const index = pair.indexOf("=");
  state[pair.slice(0, index)] = pair.slice(index + 1);
}
state.updated_at = new Date().toISOString();
writeFileSync(file, JSON.stringify(state, null, 2) + "\n");

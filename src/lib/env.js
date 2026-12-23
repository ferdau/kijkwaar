import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export function loadEnv(root = resolve(import.meta.dirname, "../..")) {
  const path = resolve(root, ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].trim();
  }
}

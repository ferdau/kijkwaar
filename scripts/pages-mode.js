import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const catalogPath = resolve(root, "data/catalog.json");

const REFRESH_PATHS = [
  /^src\/ingest\.js$/,
  /^src\/collectors\//,
  /^src\/lib\//,
  /^config\/sources\.json$/,
  /^config\/providers\.json$/,
  /^package\.json$/,
  /^\.github\/workflows\/pages\.yml$/,
  /^scripts\/pages-mode\.js$/,
];

export function needsRefresh(files) {
  return files.some((file) => REFRESH_PATHS.some((pattern) => pattern.test(file)));
}

export function decideMode({ event, hasCatalog, files }) {
  if (event !== "push") return { refresh: true, reason: event || "volledige refresh" };
  if (!hasCatalog) return { refresh: true, reason: "geen bewaarde catalogus" };
  if (!files) return { refresh: true, reason: "gewijzigde bestanden onbekend" };
  if (needsRefresh(files)) return { refresh: true, reason: "bronbestanden gewijzigd" };
  return { refresh: false, reason: "alleen sitebestanden gewijzigd" };
}

function changedFiles() {
  if (process.env.KIJKWAAR_CHANGED_FILES != null) {
    return process.env.KIJKWAAR_CHANGED_FILES.split("\n").map((line) => line.trim()).filter(Boolean);
  }
  const before = process.env.GITHUB_BEFORE || "";
  const sha = process.env.GITHUB_SHA || "HEAD";
  if (!before || /^0+$/.test(before)) return null;
  try {
    return execFileSync("git", ["diff", "--name-only", before, sha], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

function main() {
  const decision = decideMode({
    event: process.env.GITHUB_EVENT_NAME || "",
    hasCatalog: existsSync(catalogPath),
    files: (process.env.GITHUB_EVENT_NAME || "") === "push" ? changedFiles() : [],
  });
  const mode = decision.refresh ? "daily" : "build";
  console.log(`Pages-modus: ${mode} (${decision.reason})`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `refresh=${decision.refresh}\n`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main();
}

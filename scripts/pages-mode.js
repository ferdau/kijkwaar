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

export function publishedData(files) {
  const list = files || [];
  return {
    catalog: list.includes("data/catalog.json"),
    cache: list.some((file) => file === "data/cache" || file.startsWith("data/cache/")),
  };
}

export function decideMode({ event, hasCatalog, files, publishedCatalog = false }) {
  if (event !== "push") return { refresh: true, reason: event || "volledige refresh" };
  if (publishedCatalog) {
    return hasCatalog
      ? { refresh: false, reason: "lokale catalogus gepusht" }
      : { refresh: true, reason: "gepushte catalogus ontbreekt" };
  }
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

function writeOutput(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  for (const [key, value] of Object.entries(values)) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}

function main() {
  const event = process.env.GITHUB_EVENT_NAME || "";
  const files = event === "push" ? changedFiles() : [];
  const published = publishedData(files);
  const command = process.argv[2] || "mode";

  if (command === "published") {
    console.log(`Gepubliceerde data: catalogus=${published.catalog} cache=${published.cache}`);
    writeOutput({
      catalog: published.catalog,
      cache: published.cache,
    });
    return;
  }

  const decision = decideMode({
    event,
    hasCatalog: existsSync(catalogPath),
    files,
    publishedCatalog: published.catalog,
  });
  const mode = decision.refresh ? "daily" : "build";
  console.log(`Pages-modus: ${mode} (${decision.reason})`);
  writeOutput({ refresh: decision.refresh });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main();
}

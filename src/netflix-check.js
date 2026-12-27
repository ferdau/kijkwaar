import { resolve } from "node:path";
import { scrapeNetflixCatalog } from "./collectors/netflix.js";
import { stableImageKey } from "./lib/netflix-api.js";
import { readJson, writeJson } from "./lib/http.js";

const root = resolve(import.meta.dirname, "..");
const snapshotPath = resolve(root, "data/cache/netflix-catalog.json");
const reportPath = resolve(root, "data/netflix-sync-report.json");

const FIELDS = ["title", "url", "image", "synopsis", "type", "publishedAt", "genres", "isFree"];

async function main() {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {}, generatedAt: null };
  const fresh = await scrapeNetflixCatalog();
  const previous = snapshot.programs || {};
  const current = fresh.programs || {};

  const missingInSnapshot = [];
  const extraInSnapshot = [];
  const changed = [];

  for (const [path, program] of Object.entries(current)) {
    const prior = previous[path];
    if (!prior) {
      missingInSnapshot.push(brief(program));
      continue;
    }
    const diffs = fieldDiffs(prior, program);
    if (diffs.length) changed.push({ ...brief(program), diffs });
  }

  for (const [path, program] of Object.entries(previous)) {
    if (!current[path]) extraInSnapshot.push(brief(program));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    snapshotAt: snapshot.generatedAt || null,
    listed: fresh.listed,
    snapshotCount: Object.keys(previous).length,
    freshCount: Object.keys(current).length,
    missingInSnapshot: missingInSnapshot.length,
    extraInSnapshot: extraInSnapshot.length,
    changed: changed.length,
    outOfSync: missingInSnapshot.length + extraInSnapshot.length + changed.length,
    errors: fresh.errors,
    samples: {
      missingInSnapshot: missingInSnapshot.slice(0, 25),
      extraInSnapshot: extraInSnapshot.slice(0, 25),
      changed: changed.slice(0, 25),
    },
  };

  await writeJson(reportPath, report);
  console.log(`Netflix controle: ${report.outOfSync} out-of-sync`);
  console.log(`- ontbreekt in snapshot: ${report.missingInSnapshot}`);
  console.log(`- extra in snapshot: ${report.extraInSnapshot}`);
  console.log(`- gewijzigd: ${report.changed}`);
  console.log(`Rapport: data/netflix-sync-report.json`);
}

function brief(program) {
  return {
    path: program.path,
    title: program.title,
    url: program.url,
  };
}

function fieldDiffs(prior, next) {
  const left = comparable(prior);
  const right = comparable(next);
  return FIELDS.filter((field) => left[field] !== right[field]).map((field) => ({
    field,
    snapshot: left[field],
    fresh: right[field],
  }));
}

function comparable(program) {
  return {
    title: String(program.title || "").trim(),
    url: String(program.url || "").trim(),
    image: stableImageKey(program.image),
    synopsis: String(program.synopsis || "").trim(),
    type: program.type === "film" ? "film" : "series",
    publishedAt: String(program.publishedAt || "").trim(),
    genres: [...(program.genres || [])].sort().join(","),
    isFree: program.isFree === false ? "paid" : "free",
  };
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

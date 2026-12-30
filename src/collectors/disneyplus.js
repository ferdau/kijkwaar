import { resolve } from "node:path";
import { readJson, writeJson } from "../lib/http.js";
import {
  fetchProgramDetails,
  listCatalogPrograms,
  listingFingerprint,
  mapLimit,
  posterUrl,
  programToItem,
  programUrl,
} from "../lib/disneyplus-api.js";

const root = resolve(import.meta.dirname, "../..");
const snapshotPath = resolve(root, "data/cache/disneyplus-catalog.json");

export async function collectDisney(_chromePath, { mode } = {}) {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {}, skippedPages: {} };
  const requested = mode || process.env.KIJKWAAR_DISNEYPLUS_MODE || "";
  const hasSnapshot = Object.keys(snapshot.programs || {}).length > 0;
  const runMode = requested === "full" || requested === "incremental" ? requested : hasSnapshot ? "incremental" : "full";

  const listed = await listCatalogPrograms();
  if (!listed.programs.length) {
    return {
      provider: "disneyplus",
      status: "error",
      items: [],
      errors: listed.errors.length ? listed.errors : ["Disney+ gaf geen catalogustitels terug."],
    };
  }

  const previous = snapshot.programs || {};
  const previousSkipped = snapshot.skippedPages || {};
  const nextPrograms = {};
  const nextSkipped = {};
  const errors = [...listed.errors];
  let fetched = 0;
  let reused = 0;
  let skipped = 0;

  await mapLimit(listed.programs, 5, async (listedProgram) => {
    const fingerprint = listingFingerprint(listedProgram);
    const prior = previous[listedProgram.path];
    const priorSkip = previousSkipped[listedProgram.path];
    const canReuseProgram =
      runMode === "incremental" && prior && prior.fingerprint === fingerprint && prior.title && prior.url;
    const canReuseSkip = runMode === "incremental" && priorSkip && priorSkip.fingerprint === fingerprint;

    if (canReuseProgram) {
      nextPrograms[listedProgram.path] = { ...prior, fingerprint, image: posterUrl(prior.image) || prior.image || null };
      reused += 1;
      return;
    }
    if (canReuseSkip) {
      nextSkipped[listedProgram.path] = { ...priorSkip, fingerprint };
      skipped += 1;
      return;
    }

    try {
      const details = await fetchProgramDetails(listedProgram.id);
      if (details?.skip) {
        nextSkipped[listedProgram.path] = {
          path: listedProgram.path,
          fingerprint,
          reason: details.reason || "overgeslagen",
        };
        skipped += 1;
        return;
      }
      nextPrograms[listedProgram.path] = mergeProgram(listedProgram, details, fingerprint);
      fetched += 1;
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      if (prior?.title) nextPrograms[listedProgram.path] = mergeProgram(listedProgram, prior, fingerprint);
    }
  });

  const programs = Object.values(nextPrograms).sort((a, b) => a.title.localeCompare(b.title, "nl"));
  await writeJson(snapshotPath, {
    generatedAt: new Date().toISOString(),
    mode: runMode,
    listed: listed.programs.length,
    fetched,
    reused,
    skipped,
    programs: nextPrograms,
    skippedPages: nextSkipped,
  });

  console.log(
    `Disney+ ${runMode}: ${programs.length} titels, ${fetched} nieuw of gewijzigd, ${reused} hergebruikt, ${skipped} overgeslagen`,
  );

  return {
    provider: "disneyplus",
    status: programs.length ? "ok" : "error",
    items: programs.filter((program) => program.title && program.url).map(programToItem),
    errors,
  };
}

export async function scrapeDisneyCatalog() {
  const listed = await listCatalogPrograms();
  const programs = {};
  const errors = [...listed.errors];
  await mapLimit(listed.programs, 5, async (listedProgram) => {
    try {
      const details = await fetchProgramDetails(listedProgram.id);
      if (details?.skip) return;
      programs[listedProgram.path] = mergeProgram(listedProgram, details, listingFingerprint(listedProgram));
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
    }
  });
  return { programs, errors, listed: listed.programs.length };
}

function mergeProgram(listed, details, fingerprint) {
  const title = details?.title || listed.title || listed.id;
  return {
    id: listed.id,
    path: listed.path,
    title,
    url: details?.url || programUrl(listed.id),
    image: posterUrl(details?.image) || details?.image || null,
    synopsis: details?.synopsis || "",
    publishedAt: details?.publishedAt || null,
    type: details?.type || "series",
    genres: details?.genres || [],
    isFree: false,
    fingerprint,
    fetchedAt: new Date().toISOString(),
  };
}

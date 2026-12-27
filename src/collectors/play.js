import { resolve } from "node:path";
import { readJson, writeJson } from "../lib/http.js";
import {
  fetchProgramDetails,
  isKinepolisProgram,
  listCatalogPrograms,
  listingFingerprint,
  mapLimit,
  programToItem,
  programUrl,
} from "../lib/play-api.js";

const root = resolve(import.meta.dirname, "../..");
const snapshotPath = resolve(root, "data/cache/play-catalog.json");

export async function collectPlay({ mode } = {}) {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {}, skippedPages: {} };
  const requested = mode || process.env.KIJKWAAR_PLAY_MODE || "";
  const hasSnapshot = Object.keys(snapshot.programs || {}).length > 0;
  const runMode = requested === "full" || requested === "incremental" ? requested : hasSnapshot ? "incremental" : "full";

  const listed = await listCatalogPrograms();
  if (!listed.programs.length) {
    return {
      provider: "play",
      status: "error",
      items: [],
      errors: listed.errors.length ? listed.errors : ["Play gaf geen catalogustitels terug."],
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

  await mapLimit(listed.programs, 6, async (listedProgram) => {
    const fingerprint = listingFingerprint(listedProgram);
    const prior = previous[listedProgram.path];
    const priorSkip = previousSkipped[listedProgram.path];
    const kinepolis = isKinepolisProgram(listedProgram) || isKinepolisProgram(prior || {});
    const canReuseProgram =
      runMode === "incremental" &&
      !kinepolis &&
      prior &&
      prior.fingerprint === fingerprint &&
      prior.title &&
      prior.url;
    const canReuseSkip = runMode === "incremental" && !kinepolis && priorSkip && priorSkip.fingerprint === fingerprint;

    if (canReuseProgram) {
      nextPrograms[listedProgram.path] = { ...prior, fingerprint };
      reused += 1;
      return;
    }
    if (canReuseSkip) {
      nextSkipped[listedProgram.path] = { ...priorSkip, fingerprint };
      skipped += 1;
      return;
    }

    try {
      const details = await fetchProgramDetails(listedProgram.path, listedProgram);
      if (details?.skip) {
        nextSkipped[listedProgram.path] = { path: listedProgram.path, fingerprint, reason: details.reason || "overgeslagen" };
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

  console.log(`Play ${runMode}: ${programs.length} titels, ${fetched} nieuw of gewijzigd, ${reused} hergebruikt, ${skipped} overgeslagen`);

  return {
    provider: "play",
    status: programs.length ? "ok" : "error",
    items: programs.filter((program) => program.title && program.url).map(programToItem),
    errors,
  };
}

export async function scrapePlayCatalog() {
  const listed = await listCatalogPrograms();
  const programs = {};
  const errors = [...listed.errors];
  await mapLimit(listed.programs, 6, async (listedProgram) => {
    try {
      const details = await fetchProgramDetails(listedProgram.path, listedProgram);
      if (details?.skip) return;
      programs[listedProgram.path] = mergeProgram(listedProgram, details, listingFingerprint(listedProgram));
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
    }
  });
  return { programs, errors, listed: listed.programs.length };
}

function mergeProgram(listed, details, fingerprint) {
  const title = details?.title || listed.title || listed.path;
  return {
    path: listed.path,
    title,
    url: details?.url || programUrl(listed.path),
    image: details?.image || listed.image || null,
    synopsis: details?.synopsis || "",
    publishedAt: details?.publishedAt || null,
    type: details?.type || (listed.subtype === "movie" ? "film" : "series"),
    genres: details?.genres || [],
    brandName: details?.brandName || listed.brandName || "",
    kinepolis: Boolean(details?.kinepolis) || isKinepolisProgram({ ...listed, ...details, path: listed.path }),
    price: details?.price || details?.rentPrice || null,
    rentPrice: details?.rentPrice || details?.price || null,
    buyPrice: details?.buyPrice || null,
    isFree: (Boolean(details?.kinepolis) || isKinepolisProgram({ ...listed, ...details, path: listed.path })) ? false : details?.isFree !== false,
    fingerprint,
    fetchedAt: new Date().toISOString(),
  };
}

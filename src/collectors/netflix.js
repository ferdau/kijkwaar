import { resolve } from "node:path";
import { readJson, writeJson } from "../lib/http.js";
import {
  fetchProgramDetails,
  listCatalogPrograms,
  listingFingerprint,
  mapLimit,
  programToItem,
  programUrl,
} from "../lib/netflix-api.js";

const root = resolve(import.meta.dirname, "../..");
const snapshotPath = resolve(root, "data/cache/netflix-catalog.json");

export async function collectNetflix(chromePath, { mode } = {}) {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {}, skippedPages: {} };
  const requested = mode || process.env.KIJKWAAR_NETFLIX_MODE || "";
  const hasSnapshot = Object.keys(snapshot.programs || {}).length > 0;
  const runMode = requested === "full" || requested === "incremental" ? requested : hasSnapshot ? "incremental" : "full";

  const listed = await listCatalogPrograms({ chromePath });
  console.log(`Netflix lijst: ${listed.programs.length} titels uit ${listed.listedGenres || 0} genrepagina's`);
  if (!listed.programs.length) {
    return {
      provider: "netflix",
      status: "error",
      items: [],
      errors: listed.errors.length ? listed.errors : ["Netflix gaf geen catalogustitels terug."],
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
    const canReuseProgram =
      runMode === "incremental" &&
      prior &&
      prior.title &&
      prior.url &&
      (prior.fingerprint === fingerprint || listingFingerprint(prior) === fingerprint);
    const canReuseSkip = runMode === "incremental" && priorSkip && priorSkip.fingerprint === fingerprint;

    if (canReuseProgram) {
      nextPrograms[listedProgram.path] = {
        ...prior,
        title: listedProgram.title || prior.title,
        url: listedProgram.url || prior.url,
        image: listedProgram.image || prior.image,
        type: listedProgram.type || prior.type,
        fingerprint,
      };
      reused += 1;
      return;
    }
    if (canReuseSkip) {
      nextSkipped[listedProgram.path] = { ...priorSkip, fingerprint };
      skipped += 1;
      return;
    }

    try {
      const details = await fetchProgramDetails(listedProgram.path, listedProgram, { chromePath });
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
      else nextPrograms[listedProgram.path] = mergeProgram(listedProgram, null, fingerprint);
    }
  });

  const programs = Object.values(nextPrograms).sort((a, b) => a.title.localeCompare(b.title, "nl"));
  await writeJson(snapshotPath, {
    generatedAt: new Date().toISOString(),
    mode: runMode,
    listed: listed.programs.length,
    listedGenres: listed.listedGenres || 0,
    fetched,
    reused,
    skipped,
    programs: nextPrograms,
    skippedPages: nextSkipped,
  });

  console.log(
    `Netflix ${runMode}: ${programs.length} titels, ${fetched} nieuw of gewijzigd, ${reused} hergebruikt, ${skipped} overgeslagen`,
  );

  return {
    provider: "netflix",
    status: programs.length ? "ok" : "error",
    items: programs.filter((program) => program.title && program.url).map(programToItem),
    errors,
  };
}

export async function scrapeNetflixCatalog(chromePath) {
  const listed = await listCatalogPrograms({ chromePath });
  console.log(`Netflix lijst: ${listed.programs.length} titels uit ${listed.listedGenres || 0} genrepagina's`);
  const programs = {};
  const errors = [...listed.errors];
  await mapLimit(listed.programs, 6, async (listedProgram) => {
    try {
      const details = await fetchProgramDetails(listedProgram.path, listedProgram, { chromePath });
      if (details?.skip) return;
      programs[listedProgram.path] = mergeProgram(listedProgram, details, listingFingerprint(listedProgram));
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      programs[listedProgram.path] = mergeProgram(listedProgram, null, listingFingerprint(listedProgram));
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
    type: details?.type || listed.type || "series",
    genres: details?.genres || listed.genres || [],
    isFree: false,
    fingerprint,
    fetchedAt: new Date().toISOString(),
  };
}

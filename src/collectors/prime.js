import { resolve } from "node:path";
import { readJson, writeJson } from "../lib/http.js";
import {
  fetchProgramDetails,
  includedWithPrime,
  listCatalogPrograms,
  listingFingerprint,
  mapLimit,
  programToItem,
  programUrl,
} from "../lib/prime-api.js";

const root = resolve(import.meta.dirname, "../..");
const snapshotPath = resolve(root, "data/cache/prime-catalog.json");

export async function collectPrime(chromePath, { mode } = {}) {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {}, skippedPages: {} };
  const requested = mode || process.env.KIJKWAAR_PRIME_MODE || "";
  const hasSnapshot = Object.keys(snapshot.programs || {}).length > 0;
  const runMode = requested === "full" || requested === "incremental" ? requested : hasSnapshot ? "incremental" : "full";

  const listed = await listCatalogPrograms({ chromePath });
  listed.programs = listed.programs.filter(includedWithPrime);
  const belgian = !listed.territory || listed.territory === "BE";
  if (!listed.programs.length || !belgian) {
    const kept = Object.values(snapshot.programs || {}).filter((program) => program.title && program.url);
    return {
      provider: "prime",
      status: kept.length ? "limited" : "error",
      items: kept.map(programToItem),
      errors: listed.errors.length ? listed.errors : ["Prime Video gaf geen catalogustitels terug."],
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
  let done = 0;

  await mapLimit(listed.programs, 4, async (listedProgram) => {
    const fingerprint = listingFingerprint(listedProgram);
    const prior = previous[listedProgram.path];
    const priorSkip = previousSkipped[listedProgram.path];
    const canReuseProgram =
      runMode === "incremental" &&
      prior &&
      prior.fingerprint === fingerprint &&
      prior.title &&
      prior.url;
    const canReuseSkip = runMode === "incremental" && priorSkip && priorSkip.fingerprint === fingerprint;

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
      const details = await fetchProgramDetails(listedProgram.compactId, listedProgram, { chromePath });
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
      else nextPrograms[listedProgram.path] = mergeProgram(listedProgram, listedProgram, fingerprint);
    }
    done += 1;
    if (done % 500 === 0) {
      console.log(`Prime Video ${runMode}: ${done}/${listed.programs.length} titelpagina's`);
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
    territory: listed.territory || "BE",
    programs: nextPrograms,
    skippedPages: nextSkipped,
  });

  console.log(
    `Prime Video ${runMode}: ${programs.length} titels, ${fetched} nieuw of gewijzigd, ${reused} hergebruikt, ${skipped} overgeslagen`,
  );

  return {
    provider: "prime",
    status: programs.length ? "ok" : "error",
    items: programs.filter((program) => program.title && program.url).map(programToItem),
    errors,
  };
}

export async function scrapePrimeCatalog(chromePath) {
  const listed = await listCatalogPrograms({ chromePath });
  listed.programs = listed.programs.filter(includedWithPrime);
  const programs = {};
  const errors = [...listed.errors];
  let done = 0;
  await mapLimit(listed.programs, 4, async (listedProgram) => {
    try {
      const details = await fetchProgramDetails(listedProgram.compactId, listedProgram, { chromePath });
      if (details?.skip) return;
      programs[listedProgram.path] = mergeProgram(listedProgram, details, listingFingerprint(listedProgram));
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      programs[listedProgram.path] = mergeProgram(listedProgram, listedProgram, listingFingerprint(listedProgram));
    }
    done += 1;
    if (done % 500 === 0) console.log(`Prime Video scrape: ${done}/${listed.programs.length} titelpagina's`);
  });
  return { programs, errors, listed: listed.programs.length };
}

function mergeProgram(listed, details, fingerprint) {
  const title = details?.title || listed.title;
  const compactId = details?.compactId || listed.compactId;
  return {
    path: listed.path,
    titleId: details?.titleId || listed.titleId || "",
    compactId,
    title,
    url: details?.url || listed.url || programUrl(compactId),
    image: details?.image || listed.image || null,
    synopsis: details?.synopsis || listed.synopsis || "",
    publishedAt: details?.publishedAt || listed.publishedAt || null,
    type: details?.type || listed.type || "series",
    genres: details?.genres || listed.genres || [],
    offer: details?.offer || listed.offer || "",
    isFree: false,
    fingerprint,
    fetchedAt: new Date().toISOString(),
  };
}

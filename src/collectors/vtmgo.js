import { resolve } from "node:path";
import { readJson, writeJson } from "../lib/http.js";
import {
  fetchProgramDetails,
  listCatalogPrograms,
  listPortraitImages,
  listingFingerprint,
  mapLimit,
  programToItem,
  programUrl,
} from "../lib/vtmgo-api.js";
import { applyPortraitImages } from "../lib/dpg-images.js";

const root = resolve(import.meta.dirname, "../..");
const snapshotPath = resolve(root, "data/cache/vtmgo-catalog.json");

export async function collectVtmGo({ mode } = {}) {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {} };
  const requested = mode || process.env.KIJKWAAR_VTMGO_MODE || "";
  const hasSnapshot = Object.keys(snapshot.programs || {}).length > 0;
  const runMode = requested === "full" || requested === "incremental" ? requested : hasSnapshot ? "incremental" : "full";

  const listed = await listCatalogPrograms();
  if (!listed.programs.length) {
    return {
      provider: "vtmgo",
      status: "error",
      items: [],
      errors: listed.errors.length ? listed.errors : ["VTM GO gaf geen catalogustitels terug."],
    };
  }

  const previous = snapshot.programs || {};
  const nextPrograms = {};
  const errors = [...listed.errors];
  let fetched = 0;
  let reused = 0;

  await mapLimit(listed.programs, 6, async (listedProgram) => {
    const fingerprint = listingFingerprint(listedProgram);
    const prior = previous[listedProgram.path];
    const canReuse =
      runMode === "incremental" &&
      prior &&
      prior.fingerprint === fingerprint &&
      prior.title &&
      prior.url &&
      prior.access;

    if (canReuse) {
      nextPrograms[listedProgram.path] = { ...prior, fingerprint };
      reused += 1;
      return;
    }

    try {
      const details = await fetchProgramDetails(listedProgram.path);
      nextPrograms[listedProgram.path] = mergeProgram(listedProgram, details, fingerprint);
      fetched += 1;
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      nextPrograms[listedProgram.path] = mergeProgram(listedProgram, prior, fingerprint);
    }
  });

  const portraits = await listPortraitImages();
  const upgraded = applyPortraitImages(nextPrograms, portraits);
  const programs = Object.values(nextPrograms).sort((a, b) => a.title.localeCompare(b.title, "nl"));
  await writeJson(snapshotPath, {
    generatedAt: new Date().toISOString(),
    mode: runMode,
    listed: listed.programs.length,
    fetched,
    reused,
    programs: nextPrograms,
  });

  console.log(`VTM GO ${runMode}: ${programs.length} titels, ${fetched} nieuw of gewijzigd, ${reused} hergebruikt, ${upgraded} portraitposters`);

  return {
    provider: "vtmgo",
    status: programs.length ? "ok" : "error",
    items: programs
      .filter((program) => program.title && program.access && program.access !== "streamz")
      .map(programToItem),
    errors,
  };
}

export async function scrapeVtmGoCatalog() {
  const listed = await listCatalogPrograms();
  const programs = {};
  const errors = [...listed.errors];
  await mapLimit(listed.programs, 6, async (listedProgram) => {
    try {
      const details = await fetchProgramDetails(listedProgram.path);
      programs[listedProgram.path] = mergeProgram(listedProgram, details, listingFingerprint(listedProgram));
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      programs[listedProgram.path] = mergeProgram(listedProgram, null, listingFingerprint(listedProgram));
    }
  });
  applyPortraitImages(programs, await listPortraitImages());
  return { programs, errors, listed: listed.programs.length };
}

function mergeProgram(listed, details, fingerprint) {
  const title = details?.title || listed.title || listed.slug;
  return {
    path: listed.path,
    title,
    url: details?.url || programUrl(listed.path),
    image: details?.image || null,
    landscapeImage: details?.image || null,
    synopsis: details?.synopsis || "",
    publishedAt: details?.publishedAt || null,
    type: details?.type || "series",
    genres: details?.genres || [],
    access: details?.access || "",
    fingerprint,
    fetchedAt: new Date().toISOString(),
  };
}

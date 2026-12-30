import { resolve } from "node:path";
import { readJson, writeJson } from "../lib/http.js";
import {
  fetchProgramDetails,
  listCatalogPrograms,
  listingFingerprint,
  mapLimit,
  programToItem,
  programUrl,
} from "../lib/streamz-api.js";
import { applyPortraitImages, isDpgPortraitUrl } from "../lib/dpg-images.js";

const root = resolve(import.meta.dirname, "../..");
const snapshotPath = resolve(root, "data/cache/streamz-catalog.json");

export async function collectStreamz(_chromePath, { mode } = {}) {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {} };
  const requested = mode || process.env.KIJKWAAR_STREAMZ_MODE || "";
  const hasSnapshot = Object.keys(snapshot.programs || {}).length > 0;
  const runMode = requested === "full" || requested === "incremental" ? requested : hasSnapshot ? "incremental" : "full";

  const listed = await listCatalogPrograms();
  if (!listed.programs.length) {
    return {
      provider: "streamz",
      status: "error",
      items: [],
      errors: listed.errors.length ? listed.errors : ["Streamz gaf geen catalogustitels terug."],
    };
  }

  const previous = snapshot.programs || {};
  const nextPrograms = {};
  const errors = [...listed.errors];
  let fetched = 0;
  let reused = 0;

  await mapLimit(listed.programs, 6, async (listedProgram) => {
    const fingerprint = listingFingerprint(listedProgram);
    const prior = previous[listedProgram.path] || findById(previous, listedProgram.path);
    const canReuse =
      runMode === "incremental" &&
      prior &&
      prior.fingerprint === fingerprint &&
      prior.title &&
      prior.url;

    if (canReuse) {
      nextPrograms[prior.path || listedProgram.path] = {
        ...prior,
        premiumPlus: Boolean(listedProgram.premiumPlus),
        comingSoon: Boolean(listedProgram.comingSoon),
        fingerprint,
      };
      reused += 1;
      return;
    }

    try {
      const details = await fetchProgramDetails(listedProgram.path, listedProgram);
      const merged = mergeProgram(listedProgram, details, fingerprint);
      nextPrograms[merged.path] = merged;
      fetched += 1;
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      const merged = mergeProgram(listedProgram, prior, fingerprint);
      nextPrograms[merged.path] = merged;
    }
  });

  const portraits = new Map(
    listed.programs.filter((program) => isDpgPortraitUrl(program.image)).map((program) => [program.path, program.image]),
  );
  const upgraded = applyPortraitImages(nextPrograms, portraits);
  const programs = Object.values(nextPrograms)
    .filter((program) => program.title && program.url)
    .sort((a, b) => a.title.localeCompare(b.title, "nl"));

  await writeJson(snapshotPath, {
    generatedAt: new Date().toISOString(),
    mode: runMode,
    listed: listed.programs.length,
    fetched,
    reused,
    programs: nextPrograms,
  });

  const plusCount = programs.filter((program) => program.premiumPlus).length;
  console.log(
    `Streamz ${runMode}: ${programs.length} titels (${programs.length - plusCount} Streamz, ${plusCount} Premium+), ${fetched} nieuw of gewijzigd, ${reused} hergebruikt, ${upgraded} portraitposters`,
  );

  return {
    provider: "streamz",
    status: programs.length >= 500 ? "ok" : programs.length ? "limited" : "error",
    items: programs.map(programToItem),
    errors,
  };
}

export async function scrapeStreamzCatalog() {
  const listed = await listCatalogPrograms();
  const programs = {};
  const errors = [...listed.errors];
  await mapLimit(listed.programs, 6, async (listedProgram) => {
    try {
      const details = await fetchProgramDetails(listedProgram.path, listedProgram);
      const merged = mergeProgram(listedProgram, details, listingFingerprint(listedProgram));
      programs[merged.path] = merged;
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      const merged = mergeProgram(listedProgram, null, listingFingerprint(listedProgram));
      programs[merged.path] = merged;
    }
  });
  applyPortraitImages(
    programs,
    new Map(listed.programs.filter((program) => isDpgPortraitUrl(program.image)).map((program) => [program.path, program.image])),
  );
  return { programs, errors, listed: listed.programs.length };
}

function findById(programs, path) {
  const id = String(path || "").split("~")[1];
  if (!id) return null;
  return Object.values(programs).find((program) => String(program.path || "").endsWith(`~${id}`)) || null;
}

function mergeProgram(listed, details, fingerprint) {
  const title = details?.title || listed?.title || listed?.path;
  const path = details?.path || listed?.path;
  return {
    path,
    title,
    url: details?.url || listed?.url || programUrl(path),
    image: details?.image || listed?.image || null,
    landscapeImage: details?.landscapeImage || listed?.landscapeImage || details?.image || null,
    synopsis: details?.synopsis || "",
    publishedAt: details?.publishedAt || null,
    type: details?.type || (listed?.typeHint === "film" ? "film" : "series"),
    genres: details?.genres || [],
    premiumPlus: Boolean(details?.premiumPlus || listed?.premiumPlus),
    comingSoon: Boolean(details?.comingSoon || listed?.comingSoon),
    fingerprint,
    fetchedAt: new Date().toISOString(),
  };
}

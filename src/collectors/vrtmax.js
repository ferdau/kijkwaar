import { resolve } from "node:path";
import { readJson, writeJson } from "../lib/http.js";
import {
  fetchProgramDetails,
  listCatalogPrograms,
  listingFingerprint,
  mapLimit,
  programToItem,
  programUrl,
} from "../lib/vrtmax-api.js";

const root = resolve(import.meta.dirname, "../..");
const snapshotPath = resolve(root, "data/cache/vrtmax-catalog.json");

export function isPublicVrtMaxUrl(url = "") {
  return /^https:\/\/www\.vrt\.be\/vrtmax\//i.test(String(url || ""));
}

export function isVrtMaxProgramUrl(url = "") {
  return /^https:\/\/www\.vrt\.be\/vrtmax\/a-z\/[^/?#]+\/?$/i.test(String(url || "")) && !/\/trailer\/?$/i.test(String(url || ""));
}

export function vrtMaxSearchUrl(title) {
  return `https://www.vrt.be/vrtmax/zoeken/?q=${encodeURIComponent(String(title || "").trim())}`;
}

export function pickVrtMaxWatchUrl(current, next) {
  const currentScore = vrtUrlScore(current);
  const nextScore = vrtUrlScore(next);
  if (nextScore > currentScore) return next;
  if (currentScore > 0) return current;
  return isPublicVrtMaxUrl(next) ? next : "";
}

export async function collectVrtMax({ mode } = {}) {
  const snapshot = (await readJson(snapshotPath, null)) || { programs: {} };
  const requested = mode || process.env.KIJKWAAR_VRTMAX_MODE || "";
  const hasSnapshot = Object.keys(snapshot.programs || {}).length > 0;
  const runMode = requested === "full" || requested === "incremental" ? requested : hasSnapshot ? "incremental" : "full";

  const listed = await listCatalogPrograms();
  if (!listed.programs.length) {
    return {
      provider: "vrtmax",
      status: "error",
      items: [],
      errors: listed.errors.length ? listed.errors : ["VRT MAX gaf geen catalogusprogramma's terug."],
    };
  }

  const previous = snapshot.programs || {};
  const nextPrograms = {};
  const errors = [...listed.errors];
  let fetched = 0;
  let reused = 0;

  await mapLimit(listed.programs, 4, async (listedProgram) => {
    const fingerprint = listingFingerprint(listedProgram);
    const prior = previous[listedProgram.path];
    const canReuse =
      runMode === "incremental" &&
      prior &&
      prior.fingerprint === fingerprint &&
      prior.title &&
      prior.url;

    if (canReuse) {
      nextPrograms[listedProgram.path] = {
        ...prior,
        genres: listedProgram.genres,
        contentTypes: listedProgram.contentTypes,
        brands: listedProgram.brands,
        fingerprint,
      };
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

  const programs = Object.values(nextPrograms).sort((a, b) => a.title.localeCompare(b.title, "nl"));
  await writeJson(snapshotPath, {
    generatedAt: new Date().toISOString(),
    mode: runMode,
    listed: listed.programs.length,
    fetched,
    reused,
    programs: nextPrograms,
  });

  console.log(`VRT MAX ${runMode}: ${programs.length} programma's, ${fetched} nieuw of gewijzigd, ${reused} hergebruikt`);

  return {
    provider: "vrtmax",
    status: programs.length ? "ok" : "error",
    items: programs.map(programToItem),
    errors,
  };
}

export async function scrapeVrtMaxCatalog() {
  const listed = await listCatalogPrograms();
  const programs = {};
  const errors = [...listed.errors];
  await mapLimit(listed.programs, 4, async (listedProgram) => {
    try {
      const details = await fetchProgramDetails(listedProgram.path);
      programs[listedProgram.path] = mergeProgram(listedProgram, details, listingFingerprint(listedProgram));
    } catch (error) {
      errors.push(`${listedProgram.path}: ${error.message}`);
      programs[listedProgram.path] = mergeProgram(listedProgram, null, listingFingerprint(listedProgram));
    }
  });
  return { programs, errors, listed: listed.programs.length };
}

function mergeProgram(listed, details, fingerprint) {
  const title = details?.title || listed.title;
  return {
    path: listed.path,
    title,
    url: details?.url || programUrl(listed.path),
    image: details?.image || listed.image || null,
    synopsis: details?.synopsis || listed.description || "",
    publishedAt: null,
    meta: unique([...(details?.meta || []), ...(listed.meta || [])]),
    genres: listed.genres || [],
    contentTypes: listed.contentTypes || [],
    brands: listed.brands || [],
    brand: details?.brand || "",
    fingerprint,
    fetchedAt: new Date().toISOString(),
  };
}

function vrtUrlScore(url) {
  if (isVrtMaxProgramUrl(url)) return 3;
  if (isPublicVrtMaxUrl(url)) return 2;
  if (!url || /themoviedb\.org/i.test(url)) return 0;
  return 1;
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

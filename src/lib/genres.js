import { resolve } from "node:path";
import { tmdbEnabled, tmdbGet } from "../collectors/tmdb.js";
import { guessGenres } from "./classify.js";
import { readJson, writeJson, sleep } from "./http.js";

const root = resolve(import.meta.dirname, "../..");
const cachePath = resolve(root, "data/cache/tmdb-genres.json");

export const GENRE_LABELS = {
  actie: "Actie",
  avontuur: "Avontuur",
  animatie: "Animatie",
  komedie: "Komedie",
  misdaad: "Misdaad",
  documentaire: "Documentaire",
  drama: "Drama",
  familie: "Familie",
  fantasie: "Fantasie",
  geschiedenis: "Geschiedenis",
  horror: "Horror",
  muziek: "Muziek",
  mysterie: "Mysterie",
  romantiek: "Romantiek",
  sciencefiction: "Sciencefiction",
  thriller: "Thriller",
  oorlog: "Oorlog",
  western: "Western",
  kinderen: "Kinderen",
  reality: "Reality",
  nieuws: "Nieuws",
  soap: "Soap",
  talkshow: "Talkshow",
  sport: "Sport",
};

const TMDB_GENRES = {
  12: ["avontuur"],
  14: ["fantasie"],
  16: ["animatie"],
  18: ["drama"],
  27: ["horror"],
  28: ["actie"],
  35: ["komedie"],
  36: ["geschiedenis"],
  37: ["western"],
  53: ["thriller"],
  80: ["misdaad"],
  99: ["documentaire"],
  878: ["sciencefiction"],
  9648: ["mysterie"],
  10402: ["muziek"],
  10749: ["romantiek"],
  10751: ["familie"],
  10752: ["oorlog"],
  10759: ["actie", "avontuur"],
  10762: ["kinderen"],
  10763: ["nieuws"],
  10764: ["reality"],
  10765: ["sciencefiction", "fantasie"],
  10766: ["soap"],
  10767: ["talkshow"],
  10768: ["oorlog"],
  10770: [],
};

const HINT_GENRES = new Set(["kinderen", "documentaire", "reality", "soap", "talkshow", "sport", "muziek"]);

const LOCAL_GENRES = {
  avontuur: "avontuur",
  docu: "documentaire",
  documentaire: "documentaire",
  drama: "drama",
  dramaserie: "drama",
  entertainment: "",
  kinderen: "kinderen",
  kids: "kinderen",
  ketnet: "kinderen",
  koken: "",
  komedie: "komedie",
  misdaad: "misdaad",
  misdaaddrama: "misdaad",
  muziek: "muziek",
  nieuws: "nieuws",
  reality: "reality",
  soap: "soap",
  spelprogramma: "",
  sport: "sport",
  "true-crime": "misdaad",
};

export function genresFromTmdbIds(ids = []) {
  return unique(ids.flatMap((id) => TMDB_GENRES[id] || []));
}

export function catalogGenres(genres = []) {
  return unique(
    genres
      .map((genre) => {
        const key = String(genre || "").toLowerCase();
        if (GENRE_LABELS[key]) return key;
        return LOCAL_GENRES[key] || "";
      })
      .filter(Boolean),
  );
}

export async function enrichGenres(titles) {
  if (!tmdbEnabled()) {
    for (const title of titles) {
      if (title.type === "film" || title.type === "series") title.genres = catalogGenres(title.genres);
    }
    return titles;
  }

  const cache = (await readJson(cachePath, {})) || {};
  let dirty = false;
  let lookups = 0;
  for (const title of titles) {
    if (title.type !== "film" && title.type !== "series") continue;
    const local = localGenres(title);
    const key = `${title.type}:${normalize(cleanTitle(title.title))}`;
    if (!(key in cache) || cache[key] == null) {
      const found = await lookupGenres(title);
      if (found === undefined) {
        title.genres = local;
        continue;
      }
      cache[key] = found;
      dirty = true;
      lookups += 1;
      if (lookups % 40 === 0) await writeJson(cachePath, cache);
      await sleep(40);
    }
    title.genres = unique([...(cache[key] || []), ...local]);
  }
  if (dirty) await writeJson(cachePath, cache);
  return titles;
}

function localGenres(title) {
  const guessed = catalogGenres(guessGenres(title.title, title.channel ? [title.channel] : []));
  const hinted = catalogGenres(title.genres).filter((genre) => HINT_GENRES.has(genre));
  return unique([...guessed, ...hinted]);
}

async function lookupGenres(title) {
  const path = title.type === "film" ? "/search/movie" : "/search/tv";
  const query = cleanTitle(title.title);
  if (!query) return null;
  let sawResponse = false;
  const results = [];
  for (const language of ["nl-BE", "en-US"]) {
    const data = await tmdbGet(path, { query, language, include_adult: "false" });
    if (!data) continue;
    sawResponse = true;
    results.push(...(data.results || []));
    await sleep(40);
  }
  const hit = bestMatch(query, results);
  if (hit) return genresFromTmdbIds(hit.genre_ids || []);
  return sawResponse ? null : undefined;
}

function bestMatch(query, results) {
  const needle = normalize(query);
  return [...results]
    .map((row) => ({
      row,
      score: Math.max(
        matchScore(needle, normalize(row.title || "")),
        matchScore(needle, normalize(row.name || "")),
        matchScore(needle, normalize(row.original_title || "")),
        matchScore(needle, normalize(row.original_name || "")),
      ),
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.row.vote_count || 0) - (a.row.vote_count || 0) ||
        belgianBoost(b.row) - belgianBoost(a.row) ||
        (b.row.popularity || 0) - (a.row.popularity || 0),
    )
    .find((item) => item.score >= 2)?.row;
}

function cleanTitle(title) {
  return String(title)
    .replace(/[“”"]/g, "")
    .replace(/\s+met audiodescriptie$/i, "")
    .replace(/\s+met VGT$/i, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalize(value) {
  return String(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[''`´ʻʾ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function belgianBoost(row) {
  return (row.origin_country || []).includes("BE") ? 1 : 0;
}

function matchScore(needle, hay) {
  if (!needle || !hay) return 0;
  if (needle === hay) return 3;
  const compactNeedle = needle.replace(/\s+/g, "");
  const compactHay = hay.replace(/\s+/g, "");
  if (compactNeedle === compactHay) return 3;
  if (hay.startsWith(needle) || needle.startsWith(hay) || compactHay.startsWith(compactNeedle) || compactNeedle.startsWith(compactHay)) return 2;
  if (hay.includes(needle) || needle.includes(hay)) return 1;
  return 0;
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

import { slugify } from "../lib/text.js";
import { guessGenres } from "../lib/classify.js";
import { catalogGenres, genresFromTmdbIds } from "../lib/genres.js";

const PROVIDER_IDS = {
  netflix: 8,
  disneyplus: 337,
  streamz: 1814,
  prime: 119,
  hbomax: 1899,
  appletv: 350,
  vrtmax: 312,
  vtmgo: 1909,
};

export function tmdbEnabled() {
  return Boolean(process.env.TMDB_API_KEY || process.env.TMDB_READ_TOKEN);
}

export async function tmdbGet(path, params = {}) {
  if (!tmdbEnabled()) return null;
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const headers = { accept: "application/json" };
  if (process.env.TMDB_READ_TOKEN) {
    headers.authorization = `Bearer ${process.env.TMDB_READ_TOKEN}`;
  } else {
    url.searchParams.set("api_key", process.env.TMDB_API_KEY);
  }
  const response = await fetch(url, { headers });
  if (!response.ok) return null;
  return response.json();
}

async function tmdbOverview(media, row) {
  const dutch = String(row.overview || "").trim();
  if (dutch) return dutch.slice(0, 600);
  if (!row.id) return "";
  const english = await tmdbGet(`/${media}/${row.id}`, { language: "en-US" });
  return String(english?.overview || "").trim().slice(0, 600);
}

export async function fetchJsonTmdb(provider) {
  const providerId = PROVIDER_IDS[provider];
  if (!tmdbEnabled() || !providerId) return [];
  const items = [];
  for (const media of ["tv", "movie"]) {
    for (let page = 1; page <= 4; page += 1) {
      const data = await tmdbGet(`/discover/${media}`, {
        watch_region: "BE",
        with_watch_providers: String(providerId),
        sort_by: "popularity.desc",
        language: "nl-BE",
        page: String(page),
      });
      for (const row of data?.results || []) {
        const title = row.title || row.name;
        if (!title) continue;
        items.push({
          title,
          type: media === "movie" ? "film" : "series",
          providers: [provider],
          url: `https://www.themoviedb.org/${media}/${row.id}/watch?locale=BE`,
          image: row.poster_path ? `https://image.tmdb.org/t/p/w342${row.poster_path}` : null,
          synopsis: await tmdbOverview(media, row),
          publishedAt: row.release_date || row.first_air_date || null,
          genres: catalogGenres([...genresFromTmdbIds(row.genre_ids || []), ...guessGenres(title)]),
          isFree: false,
          source: "tmdb",
          slugHint: slugify(title),
          tmdbId: row.id,
        });
      }
    }
  }
  return items;
}

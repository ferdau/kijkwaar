import { dumpDom } from "../lib/chrome.js";
import { fetchJsonTmdb, tmdbEnabled } from "./tmdb.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";

export async function collectDisney(chromePath) {
  if (tmdbEnabled()) {
    const items = await fetchJsonTmdb("disneyplus");
    if (items.length) {
      return { provider: "disneyplus", status: "ok", items, errors: [] };
    }
  }

  try {
    const html = await dumpDom("https://www.disneyplus.com/nl-be", { chromePath, budgetMs: 14000 });
    const alts = [...html.matchAll(/alt="([^"]{2,80})"/g)]
      .map((m) => decodeEntities(m[1]).trim())
      .filter((title) => title && !/logo|background|disney\+|^\d+\+$|icon|computer|console|mobile|tablet|devices|onetrust|powered by/i.test(title));
    const unique = [...new Set(alts)].slice(0, 30);
    const items = unique.map((title) => ({
      title,
      type: guessType(title),
      providers: ["disneyplus"],
      url: `https://www.disneyplus.com/nl-be/search?q=${encodeURIComponent(title)}`,
      image: null,
      synopsis: "",
      publishedAt: null,
      genres: guessGenres(title),
      isFree: false,
      source: "disneyplus",
      slugHint: slugify(title),
    }));
    return {
      provider: "disneyplus",
      status: items.length ? "limited" : "unsupported",
      items,
      errors: items.length
        ? ["Disney+ toont publiek vooral top 10. Volledige catalogus via TMDB als TMDB_API_KEY gezet is."]
        : ["Disney+-catalogus niet beschikbaar."],
    };
  } catch (error) {
    return { provider: "disneyplus", status: "unsupported", items: [], errors: [error.message] };
  }
}

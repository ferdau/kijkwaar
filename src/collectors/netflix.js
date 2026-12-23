import { dumpDom } from "../lib/chrome.js";
import { fetchJsonTmdb, tmdbEnabled } from "./tmdb.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres } from "../lib/classify.js";

export async function collectNetflix(chromePath) {
  if (tmdbEnabled()) {
    const items = await fetchJsonTmdb("netflix");
    if (items.length) {
      return { provider: "netflix", status: "ok", items, errors: [] };
    }
  }

  try {
    const html = await dumpDom("https://www.netflix.com/be/", { chromePath, budgetMs: 14000 });
    const titles = extractLandingTitles(html);
    const items = titles.map((title) => ({
      title,
      type: "series",
      providers: ["netflix"],
      url: `https://www.netflix.com/search?q=${encodeURIComponent(title)}`,
      image: null,
      synopsis: "",
      publishedAt: null,
      genres: guessGenres(title),
      isFree: false,
      source: "netflix",
      slugHint: slugify(title),
    }));
    return {
      provider: "netflix",
      status: items.length ? "limited" : "unsupported",
      items,
      errors: items.length
        ? [
            "Netflix heeft geen publieke catalogus-API. Zonder TMDB-sleutel tonen we alleen titels van de publieke landingspagina.",
          ]
        : ["Netflix-catalogus niet beschikbaar zonder TMDB_API_KEY of publieke titels."],
    };
  } catch (error) {
    return { provider: "netflix", status: "unsupported", items: [], errors: [error.message] };
  }
}

function extractLandingTitles(html) {
  const titles = new Set();
  const labeled = [...html.matchAll(/aria-label="([^"]{2,80})"/g)].map((m) => decodeEntities(m[1]));
  for (const label of labeled) {
    if (/registreer|privacy|cookie|volgende|sluiten|voorkeur/i.test(label)) continue;
    if (label.length > 2) titles.add(label.replace(/^Meer info over /i, ""));
  }
  const trending = html.split(/Trending/i)[1] || "";
  const textBits = [...trending.matchAll(/>([A-ZÀ-Ÿ][^<]{1,70})</g)].map((m) => decodeEntities(m[1]).trim());
  for (const bit of textBits.slice(0, 30)) {
    if (bit.split(" ").length <= 8) titles.add(bit);
  }
  return [...titles]
    .filter((title) => title.length > 1 && title.length < 70)
    .filter((title) => !NETFLIX_JUNK.test(title))
    .slice(0, 24);
}

const NETFLIX_JUNK =
  /bekijk|download|profielen|redenen|veelgestelde|netflix|opzeggen|kost|kijken\?|wat is|waar kan|kijk op|kijk overal|onetrust|powered by|registreer|privacy|cookie|volgende|sluiten|voorkeur|lidmaatschap|aan de slag|e-?mail|bel naar|vragen\?|0800|telefoon|wachtwoord|account/i;

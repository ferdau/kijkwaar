import { dumpDom } from "../lib/chrome.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";
import { fetchJsonTmdb, tmdbEnabled } from "./tmdb.js";

export async function collectStreamz(chromePath) {
  if (tmdbEnabled()) {
    const items = await fetchJsonTmdb("streamz");
    if (items.length) {
      return { provider: "streamz", status: "ok", items, errors: [] };
    }
  }

  try {
    const html = await dumpDom("https://www.streamz.be/", { chromePath, budgetMs: 12000 });
    const items = [];
    const seen = new Set();
    const re = /aria-label="([^"]{2,90}), ga naar de pagina op Streamz"/gi;
    let match;
    while ((match = re.exec(html))) {
      const title = decodeEntities(match[1]).trim();
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const slice = html.slice(Math.max(0, match.index - 400), match.index + 400);
      const href = slice.match(/href="(https:\/\/www\.streamz\.be[^"]+|\/[^"]+)"/);
      const img = slice.match(/alt="[^"]+"[^>]*src="([^"]+)"|src="([^"]+)"[^>]*alt="/);
      items.push({
        title,
        type: guessType(title),
        providers: ["streamz"],
        url: href
          ? href[1].startsWith("http")
            ? href[1]
            : `https://www.streamz.be${href[1]}`
          : `https://www.streamz.be/`,
        image: img ? img[1] || img[2] : null,
        synopsis: "",
        publishedAt: null,
        genres: guessGenres(title),
        isFree: false,
        source: "streamz",
        slugHint: slugify(title),
      });
    }
    return {
      provider: "streamz",
      status: items.length ? "limited" : "unsupported",
      items,
      errors: items.length
        ? ["Streamz toont publiek alleen een selectie. De volledige catalogus vraagt een login."]
        : ["Streamz-catalogus is niet publiek beschikbaar zonder login."],
    };
  } catch (error) {
    return {
      provider: "streamz",
      status: "unsupported",
      items: [],
      errors: [error.message],
    };
  }
}

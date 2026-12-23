import { dumpDom } from "../lib/chrome.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";
import { fetchJsonTmdb, tmdbEnabled } from "./tmdb.js";

const PAGES = [
  { url: "https://www.vrt.be/vrtmax/", hint: "" },
  { url: "https://www.vrt.be/vrtmax/series/", hint: "series" },
  { url: "https://www.vrt.be/vrtmax/films/", hint: "film" },
  { url: "https://www.vrt.be/vrtmax/docu/", hint: "documentaire" },
  { url: "https://www.vrt.be/vrtmax/kijk/", hint: "" },
  { url: "https://www.vrt.be/vrtmax/ketnet/", hint: "kinderen" },
  { url: "https://www.vrt.be/vrtmax/zoeken/", hint: "" },
];

const SKIP_TITLES = /^(toon menu|zoeken|scrol de lijst|kijk en luister)/i;

export async function collectVrtMax(chromePath) {
  const items = [];
  const errors = [];
  const seen = new Set();

  for (const page of PAGES) {
    try {
      const html = await dumpDom(page.url, { chromePath, budgetMs: 12000 });
      const cardRe = /<a\b([^>]*href="(\/vrtmax\/a-z\/[^"?#]+)"[^>]*)>([\s\S]*?)<\/a>/gi;
      let match;
      while ((match = cardRe.exec(html))) {
        const attrs = match[1];
        const path = match[2].endsWith("/") ? match[2] : `${match[2]}/`;
        if (path.includes("/trailer/") || seen.has(path)) continue;
        const inner = match[3];
        const title = decodeEntities(
          inner.match(/class="screenreader">([^<]{2,120})</)?.[1] ||
            attrs.match(/aria-label="([^"]{2,120})"/)?.[1] ||
            slugToTitle(path),
        ).trim();
        if (!title || SKIP_TITLES.test(title)) continue;
        seen.add(path);
        const imgMatch = inner.match(/https:\/\/images\.vrt\.be\/[^"' )]+/);
        items.push({
          title,
          type: page.hint === "film" ? "film" : guessType(title, [page.hint]),
          providers: ["vrtmax"],
          url: `https://www.vrt.be${path}`,
          image: imgMatch ? decodeEntities(imgMatch[0]) : null,
          synopsis: "",
          publishedAt: null,
          genres: guessGenres(title, page.hint ? [page.hint] : []),
          isFree: true,
          source: "vrtmax",
          slugHint: slugify(title),
        });
      }
    } catch (error) {
      errors.push(`${page.url}: ${error.message}`);
    }
  }

  if (tmdbEnabled()) {
    const extra = await fetchJsonTmdb("vrtmax").catch(() => []);
    const seenTitles = new Set(items.map((item) => item.title.toLowerCase()));
    for (const item of extra) {
      if (seenTitles.has(item.title.toLowerCase())) continue;
      seenTitles.add(item.title.toLowerCase());
      items.push(item);
    }
  }

  return {
    provider: "vrtmax",
    status: items.length ? "ok" : "error",
    items,
    errors,
  };
}

function slugToTitle(path) {
  const slug = path.split("/").filter(Boolean).pop() || "";
  return slug
    .replace(/-/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

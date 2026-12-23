import { dumpDom } from "../lib/chrome.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";

const PAGES = [
  { url: "https://www.vtmgo.be/vtmgo", hint: "" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/series", hint: "series" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/films", hint: "film" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/kids", hint: "kinderen" },
];

export async function collectVtmGo(chromePath) {
  const items = [];
  const errors = [];
  const seen = new Set();

  for (const page of PAGES) {
    try {
      const html = await dumpDom(page.url, { chromePath, budgetMs: 14000 });
      const re =
        /href="(\/vtmgo\/[^"]+)"[\s\S]{0,500}?figcaption[^>]*>([^<]{2,120})</gi;
      let match;
      while ((match = re.exec(html))) {
        const path = match[1];
        const title = decodeEntities(match[2]).trim();
        if (!path.includes("~") || seen.has(path) || !title) continue;
        seen.add(path);
        const slice = html.slice(match.index, match.index + 900);
        const img = slice.match(/https:\/\/images[^"' ]+persgroep[^"' ]+|https:\/\/images[^"' ]+/);
        const nearby = slice.toLowerCase();
        items.push({
          title,
          type:
            page.hint === "film" && !guessGenres(title, ["film"]).includes("nieuws")
              ? "film"
              : guessType(title, page.hint === "film" ? [] : [page.hint]),
          providers: nearby.includes("streamz") ? ["vtmgo", "streamz"] : ["vtmgo"],
          url: `https://www.vtmgo.be${path}`,
          image: img ? decodeEntities(img[0]) : null,
          synopsis: "",
          publishedAt: nearby.includes("nieuw") ? new Date().toISOString() : null,
          genres: guessGenres(title, page.hint ? [page.hint] : []),
          isFree: !nearby.includes("vtm go+") && !nearby.includes("streamz"),
          source: "vtmgo",
          slugHint: slugify(title),
        });
      }
    } catch (error) {
      errors.push(`${page.url}: ${error.message}`);
    }
  }

  return {
    provider: "vtmgo",
    status: items.length ? "ok" : "limited",
    items,
    errors,
  };
}

import { fetchText } from "../lib/http.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";

const SKIP = new Set([
  "app",
  "archief",
  "zoeken",
  "login",
  "live-kijken",
  "tv-gids",
  "inschrijven",
  "mijn-items",
  "playkinepolis",
  "advent-calendar",
  "crime",
]);

export async function collectPlay() {
  const html = await fetchText("https://www.play.tv/");
  const items = [];
  const seen = new Set();
  const cardRe = /<a\b([^>]*href="\/([a-z0-9][a-z0-9\-]{1,90})"[^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = cardRe.exec(html))) {
    const attrs = match[1];
    const slug = match[2];
    const inner = match[3];
    if (SKIP.has(slug) || seen.has(slug)) continue;
    const label = attrs.match(/aria-label="([^"]+)"/)?.[1];
    const text = decodeEntities(inner.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    const title = decodeEntities(label || text).trim();
    if (title.length < 2 || /^(nieuw|vanaf|volledige reeks|\d+\+)$/i.test(title)) continue;
    seen.add(slug);
    const nearby = `${attrs} ${inner}`.toLowerCase();
    const type = nearby.includes("movie") || nearby.includes("film") ? "film" : guessType(title);
    const image = inner.match(/src="(https:\/\/images\.play\.tv\/[^"]+)"/)?.[1] || null;
    items.push({
      ...makeItem({ title, slug, type, nearby }),
      image: image ? decodeEntities(image) : null,
    });
  }

  if (items.length < 20) {
    const slugRe = /href="\/([a-z0-9][a-z0-9\-]{2,90})"/g;
    while ((match = slugRe.exec(html))) {
      const slug = match[1];
      if (SKIP.has(slug) || seen.has(slug)) continue;
      seen.add(slug);
      const title = slug
        .split("-")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
      items.push(makeItem({ title, slug, type: guessType(title), nearby: "" }));
    }
  }

  return {
    provider: "play",
    status: items.length ? "ok" : "error",
    items: items.slice(0, 220),
    errors: items.length ? [] : ["Geen Play-titels gevonden op de publieke homepage."],
  };
}

function makeItem({ title, slug, type, nearby }) {
  const genres = guessGenres(title, nearby.includes("docu") ? ["documentaire"] : []);
  return {
    title,
    type,
    providers: nearby.includes("streamz") ? ["play", "streamz"] : ["play"],
    url: `https://www.play.tv/${slug}`,
    image: null,
    synopsis: "",
    publishedAt: nearby.includes("nieuw") ? new Date().toISOString() : null,
    genres,
    isFree: !nearby.includes("streamz"),
    source: "play",
    slugHint: slugify(title),
  };
}

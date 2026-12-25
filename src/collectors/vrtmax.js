import { resolve } from "node:path";
import { dumpDom } from "../lib/chrome.js";
import { readJson, writeJson } from "../lib/http.js";
import { decodeEntities, normalizeTitle, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";
import { fetchJsonTmdb, tmdbEnabled } from "./tmdb.js";

const root = resolve(import.meta.dirname, "../..");
const cachePath = resolve(root, "data/cache/vrtmax-urls.json");
const CACHE_MS = 7 * 24 * 60 * 60 * 1000;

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
const MISSING_PAGE = /pagina niet gevonden|lijkt verloren/i;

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
    const seenTitles = new Set(items.map((item) => normalizeTitle(item.title)));
    const cache = (await readJson(cachePath, {})) || {};
    let dirty = false;
    for (const item of extra) {
      const key = normalizeTitle(item.title);
      if (!key || seenTitles.has(key)) continue;
      seenTitles.add(key);
      const resolved = await resolvePublicVrtMaxUrl(item.title, chromePath, cache, item.slugHint);
      dirty = dirty || resolved.dirty;
      items.push({
        ...item,
        url: resolved.url,
      });
    }
    if (dirty) await writeJson(cachePath, cache);
  }

  return {
    provider: "vrtmax",
    status: items.length ? "ok" : "error",
    items,
    errors,
  };
}

export async function resolvePublicVrtMaxUrl(title, chromePath, cache = {}, slugHint = "") {
  const key = normalizeTitle(title);
  const cached = cache[key];
  if (cached?.url && isPublicVrtMaxUrl(cached.url) && Date.now() - (cached.at || 0) < CACHE_MS) {
    return { url: cached.url, dirty: false };
  }

  if (chromePath) {
    for (const slug of slugCandidates(title, slugHint)) {
      const url = `https://www.vrt.be/vrtmax/a-z/${slug}/`;
      try {
        const html = await dumpDom(url, { chromePath, budgetMs: 10000 });
        if (programPageMatches(html, title)) {
          cache[key] = { url, at: Date.now() };
          return { url, dirty: true };
        }
      } catch {
        // Probeer de volgende publieke pagina.
      }
    }

    const searchUrl = vrtMaxSearchUrl(title);
    try {
      const html = await dumpDom(searchUrl, { chromePath, budgetMs: 12000 });
      const found = programFromSearch(html, title);
      if (found) {
        cache[key] = { url: found, at: Date.now() };
        return { url: found, dirty: true };
      }
    } catch {
      // Val terug op de publieke zoekpagina.
    }
  }

  const fallback = vrtMaxSearchUrl(title);
  cache[key] = { url: fallback, at: Date.now() };
  return { url: fallback, dirty: true };
}

function slugCandidates(title, slugHint) {
  const raw = String(title || "");
  return [...new Set([
    slugHint,
    slugify(raw),
    slugify(raw.replace(/\./g, "")),
    slugify(raw.replace(/['’]/g, "")),
  ].filter(Boolean))];
}

function programPageMatches(html, title) {
  if (MISSING_PAGE.test(html)) return false;
  const names = [
    html.match(/property="og:title" content="([^"]+)"/i)?.[1],
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1],
    (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "").replace(/<[^>]+>/g, " "),
  ]
    .map((value) => decodeEntities(String(value || "")).replace(/\s*\|\s*VRT MAX$/i, "").replace(/\s+/g, " ").trim())
    .filter((value) => value && !/^VRT MAX$/i.test(value));
  return names.some((name) => titlesEqual(title, name));
}

function programFromSearch(html, title) {
  const cardRe = /<a\b([^>]*href="(\/vrtmax\/a-z\/[^"?#]+)"[^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = cardRe.exec(html))) {
    const path = match[2].endsWith("/") ? match[2] : `${match[2]}/`;
    if (!isVrtMaxProgramUrl(`https://www.vrt.be${path}`)) continue;
    const inner = match[3];
    const label = decodeEntities(
      inner.match(/class="screenreader">([^<]{2,120})</)?.[1] ||
        match[1].match(/aria-label="([^"]{2,120})"/)?.[1] ||
        "",
    ).trim();
    if (label && titlesEqual(title, label)) return `https://www.vrt.be${path}`;
  }
  return "";
}

function titlesEqual(left, right) {
  const a = compactTitle(left);
  const b = compactTitle(right);
  return Boolean(a && b && a === b);
}

function compactTitle(value) {
  return normalizeTitle(value).replace(/\s+/g, "");
}

function vrtUrlScore(url) {
  if (isVrtMaxProgramUrl(url)) return 3;
  if (isPublicVrtMaxUrl(url)) return 2;
  if (!url || /themoviedb\.org/i.test(url)) return 0;
  return 1;
}

function slugToTitle(path) {
  const slug = path.split("/").filter(Boolean).pop() || "";
  return slug
    .replace(/-/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

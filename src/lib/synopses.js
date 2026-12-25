import { resolve } from "node:path";
import { dumpDom } from "./chrome.js";
import { fetchText, readJson, writeJson, sleep } from "./http.js";
import { decodeEntities, slugify } from "./text.js";
import { tmdbEnabled, tmdbGet } from "../collectors/tmdb.js";

const root = resolve(import.meta.dirname, "../..");
const cachePath = resolve(root, "data/cache/synopses.json");

const GENERIC =
  /kijk alles van vtm|play, dat zijn al je favoriete|geen beschrijving|privacy gate|veel kijkplezier|^zoekt u iets\??$|^\.+$/i;
const SKIP = /geen uitzending|wordt aangekondigd|erediensten/i;
const MISSING_PAGE = /pagina niet gevonden|lijkt verloren|privacy gate/i;

export async function enrichSynopses(titles, { chromePath } = {}) {
  const cache = (await readJson(cachePath, {})) || {};
  let dirty = false;
  let lookups = 0;

  const pending = titles.filter(
    (title) => ["series", "film"].includes(title.type) && !usableSynopsis(title.synopsis) && !SKIP.test(title.title),
  );

  for (const title of pending) {
    const synopsis = await lookupSynopsis(title, titles, cache, chromePath, () => {
      lookups += 1;
      dirty = true;
    });
    if (synopsis) title.synopsis = synopsis;
    if (lookups && lookups % 40 === 0) await writeJson(cachePath, cache);
  }

  if (dirty) await writeJson(cachePath, cache);
  const missing = titles.filter((title) => ["series", "film"].includes(title.type) && !usableSynopsis(title.synopsis)).length;
  console.log(`Omschrijvingen: nog ${missing} series/films zonder tekst`);
  return titles;
}

async function lookupSynopsis(title, titles, cache, chromePath, markDirty) {
  for (const page of providerPages(title)) {
    const synopsis = await fromCache(cache, `page:${page.url}`, () => lookupPage(page, title, chromePath), markDirty);
    if (synopsis) return synopsis;
  }

  if (tmdbEnabled()) {
    const direct = tmdbRef(title);
    if (direct) {
      const byId = await fromCache(cache, `tmdbid:${direct.media}:${direct.id}`, () => lookupTmdbId(direct.media, direct.id), markDirty);
      if (byId) return byId;
    }
    for (const query of queryTitles(title)) {
      const tmdb = await fromCache(cache, `tmdb:${title.type}:${normalize(query)}`, () => lookupTmdb(title, query), markDirty);
      if (tmdb) return tmdb;
    }
  }

  for (const query of queryTitles(title)) {
    const wiki = await fromCache(cache, `wiki:${normalize(query)}`, () => lookupWikipedia(query), markDirty);
    if (wiki) return wiki;
  }

  return siblingSynopsis(title, titles);
}

async function fromCache(cache, key, loader, markDirty) {
  if (!key || key.endsWith(":null") || key.endsWith(":")) return "";
  if (cache[key]) return cache[key];
  const value = (await loader()) || "";
  cache[key] = value;
  markDirty();
  await sleep(40);
  return value;
}

async function lookupPage(page, title, chromePath) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const html = page.chrome
        ? chromePath
          ? await dumpDom(page.url, { chromePath, budgetMs: 10000 })
          : ""
        : await fetchText(page.url);
      if (!html) return "";
      if (/privacy gate/i.test(html.match(/<title>([^<]+)/)?.[1] || "")) {
        await sleep(250);
        continue;
      }
      if (!pageMatches(title, page.url, html, page.trusted)) return "";
      return extractSynopsis(html);
    } catch {
      await sleep(200);
    }
  }
  return "";
}

async function lookupTmdb(title, query) {
  const paths = title.type === "film" ? ["/search/movie", "/search/multi"] : ["/search/tv", "/search/multi"];
  let best = null;
  for (const language of ["nl-BE", "en-US"]) {
    for (const path of paths) {
      const data = await tmdbGet(path, { query, language, include_adult: "false" });
      const hit = pickTmdb(title, data?.results || []);
      if (hit) {
        best = hit;
        break;
      }
    }
    if (best) break;
  }
  if (!best) return "";
  const media = best.media_type === "movie" || (best.media_type !== "tv" && title.type === "film") ? "movie" : "tv";
  return lookupTmdbId(media, best.id, best.overview);
}

async function lookupTmdbId(media, id, overview = "") {
  let text = usableSynopsis(overview);
  if (text) return text;
  const dutch = await tmdbGet(`/${media}/${id}`, { language: "nl-BE" });
  text = usableSynopsis(dutch?.overview);
  if (text) return text;
  const english = await tmdbGet(`/${media}/${id}`, { language: "en-US" });
  return usableSynopsis(english?.overview);
}

function tmdbRef(title) {
  for (const url of Object.values(title.links || {})) {
    const match = String(url).match(/themoviedb\.org\/(movie|tv)\/(\d+)/i);
    if (match) return { media: match[1], id: match[2] };
  }
  return null;
}

function pickTmdb(title, results) {
  const needles = [...new Set([normalize(cleanTitle(title.title)), normalize(seriesName(title.title))].filter(Boolean))];
  const scored = results
    .filter((row) => row.media_type !== "person")
    .map((row) => ({
      row,
      score: Math.max(
        0,
        ...needles.flatMap((needle) => [
          titleScore(needle, normalize(row.title || "")),
          titleScore(needle, normalize(row.name || "")),
          titleScore(needle, normalize(row.original_title || "")),
          titleScore(needle, normalize(row.original_name || "")),
        ]),
      ),
      belgian: (row.origin_country || []).includes("BE") ? 1 : 0,
    }))
    .filter((item) => item.score >= 3)
    .sort((a, b) => b.score - a.score || b.belgian - a.belgian);
  if (!scored.length) return null;
  const exact = scored.filter((item) => item.score >= 3);
  const pool = exact.length ? exact : scored;
  const belgian = pool.find((item) => item.belgian);
  if (belgian) return belgian.row;
  if (exact.length > 1 && localProvider(title)) return null;
  return pool[0].row;
}

async function lookupWikipedia(title) {
  try {
    const search = JSON.parse(
      await fetchText(
        `https://nl.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(title)}&utf8=1&format=json&srlimit=3`,
      ),
    );
    for (const hit of search.query?.search || []) {
      if (titleScore(normalize(title), normalize(hit.title)) < 3) continue;
      const summary = JSON.parse(
        await fetchText(`https://nl.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`),
      );
      if (summary.type !== "standard") continue;
      const extract = usableSynopsis(summary.extract);
      if (extract) return extract;
    }
  } catch {
    return "";
  }
  return "";
}

function providerPages(title) {
  const pages = [];
  const play = playUrl(title);
  if (play) pages.push({ url: play, chrome: false, trusted: true });

  const vrt = vrtUrlFor(title);
  if (vrt) pages.push({ url: vrt, chrome: true, trusted: true });
  else if ((title.providers || []).includes("vrtmax")) {
    for (const slug of vrtSlugCandidates(title)) {
      pages.push({ url: `https://www.vrt.be/vrtmax/a-z/${slug}/`, chrome: true, trusted: false });
    }
  }

  const vtm = vtmUrlFor(title);
  if (vtm) pages.push({ url: vtm, chrome: true, trusted: true });

  const streamz = streamzUrlFor(title);
  if (streamz) pages.push({ url: streamz, chrome: true, trusted: true });

  return pages;
}

function playUrl(title) {
  const linked = title.links?.play;
  if (linked && /^https:\/\/www\.play\.tv\/[a-z0-9-]+\/?$/i.test(linked)) return linked.replace(/\/$/, "");
  return "";
}

function vrtUrlFor(title) {
  const linked = title.links?.vrtmax || "";
  return /https:\/\/www\.vrt\.be\/vrtmax\//i.test(linked) ? linked : "";
}

function vtmUrlFor(title) {
  const linked = title.links?.vtmgo || title.links?.vtmgoplus || title.links?.vtmcinema || "";
  return /https:\/\/www\.vtmgo\.be\/vtmgo\//i.test(linked) ? linked : "";
}

function streamzUrlFor(title) {
  const linked = title.links?.streamz || title.links?.streamzplus || "";
  return /https:\/\/www\.streamz\.be\//i.test(linked) ? linked : "";
}

function vrtSlugCandidates(title) {
  return [...new Set([title.slug, slugify(seriesName(title.title)), slugify(title.title)].filter(Boolean))];
}

function localProvider(title) {
  return (title.providers || []).some((id) => ["play", "vtmgo", "vtmgoplus", "vtmcinema", "vrtmax", "streamz", "streamzplus"].includes(id));
}

function pageMatches(title, url, html, trusted) {
  if (isMissingPage(html)) return false;
  const canonical = canonicalUrl(html);
  if (trusted && canonical && urlsMatch(canonical, url)) return true;
  const names = pageNames(html);
  if (!names.length) return Boolean(trusted && canonical && urlsMatch(canonical, url));
  const candidates = [title.title, seriesName(title.title), slugName(url)].filter(Boolean);
  return candidates.some((candidate) => names.some((name) => titlesMatch(candidate, name)));
}

function isMissingPage(html) {
  const names = pageNames(html).join(" ");
  if (MISSING_PAGE.test(names)) return true;
  return /^(vrt max|vtm go|streamz)$/i.test(cleanPageTitle(names));
}

function canonicalUrl(html) {
  return (
    html.match(/rel="canonical" href="([^"]+)"/i)?.[1] ||
    html.match(/property="og:url" content="([^"]+)"/i)?.[1] ||
    ""
  );
}

function urlsMatch(left, right) {
  return normalizeUrl(left) === normalizeUrl(right);
}

function normalizeUrl(value) {
  try {
    const url = new URL(decodeEntities(value));
    return `${url.origin}${url.pathname}`.replace(/\/$/, "").toLowerCase();
  } catch {
    return String(value || "").replace(/\/$/, "").toLowerCase();
  }
}

function pageNames(html) {
  return [
    html.match(/property="og:title" content="([^"]+)"/i)?.[1],
    html.match(/<title>([^<]+)/i)?.[1],
    (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "").replace(/<[^>]+>/g, " "),
  ]
    .map((value) => decodeEntities(String(value || "")).replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function extractSynopsis(html) {
  const candidates = [];
  for (const block of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    collectJsonDescriptions(block[1], candidates);
  }
  candidates.push(
    html.match(/property="og:description" content="([^"]*)"/i)?.[1] || "",
    html.match(/name="description" content="([^"]*)"/i)?.[1] || "",
    html.match(/name="twitter:description" content="([^"]*)"/i)?.[1] || "",
  );
  for (const candidate of candidates) {
    const text = usableSynopsis(candidate, 24);
    if (text) return text;
  }
  const fallbacks = [];
  const visible = html.match(/class="[^"]*description[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
  if (visible) fallbacks.push(visible);
  for (const match of html.matchAll(/"description"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    fallbacks.push(unescapeJson(match[1]));
  }
  for (const candidate of fallbacks) {
    const text = usableSynopsis(candidate, 40);
    if (text && /[.!?]/.test(text)) return text;
  }
  return "";
}

function collectJsonDescriptions(raw, candidates) {
  try {
    const data = JSON.parse(raw);
    walkJson(data, candidates);
  } catch {
    // Ongeldige JSON-LD negeren.
  }
}

function walkJson(value, candidates) {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) walkJson(item, candidates);
    return;
  }
  if (typeof value !== "object") return;
  if (typeof value.description === "string") candidates.push(value.description);
  for (const item of Object.values(value)) walkJson(item, candidates);
}

function siblingSynopsis(title, titles) {
  const keys = new Set(siblingKeys(title));
  if (!keys.size) return "";
  for (const other of titles) {
    if (other === title || other.slug === title.slug) continue;
    const synopsis = usableSynopsis(other.synopsis);
    if (!synopsis) continue;
    if (siblingKeys(other).some((key) => keys.has(key))) return synopsis;
  }
  return "";
}

function siblingKeys(title) {
  const keys = [];
  const vrt = vrtUrlFor(title).match(/\/vrtmax\/a-z\/([^/]+)/i)?.[1];
  if (vrt) keys.push(`vrt:${vrt}`);
  const series = normalize(seriesName(title.title));
  if (series.length >= 4) keys.push(`series:${series}`);
  return keys;
}

function queryTitles(title) {
  return [...new Set([cleanTitle(title.title), seriesName(title.title)].filter(Boolean))];
}

function usableSynopsis(value, minLength = 24) {
  const text = decodeEntities(String(value || ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\s+/g, " ")
    .replace(/\s*Bekijk alle afleveringen van .+? met VRT MAX via de site of app\.?$/i, "")
    .replace(/\s*Bekijk .+? met VRT MAX via de site of app\.?$/i, "")
    .trim();
  if (text.length < minLength || GENERIC.test(text)) return "";
  return text.length > 600 ? `${text.slice(0, 597).replace(/\s+\S*$/, "")}…` : text;
}

function titlesMatch(left, right) {
  const a = normalize(cleanPageTitle(left));
  const b = normalize(cleanPageTitle(right));
  if (!a || !b) return false;
  return a === b || b.startsWith(`${a} `) || a.startsWith(`${b} `);
}

function cleanPageTitle(value) {
  return cleanTitle(
    String(value || "")
      .replace(/\s+online kijken$/i, "")
      .replace(/\s*\|\s*(VRT MAX|VTM GO|Streamz|Play)\s*$/i, ""),
  );
}

function seriesName(title) {
  return cleanTitle(title)
    .replace(/\s+s\d+\s*[ae]\s*\d+$/i, "")
    .replace(/\s+s\d+e\d+$/i, "")
    .replace(/\s+(aflevering|afl\.?|episode|ep\.?)\s*\d+$/i, "")
    .trim();
}

function slugName(url) {
  try {
    const path = new URL(url).pathname;
    const vrt = path.match(/\/vrtmax\/a-z\/([^/]+)/i)?.[1];
    if (vrt) return vrt.replace(/-/g, " ");
    const last = path.split("/").filter(Boolean).pop() || "";
    return last.replace(/~.*$/, "").replace(/-/g, " ");
  } catch {
    return "";
  }
}

function cleanTitle(title) {
  return String(title || "")
    .replace(/\s+met audiodescriptie$/i, "")
    .replace(/\s+met VGT$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalize(value) {
  return String(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[''`´ʻʾ]/g, "")
    .replace(/\b([a-z])\./g, "$1")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b([a-z])\s+(?=[a-z]\b)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function titleScore(needle, hay) {
  if (!needle || !hay) return 0;
  if (needle === hay) return 3;
  if (hay.startsWith(`${needle} `) || needle.startsWith(`${hay} `)) return 2;
  if (hay.includes(needle) || needle.includes(hay)) return 1;
  return 0;
}

function unescapeJson(value) {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value;
  }
}

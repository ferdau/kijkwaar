import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { dumpDom } from "./chrome.js";
import { fetchText, readJson, writeJson, sleep } from "./http.js";
import { decodeEntities, slugify } from "./text.js";
import { tmdbEnabled, tmdbGet } from "../collectors/tmdb.js";

const root = resolve(import.meta.dirname, "../..");
const tmdbCachePath = resolve(root, "data/cache/tmdb-posters.json");
const vrtCachePath = resolve(root, "data/cache/vrt-posters.json");
const wikiCachePath = resolve(root, "data/cache/wiki-posters.json");
const playCachePath = resolve(root, "data/cache/play-posters.json");
const njamCachePath = resolve(root, "data/cache/njam-posters.json");

const TITLE_ALIASES = {
  "vrt nws journaal": ["Het Journaal", "VRT NWS journaal", "het-journaal"],
  "vrt nws laat": ["VRT NWS Laat", "vrt-nws-laat"],
  "vrt nws pano": ["Pano", "pano"],
  "vrt nws update": ["VRT NWS Update", "vrt-nws-update"],
  karrewiet: ["Karrewiet", "karrewiet"],
  "de week van karrewiet": ["Karrewiet", "karrewiet"],
  "fc de kampioenen": ["F.C. De Kampioenen", "f-c-de-kampioenen", "fc-de-kampioenen"],
  "f c de kampioenen": ["F.C. De Kampioenen", "f-c-de-kampioenen"],
  "mufasa de leeuwenkoning": ["Mufasa", "Mufasa: The Lion King"],
  "bad moms 2": ["A Bad Moms Christmas"],
  "ncis hawaii": ["NCIS: Hawaii", "NCIS Hawaii"],
  "draken beschermers van berk": ["Dragons: Defenders of Berk", "DreamWorks Dragons"],
  "draken drakenracers": ["Dragons: Race to the Edge", "DreamWorks Dragons"],
  "vloglab drama stories": ["Vloglab #Stories", "Vloglab"],
  "edmond lucy": ["Edmond et Lucy", "Edmond and Lucy"],
  "toet toet cory carson": ["Go! Go! Cory Carson", "Toet Toet Cory Carson"],
  "kerst met toet toet cory carson": ["Go! Go! Cory Carson"],
  "de warmste week": ["De Warmste Week"],
  sportweekend: ["Sportweekend"],
  "samson en marie": ["Samson en Marie", "Samson & Marie", "samson---marie", "samson-en-marie"],
  "mag ik zijn": ["Mag ik zijn?", "mag-ik-zijn-"],
  "mag ik zijn met audiodescriptie": ["Mag ik zijn?", "mag-ik-zijn-"],
  "switch bvs": ["switch"],
  "switch bv s": ["switch"],
};

const SKIP_LOOKUP = /geen uitzending|wordt aangekondigd|erediensten/i;
const LOTTERY_IMAGES = [
  { test: /eurodreams/i, image: "https://www.nationale-loterij.be/content/dam/opp/draw-games/eurodreams/brand-assets/game-store/balloon/edms-campaign-launch-gamestore-featured-tile.jpg" },
  { test: /euromillions/i, image: "https://www.nationale-loterij.be/content/dam/opp/draw-games/euromillions/brand-assets/game-store/euromillions-2024-gamestore-featured-tile.jpg" },
  { test: /joker|lotto/i, image: "https://www.nationale-loterij.be/content/dam/opp/draw-games/lotto/brand-assets/game-store/lotto-gamestore-featured-tile-car.jpg" },
];
const GENERIC_IMAGE = /vrt-max-logo|ytimg\.com|placeholder|android-chrome/i;

export async function enrichPosters(titles, { chromePath } = {}) {
  await mkdir(resolve(root, "data/cache"), { recursive: true });
  dropGenericImages(titles);
  dropMismatchedSharedImages(titles);
  reuseCatalogImages(titles);
  if (tmdbEnabled()) await fillFromTmdb(titles);
  reuseCatalogImages(titles);
  await fillFromPlay(titles);
  reuseCatalogImages(titles);
  await fillFromNjam(titles);
  reuseCatalogImages(titles);
  if (chromePath) await fillFromVrtMax(titles, chromePath);
  reuseCatalogImages(titles);
  fillFromLottery(titles);
  reuseCatalogImages(titles);
  await fillFromWikipedia(titles);
  reuseCatalogImages(titles);
  const missing = titles.filter((title) => !title.image && ["series", "film"].includes(title.type)).length;
  console.log(`Posters: nog ${missing} series/films zonder afbeelding`);
  return titles;
}

function dropGenericImages(titles) {
  for (const title of titles) {
    if (!["series", "film"].includes(title.type)) continue;
    if (title.image && GENERIC_IMAGE.test(title.image)) title.image = null;
  }
}

function dropMismatchedSharedImages(titles) {
  const groups = new Map();
  for (const title of titles) {
    if (!title.image || !["series", "film"].includes(title.type)) continue;
    const key = title.image.split("?")[0];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(title);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const unrelated = group.some((title, index) =>
      group.slice(index + 1).some((other) => !titlesShareIdentity(title, other)),
    );
    if (!unrelated) continue;
    const scored = group.map((title) => ({ title, score: imageAffinity(title.title, title.image) }));
    const max = Math.max(...scored.map((item) => item.score));
    for (const item of scored) {
      if (max === 0 || item.score < max) item.title.image = null;
    }
  }
}

function titlesShareIdentity(a, b) {
  const keys = new Set(imageKeys(a.title));
  return imageKeys(b.title).some((key) => keys.has(key));
}

function imageAffinity(title, image) {
  const file = decodeURIComponent(String(image || ""))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  const compact = normalize(cleanTitle(title)).replace(/\s+/g, "");
  if (compact.length >= 3 && file.includes(compact)) return 3;
  return normalize(cleanTitle(title))
    .split(" ")
    .filter((token) => token.length >= 4 && file.includes(token)).length;
}

function reuseCatalogImages(titles) {
  const byKey = new Map();
  for (const title of titles) {
    if (!title.image || !["series", "film"].includes(title.type) || GENERIC_IMAGE.test(title.image)) continue;
    for (const key of imageKeys(title.title)) {
      if (!byKey.has(key)) byKey.set(key, title.image);
    }
  }
  for (const title of titles) {
    if (title.image) continue;
    for (const key of imageKeys(title.title)) {
      if (byKey.has(key)) {
        title.image = byKey.get(key);
        break;
      }
    }
  }
}

async function fillFromTmdb(titles) {
  const cache = (await readJson(tmdbCachePath, {})) || {};
  let dirty = false;
  for (const title of titles) {
    if (title.image || !["series", "film"].includes(title.type) || SKIP_LOOKUP.test(title.title)) continue;
    const key = `${title.type}:${normalize(cleanTitle(title.title))}`;
    if (!(key in cache) || cache[key] == null) {
      const found = await lookupPoster(title);
      if (found === undefined) continue;
      cache[key] = found;
      dirty = true;
      await sleep(40);
    }
    if (cache[key]) title.image = cache[key];
  }
  if (dirty) await writeJson(tmdbCachePath, cache);
}

async function lookupPoster(title) {
  const queries = searchQueries(title.title);
  const paths = title.type === "film" ? ["/search/movie", "/search/multi", "/search/tv"] : ["/search/tv", "/search/multi", "/search/movie"];
  let sawResponse = false;
  for (const query of queries) {
    for (const language of ["nl-BE", "en-US"]) {
      for (const path of paths) {
        const data = await tmdbGet(path, { query, language, include_adult: "false" });
        if (!data) continue;
        sawResponse = true;
        const hit = bestPoster(query, data.results || []);
        if (hit) return `https://image.tmdb.org/t/p/w342${hit.poster_path}`;
      }
    }
  }
  return sawResponse ? null : undefined;
}

async function fillFromPlay(titles) {
  const cache = (await readJson(playCachePath, {})) || {};
  let dirty = false;
  for (const title of titles) {
    if (title.image || !["series", "film"].includes(title.type) || SKIP_LOOKUP.test(title.title)) continue;
    const urls = playUrls(title);
    for (const url of urls) {
      const slug = url.replace(/\/$/, "").split("/").pop();
      if (!(slug in cache) || cache[slug] == null) {
        cache[slug] = await lookupPlayImage(url, title.title);
        dirty = true;
        await sleep(40);
      }
      if (cache[slug]) {
        title.image = cache[slug];
        break;
      }
    }
  }
  if (dirty) await writeJson(playCachePath, cache);
}

function playUrls(title) {
  const urls = [];
  const linked = title.links?.play;
  if (linked && /^https:\/\/www\.play\.tv\/[a-z0-9-]+\/?$/i.test(linked)) urls.push(linked.replace(/\/$/, ""));
  const playChannel = (title.airings || []).some((airing) => /^Play[4-7]$/i.test(airing.channel || "")) || (title.providers || []).includes("play");
  if (playChannel) {
    for (const slug of playSlugs(title.title)) urls.push(`https://www.play.tv/${slug}`);
  }
  return [...new Set(urls)];
}

function playSlugs(title) {
  const cleaned = cleanTitle(title);
  const stripped = cleaned
    .replace(/\s+kerstspecial(\s+\d{4})?$/i, "")
    .replace(/\s+\d{4}$/i, "")
    .replace(/\s+\.\.$/, "")
    .trim();
  return [...new Set([
    slugify(cleaned),
    slugify(title),
    slugify(stripped),
    slugify(cleaned.replace(/^(de|het|een)\s+/i, "")),
    slugify(stripped.replace(/^(de|het|een)\s+/i, "")),
    slugify(cleaned.replace(/['’]/g, "")),
  ].filter(Boolean))];
}

async function lookupPlayImage(url, title) {
  try {
    const html = await fetchText(url);
    const pageTitle = decodeEntities(html.match(/<title>([^<]+)/)?.[1] || "");
    if (title && pageTitle && matchScore(normalize(cleanTitle(title)), normalize(pageTitle.replace(/\s+online kijken$/i, ""))) < 2) return null;
    const og = html.match(/property="og:image" content="([^"]+)"/)?.[1];
    const found = decodeEntities(og || "");
    if (!found || GENERIC_IMAGE.test(found) || !found.includes("images.play.tv")) return null;
    return found;
  } catch {
    return null;
  }
}

async function fillFromNjam(titles) {
  const cache = (await readJson(njamCachePath, {})) || {};
  let dirty = false;
  for (const title of titles) {
    if (title.image || !["series", "film"].includes(title.type) || SKIP_LOOKUP.test(title.title)) continue;
    const playChannel = (title.airings || []).some((airing) => /^Play[4-7]$/i.test(airing.channel || "")) || (title.providers || []).includes("play");
    if (!playChannel) continue;
    for (const slug of playSlugs(title.title)) {
      if (!(slug in cache) || cache[slug] == null) {
        cache[slug] = await lookupNjamImage(slug, title.title);
        dirty = true;
        await sleep(40);
      }
      if (cache[slug]) {
        title.image = cache[slug];
        break;
      }
    }
  }
  if (dirty) await writeJson(njamCachePath, cache);
}

async function lookupNjamImage(slug, title) {
  try {
    const html = await fetchText(`https://njam.tv/programmas/${slug}`);
    const pageTitle = decodeEntities(html.match(/<title>([^<]+)/)?.[1] || "");
    const hay = normalize(pageTitle.replace(/['’]/g, " ").replace(/\s+op njam!?$/i, ""));
    if (matchScore(normalize(cleanTitle(title)), hay) < 2) return null;
    const og = html.match(/https:\/\/images\.njam\.tv\/og-image\/[^"\s>]+/)?.[0] || html.match(/https:\/\/images\.njam\.tv\/full\/[^"\s>]+/)?.[0];
    return og || null;
  } catch {
    return null;
  }
}

async function fillFromVrtMax(titles, chromePath) {
  const cache = (await readJson(vrtCachePath, {})) || {};
  let dirty = false;
  let lookups = 0;
  const pending = titles.filter((title) => !title.image && looksFlemishPublic(title) && !SKIP_LOOKUP.test(title.title));
  for (const title of pending) {
    const slugs = vrtSlugs(title.title, title.links?.vrtmax);
    let image = null;
    for (const slug of slugs) {
      if (!(slug in cache) || cache[slug] == null || GENERIC_IMAGE.test(cache[slug] || "")) {
        cache[slug] = await lookupVrtImage(slug, chromePath, title.title);
        dirty = true;
        lookups += 1;
        if (lookups % 8 === 0) await writeJson(vrtCachePath, cache);
      }
      if (cache[slug] && !GENERIC_IMAGE.test(cache[slug])) {
        image = cache[slug];
        break;
      }
    }
    if (image) title.image = image;
  }
  if (dirty) await writeJson(vrtCachePath, cache);
}

async function lookupVrtImage(slug, chromePath, title) {
  try {
    const html = await dumpDom(`https://www.vrt.be/vrtmax/a-z/${slug}/`, { chromePath, budgetMs: 10000 });
    const pageTitle =
      decodeEntities(html.match(/property="og:title" content="([^"]+)"/)?.[1] || "") ||
      decodeEntities(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() ||
      decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    if (!pageTitle || /^VRT MAX$/i.test(pageTitle.trim()) || /niet gevonden/i.test(pageTitle)) return null;
    const hay = normalize(pageTitle.replace(/\s*\|\s*VRT MAX$/i, ""));
    if (title && matchScore(normalize(cleanTitle(title)), hay) < 2) return null;
    const og = html.match(/property="og:image" content="([^"]+)"/)?.[1];
    const img = html.match(/https:\/\/images\.vrt\.be\/[^"' ]+/)?.[0];
    const found = decodeEntities(og || img || "");
    if (!found || GENERIC_IMAGE.test(found) || !found.includes("images.vrt.be")) return null;
    return found.split("?")[0];
  } catch {
    return null;
  }
}

async function fillFromWikipedia(titles) {
  const cache = (await readJson(wikiCachePath, {})) || {};
  let dirty = false;
  for (const title of titles) {
    if (title.image || !["series", "film"].includes(title.type) || SKIP_LOOKUP.test(title.title)) continue;
    const key = normalize(cleanTitle(title.title));
    if (!(key in cache) || cache[key] == null) {
      cache[key] = await lookupWikipedia(title.title);
      dirty = true;
      await sleep(60);
    }
    if (cache[key]) title.image = cache[key];
  }
  if (dirty) await writeJson(wikiCachePath, cache);
}

async function lookupWikipedia(title) {
  for (const query of searchQueries(title)) {
    try {
      const data = JSON.parse(
        await fetchText(`https://nl.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query.replace(/ /g, "_"))}`),
      );
      if (data.type !== "standard") continue;
      const image = data.originalimage?.source || data.thumbnail?.source;
      if (!image) continue;
      const score = Math.max(matchScore(normalize(query), normalize(data.title || "")), matchScore(normalize(title), normalize(data.title || "")));
      if (score >= 2) return image.split("?")[0];
    } catch {
      // Volgende zoekterm.
    }
  }
  return null;
}

function fillFromLottery(titles) {
  for (const title of titles) {
    if (title.image) continue;
    const hit = LOTTERY_IMAGES.find((entry) => entry.test.test(title.title));
    if (hit) title.image = hit.image;
  }
}

function looksFlemishPublic(title) {
  if ((title.providers || []).includes("vrtmax")) return true;
  return (title.airings || []).some((airing) => /^(VRT 1|VRT CANVAS|Ketnet)$/i.test(airing.channel || ""));
}

function searchQueries(title) {
  const cleaned = cleanTitle(title);
  const alias = TITLE_ALIASES[normalize(cleaned)] || [];
  const queries = [cleaned, title, ...alias.filter((item) => !item.includes("-") && item.length >= 8)];
  if (cleaned.includes(":")) {
    const head = cleaned.split(":")[0].trim();
    if (head.length >= 4) queries.push(head);
  }
  const met = cleaned.match(/\bmet\s+(.+)$/i);
  if (met?.[1] && met[1].length >= 4) queries.push(met[1]);
  return [...new Set(queries.filter(Boolean))];
}

function vrtSlugs(title, link) {
  const cleaned = cleanTitle(title);
  const alias = TITLE_ALIASES[normalize(cleaned)] || [];
  const first = cleaned.split(/\s+/)[0] || "";
  const fromLink = String(link || "").match(/\/vrtmax\/a-z\/([^/?#]+)/i)?.[1] || "";
  return [...new Set([
    fromLink,
    slugify(cleaned),
    slugify(title),
    slugify(cleaned.replace(/['’]/g, "")),
    slugify(cleaned.replace(/\s+kerstspecial(\s+\d{4})?$/i, "").replace(/\s+minis$/i, "").replace(/\s+\d{4}$/i, "")),
    /[?!]$/.test(cleaned) ? `${slugify(cleaned)}-` : "",
    first.length >= 4 ? slugify(first) : "",
    ...alias.map((item) => (item.includes("-") ? item : slugify(item))),
  ].filter(Boolean))];
}

function imageKeys(title) {
  const cleaned = normalize(cleanTitle(title));
  const keys = new Set([cleaned, normalize(title)]);
  if (cleaned.startsWith("vrt nws journaal") || cleaned === "het journaal") keys.add("vrt nws journaal");
  if (cleaned.startsWith("vrt nws")) keys.add("vrt nws");
  if (cleaned.startsWith("het weer")) keys.add("het weer");
  if (cleaned.startsWith("karrewiet") || cleaned.includes("week van karrewiet")) keys.add("karrewiet");
  if (cleaned.includes("kampioenen")) keys.add("fc de kampioenen");
  if (cleaned.startsWith("sportweekend")) keys.add("sportweekend");
  return [...keys].filter(Boolean);
}

function cleanTitle(title) {
  return String(title)
    .replace(/\s+met audiodescriptie$/i, "")
    .replace(/\s+met VGT$/i, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+\d{1,2}u$/i, "")
    .replace(/\s+-\s+.+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function bestPoster(query, results) {
  const needle = normalize(query);
  return [...results]
    .filter((row) => row.poster_path && row.media_type !== "person")
    .map((row) => ({
      row,
      score: Math.max(
        matchScore(needle, normalize(row.title || "")),
        matchScore(needle, normalize(row.name || "")),
        matchScore(needle, normalize(row.original_title || "")),
        matchScore(needle, normalize(row.original_name || "")),
      ),
    }))
    .sort((a, b) => b.score - a.score || belgianBoost(b.row) - belgianBoost(a.row))
    .find((item) => item.score >= 2)?.row;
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

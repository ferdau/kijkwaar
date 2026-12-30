import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { dumpDom } from "./chrome.js";
import { fetchText, readJson, writeJson, sleep } from "./http.js";
import { posterUrl } from "./disneyplus-api.js";
import {
  fallbackPosterRank,
  imageOrientation,
  isFallbackPoster,
  loadImageSizeCache,
  looksLandscapeUrl,
  looksPortraitUrl,
  mapLimit,
  preferPortraitUrl,
  saveImageSizeCache,
} from "./image-sizes.js";
import { decodeEntities, slugify } from "./text.js";
const root = resolve(import.meta.dirname, "../..");
const vrtCachePath = resolve(root, "data/cache/vrt-posters.json");
const wikiCachePath = resolve(root, "data/cache/wiki-posters.json");
const playCachePath = resolve(root, "data/cache/play-posters.json");
const njamCachePath = resolve(root, "data/cache/njam-posters.json");
const SOURCE_CACHES = [
  { file: "netflix-catalog.json", providers: ["netflix"] },
  { file: "hbomax-catalog.json", providers: ["hbomax"] },
  { file: "play-catalog.json", providers: ["play", "playkinepolis"] },
  { file: "prime-catalog.json", providers: ["prime"] },
  { file: "vrtmax-catalog.json", providers: ["vrtmax"] },
  { file: "vtmgo-catalog.json", providers: ["vtmgo", "vtmgoplus", "vtmcinema"] },
  { file: "streamz-catalog.json", providers: ["streamz", "streamzplus"] },
  { file: "disneyplus-catalog.json", providers: ["disneyplus"] },
  { file: "appletv-catalog.json", providers: ["appletv"] },
];
const PORTRAIT_PROVIDER_ORDER = [
  "netflix",
  "hbomax",
  "play",
  "playkinepolis",
  "prime",
  "vrtmax",
  "vtmgo",
  "vtmgoplus",
  "vtmcinema",
  "streamz",
  "streamzplus",
  "disneyplus",
  "appletv",
];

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
  await loadImageSizeCache();
  dropGenericImages(titles);
  normalizeDisneyImages(titles);
  dropMismatchedSharedImages(titles);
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
  await preferPortraitImages(titles);
  await fillPortraitFromWikipedia(titles);
  reuseCatalogImages(titles);
  await saveImageSizeCache();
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

function normalizeDisneyImages(titles) {
  for (const title of titles) {
    if (!title.image) continue;
    title.image = posterUrl(title.image) || title.image;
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
      const current = byKey.get(key);
      if (!current || (isFallbackPoster(current) && !isFallbackPoster(title.image))) {
        byKey.set(key, title.image);
      }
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
  const linked = title.links?.play || title.links?.playkinepolis;
  if (linked && /^https:\/\/www\.play\.tv\/[a-z0-9~-]+\/?$/i.test(linked)) urls.push(linked.replace(/\/$/, ""));
  const playChannel = (title.airings || []).some((airing) => /^Play[4-7]$/i.test(airing.channel || "")) || (title.providers || []).some((id) => id === "play" || id === "playkinepolis");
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
    const portrait = [...html.matchAll(/https:\/\/(?:images|assets)\.play\.tv\/[^"'\\\s]+/g)]
      .map((match) => decodeEntities(match[0]))
      .find((url) => /1050x1500|cleancover|keyart1050/i.test(url));
    const og = html.match(/property="og:image" content="([^"]+)"/)?.[1];
    const found = decodeEntities(portrait || og || "");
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
    const playChannel = (title.airings || []).some((airing) => /^Play[4-7]$/i.test(airing.channel || "")) || (title.providers || []).some((id) => id === "play" || id === "playkinepolis");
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

async function preferPortraitImages(titles) {
  const index = await loadSourceImageIndex();
  const pending = titles.filter((title) => ["series", "film"].includes(title.type));
  let upgraded = 0;
  await mapLimit(pending, 16, async (title) => {
    const candidates = portraitCandidates(title, index);
    if (!candidates.length) return;
    const preferred = candidates.filter((url) => !isFallbackPoster(url));
    const disney = candidates.filter((url) => fallbackPosterRank(url) === 1);
    const apple = candidates.filter((url) => fallbackPosterRank(url) === 2);
    const pool = preferred.length ? preferred : disney.length ? disney : apple;
    if (
      title.image &&
      !isFallbackPoster(title.image) &&
      (looksPortraitUrl(title.image) || (await imageOrientation(title.image)) === "portrait")
    ) {
      return;
    }
    const picked = pool.length ? await preferPortraitUrl(pool, preferred.includes(title.image) ? title.image : pool[0]) : title.image;
    if (picked && picked !== title.image) {
      title.image = picked;
      upgraded += 1;
    }
  });
  console.log(`Posters: ${upgraded} films/series kregen een portraitbeeld`);
}

async function fillPortraitFromWikipedia(titles) {
  const cache = (await readJson(wikiCachePath, {})) || {};
  const pending = [];
  await mapLimit(
    titles.filter((title) => ["series", "film"].includes(title.type) && !SKIP_LOOKUP.test(title.title)),
    16,
    async (title) => {
      if (title.image && (looksPortraitUrl(title.image) || (await imageOrientation(title.image)) === "portrait")) return;
      pending.push(title);
    },
  );
  const missing = new Map();
  for (const title of pending) {
    const key = normalize(cleanTitle(title.title));
    if (key && !(key in cache) && !missing.has(key)) missing.set(key, title.title);
  }
  let dirty = missing.size > 0;
  let lookups = 0;
  await mapLimit([...missing.entries()], 4, async ([key, title]) => {
    cache[key] = await lookupWikipedia(title);
    lookups += 1;
    if (lookups % 40 === 0) await writeJson(wikiCachePath, cache);
    await sleep(40);
  });
  let upgraded = 0;
  await mapLimit(pending, 16, async (title) => {
    const image = cache[normalize(cleanTitle(title.title))];
    if (!image) return;
    if ((await imageOrientation(image)) !== "portrait") return;
    title.image = image;
    upgraded += 1;
  });
  if (dirty) await writeJson(wikiCachePath, cache);
  if (upgraded) console.log(`Posters: ${upgraded} landscapebeelden vervangen door een Wikipedia-portrait`);
}

async function loadSourceImageIndex() {
  const byUrl = new Map();
  for (const source of SOURCE_CACHES) {
    const snapshot = (await readJson(resolve(root, "data/cache", source.file), {})) || {};
    const programs = snapshot.programs || snapshot;
    for (const program of Object.values(programs)) {
      const image = posterUrl(program?.image) || program?.image;
      if (!image) continue;
      for (const key of imageIndexKeys(program.url)) {
        const current = byUrl.get(key);
        if (!current) {
          byUrl.set(key, image);
          continue;
        }
        if (fallbackPosterRank(image) < fallbackPosterRank(current)) {
          byUrl.set(key, image);
          continue;
        }
        if (fallbackPosterRank(image) > fallbackPosterRank(current)) continue;
        if (looksPortraitUrl(image) && !looksPortraitUrl(current)) byUrl.set(key, image);
      }
    }
  }
  return byUrl;
}

function portraitCandidates(title, index) {
  const urls = [];
  if (title.image) urls.push(title.image);
  const links = title.links || {};
  for (const provider of PORTRAIT_PROVIDER_ORDER) {
    const link = links[provider];
    if (!link) continue;
    for (const key of imageIndexKeys(link)) {
      const image = index.get(key);
      if (image) urls.push(image);
    }
  }
  return [...new Set(urls.filter((url) => url && !GENERIC_IMAGE.test(url)))].sort((left, right) => {
    const rank = fallbackPosterRank(left) - fallbackPosterRank(right);
    if (rank) return rank;
    const leftLand = looksLandscapeUrl(left) ? 1 : 0;
    const rightLand = looksLandscapeUrl(right) ? 1 : 0;
    return leftLand - rightLand;
  });
}

function imageIndexKeys(url) {
  const raw = String(url || "").trim();
  if (!raw) return [];
  const keys = new Set([raw, raw.replace(/\/$/, "")]);
  try {
    const parsed = new URL(raw);
    keys.add(`${parsed.origin}${parsed.pathname}`.replace(/\/$/, ""));
    const netflixId = parsed.pathname.match(/\/title\/(\d+)/)?.[1];
    if (netflixId) keys.add(`netflix:${netflixId}`);
    const dpgId = parsed.pathname.match(/~([a-z0-9-]+)$/i)?.[1];
    if (dpgId) keys.add(`dpg:${dpgId}`);
  } catch {
    // Ongeldige URL overslaan.
  }
  return [...keys];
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

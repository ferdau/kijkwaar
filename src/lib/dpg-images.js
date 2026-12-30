import { decodeEntities } from "./text.js";

export function cleanDpgUrl(value) {
  const raw = decodeEntities(String(value || "").trim());
  return raw || null;
}

export function dpgProgramPath(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  try {
    const absolute = raw.startsWith("http") ? raw : `https://www.example.be${raw.startsWith("/") ? raw : `/${raw}`}`;
    const path = new URL(absolute).pathname.replace(/^\/(?:vtmgo|streamz)\//, "").replace(/^\//, "");
    return path.includes("~") ? path : "";
  } catch {
    const path = raw.replace(/^\/(?:vtmgo|streamz)\//, "").replace(/^\//, "");
    return path.includes("~") ? path : "";
  }
}

export function isDpgPortraitUrl(url) {
  return /persgroep\.net/i.test(url || "") && /_fitwidth\/320(?:\?|$)/i.test(url || "");
}

export function isDpgLandscapeUrl(url) {
  const value = String(url || "");
  if (!/persgroep\.net/i.test(value)) return false;
  if (isDpgPortraitUrl(value)) return false;
  return /_fitwidth\/(?:426|480|700|768|1280|1920|2560)(?:\?|$)/i.test(value) || /_fit\/\d+\/\d+/i.test(value);
}

export function rememberPortrait(map, path, url) {
  const cleanPath = dpgProgramPath(path);
  const image = cleanDpgUrl(url);
  if (!cleanPath || !isDpgPortraitUrl(image) || map.has(cleanPath)) return;
  map.set(cleanPath, image);
}

export function collectPortraitsFromPage(pageProps, portraits, collections, details) {
  collectExplore(pageProps?.exploreData, portraits, collections);
  collectStorefront(pageProps?.storefrontData, portraits, details);
  collectTeasers(pageProps?.collectionData?.teasers, portraits);
  collectTeasers(pageProps?.swimlaneDetailData?.row?.teasers, portraits);
}

export function applyPortraitImages(programs, portraits) {
  let upgraded = 0;
  for (const program of Object.values(programs || {})) {
    const portrait = portraits.get(program.path) || portraits.get(dpgProgramPath(program.url));
    if (!portrait) {
      if (!program.landscapeImage && isDpgLandscapeUrl(program.image)) program.landscapeImage = program.image;
      continue;
    }
    if (!program.landscapeImage) {
      program.landscapeImage = isDpgPortraitUrl(program.image) ? program.landscapeImage || null : program.image || null;
    }
    if (program.image !== portrait) upgraded += 1;
    program.image = portrait;
  }
  return upgraded;
}

function isSwimlaneDetail(url) {
  return /\/storefront\/[^/]+\/detail\//i.test(String(url || ""));
}

function collectExplore(explore, portraits, collections) {
  for (const row of explore?.rows || []) {
    for (const item of row.items || []) {
      const url = String(item.url || "");
      if (url.includes("/collection/")) collections?.add(url);
      rememberPortrait(portraits, item.url, item.imageUrl || item.portraitImageUrl);
    }
    collectTeasers(row.teasers, portraits);
  }
}

function collectStorefront(storefront, portraits, details) {
  for (const row of storefront?.rows || []) {
    if (isSwimlaneDetail(row.detailUrl)) details?.add(row.detailUrl);
    rememberPortrait(portraits, row.url, row.portraitImageUrl || row.imageUrl);
    collectTeasers(row.teasers, portraits);
    for (const tile of row.tiles || []) {
      if (isSwimlaneDetail(tile.url)) details?.add(tile.url);
    }
  }
}

function collectTeasers(teasers, portraits) {
  for (const teaser of teasers || []) {
    rememberPortrait(
      portraits,
      teaser.url || teaser.detailUrl,
      teaser.portraitImageUrl || teaser.portraitTeaserImageUrl || teaser.posterImageUrl || teaser.imageUrl,
    );
  }
}

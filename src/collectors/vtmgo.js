import { resolve } from "node:path";
import { dumpDom } from "../lib/chrome.js";
import { readJson, writeJson } from "../lib/http.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";

const root = resolve(import.meta.dirname, "../..");
const cachePath = resolve(root, "data/cache/vtmgo-access.json");
const CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const GO_PLUS_OVERLAYS = new Set(["257277065", "257277048"]);
const CINEMA_OVERLAYS = new Set(["251795890", "251795903"]);

const PAGES = [
  { url: "https://www.vtmgo.be/vtmgo", hint: "" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/series", hint: "series" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/films", hint: "film" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/kids", hint: "kinderen" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/cinema", hint: "film", cinemaList: true },
  { url: "https://www.vtmgo.be/vtmgo/storefront/vtmgoplus", hint: "" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/main/detail/f66fa6ad-bbbd-4929-882c-ebd97811e560", hint: "", plusList: true },
  { url: "https://www.vtmgo.be/vtmgo/storefront/main/detail/4c761a29-f5cf-457e-966b-b10607600878", hint: "", plusList: true },
  { url: "https://www.vtmgo.be/vtmgo/storefront/main/detail/440c8df7-ba76-4daf-b2fc-abad8f01b132", hint: "", plusList: true },
];

export async function collectVtmGo(chromePath) {
  const items = [];
  const errors = [];
  const cards = new Map();

  for (const page of PAGES) {
    try {
      const html = await dumpDom(page.url, { chromePath, budgetMs: 14000 });
      for (const card of parseCards(html, page.hint)) {
        card.plusList = Boolean(page.plusList);
        card.cinemaList = Boolean(page.cinemaList);
        const existing = cards.get(card.path);
        if (!existing) cards.set(card.path, card);
        else {
          existing.plusBanner = existing.plusBanner || card.plusBanner;
          existing.plusList = existing.plusList || card.plusList;
          existing.cinemaBanner = existing.cinemaBanner || card.cinemaBanner;
          existing.cinemaList = existing.cinemaList || card.cinemaList;
          existing.nearby = `${existing.nearby} ${card.nearby}`;
          if (!existing.image && card.image) existing.image = card.image;
          if (!existing.hint && card.hint) existing.hint = card.hint;
        }
      }
    } catch (error) {
      errors.push(`${page.url}: ${error.message}`);
    }
  }

  const cache = (await readJson(cachePath, {})) || {};
  const now = Date.now();
  const candidates = [...cards.values()].filter((card) => needsAccessCheck(card));
  await mapPool(candidates, 3, async (card) => {
    const cached = cache[card.path];
    const cinemaCandidate = Boolean(card.cinemaBanner || card.cinemaList);
    const fresh = cached?.access && now - Date.parse(cached.checkedAt || 0) < CACHE_MS;
    const cinemaKnown = cached?.cinema === true || cached?.access === "cinema";
    if (fresh && (!cinemaCandidate || cinemaKnown)) {
      card.access = cached.access;
      return;
    }
    try {
      const html = await dumpDom(`https://www.vtmgo.be${card.path}`, { chromePath, budgetMs: 5000 });
      card.access = accessFromHtml(html);
      cache[card.path] = {
        access: card.access,
        cinema: cinemaCandidate || Boolean(cached?.cinema),
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      errors.push(`${card.path}: ${error.message}`);
      card.access = cinemaCandidate ? "cinema" : "meer";
    }
  });
  await writeJson(cachePath, cache);

  for (const card of cards.values()) {
    items.push(toItem(card));
  }

  const exclusive = items.filter((item) => item.providers.includes("vtmgoplus") && !item.providers.includes("vtmgo")).length;
  const cinema = items.filter((item) => item.providers.includes("vtmcinema")).length;
  if (!items.length) errors.push("Geen VTM GO-titels gevonden.");
  else if (!exclusive) errors.push("Geen exclusieve VTM GO+-titels gevonden op de publieke titelpagina's.");
  else if (!cinema) errors.push("Geen VTM Cinema-titels gevonden op de publieke titelpagina's.");

  return {
    provider: "vtmgo",
    status: items.length ? "ok" : "limited",
    items,
    errors,
  };
}

function parseCards(html, hint) {
  const items = [];
  const re = /href="(\/vtmgo\/[^"]+)"[\s\S]{0,500}?figcaption[^>]*>([^<]{2,120})</gi;
  let match;
  while ((match = re.exec(html))) {
    const path = match[1];
    const title = decodeEntities(match[2]).trim();
    if (!path.includes("~") || !title) continue;
    const slice = html.slice(match.index, match.index + 1400);
    const img = slice.match(/https:\/\/images[^"' ]+persgroep[^"' ]+|https:\/\/images[^"' ]+/);
    items.push({
      path,
      title,
      hint,
      image: img ? decodeEntities(img[0]) : null,
      nearby: slice.toLowerCase(),
      plusBanner: hasOverlay(slice, GO_PLUS_OVERLAYS),
      cinemaBanner: hasOverlay(slice, CINEMA_OVERLAYS),
    });
  }
  return items;
}

function hasOverlay(slice, ids) {
  for (const overlay of slice.matchAll(/lfvp-static-overlays\.dpgmedia\.net\/5\/([0-9_]+)/g)) {
    if (overlay[1].split("_").some((id) => ids.has(id))) return true;
  }
  return false;
}

function needsAccessCheck(card) {
  return Boolean(card.plusBanner || card.plusList || card.cinemaBanner || card.cinemaList);
}

function accessFromHtml(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  if (text.includes("Kijk exclusief met Cinema")) return "cinema";
  if (text.includes("Kijk exclusief met VTM GO+")) return "exclusive";
  if (text.includes("Kijk meer met VTM GO+") || /Kijk nu al[\s\S]{0,40}VTM GO\+/i.test(text)) return "meer";
  if (text.includes("Inbegrepen in VTM GO+ abonnement")) return "meer";
  return "free";
}

function toItem(card) {
  const streamz = card.nearby.includes("streamz");
  const cinema = card.access === "cinema";
  const exclusive = card.access === "exclusive";
  const meer = card.access === "meer";
  const providers = cinema ? ["vtmcinema"] : exclusive ? ["vtmgoplus"] : meer ? ["vtmgo", "vtmgoplus"] : ["vtmgo"];
  if (!exclusive && !cinema && streamz) providers.push("streamz");
  const filmHint = card.hint === "film" || cinema;
  return {
    title: card.title,
    type:
      filmHint && !guessGenres(card.title, ["film"]).includes("nieuws")
        ? "film"
        : guessType(card.title, filmHint ? [] : [card.hint]),
    providers,
    url: `https://www.vtmgo.be${card.path}`,
    image: card.image,
    synopsis: "",
    publishedAt: card.nearby.includes("nieuw") ? new Date().toISOString() : null,
    genres: guessGenres(card.title, filmHint ? ["film"] : card.hint ? [card.hint] : []),
    isFree: !exclusive && !cinema && !streamz,
    source: cinema ? "vtmcinema" : "vtmgo",
    slugHint: slugify(card.title),
  };
}

async function mapPool(items, limit, worker) {
  let index = 0;
  async function run() {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await worker(current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

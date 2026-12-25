import { resolve } from "node:path";
import { dumpDom } from "../lib/chrome.js";
import { readJson, writeJson } from "../lib/http.js";
import { decodeEntities, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";

const root = resolve(import.meta.dirname, "../..");
const cachePath = resolve(root, "data/cache/vtmgo-access.json");
const CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const GO_PLUS_OVERLAYS = new Set(["257277065", "257277048"]);

const PAGES = [
  { url: "https://www.vtmgo.be/vtmgo", hint: "" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/series", hint: "series" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/films", hint: "film" },
  { url: "https://www.vtmgo.be/vtmgo/storefront/kids", hint: "kinderen" },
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
        const existing = cards.get(card.path);
        if (!existing) cards.set(card.path, card);
        else {
          existing.plusBanner = existing.plusBanner || card.plusBanner;
          existing.plusList = existing.plusList || card.plusList;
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
  const candidates = [...cards.values()].filter((card) => card.plusBanner || card.plusList);
  await mapPool(candidates, 3, async (card) => {
    const cached = cache[card.path];
    if (cached?.access && now - Date.parse(cached.checkedAt || 0) < CACHE_MS) {
      card.access = cached.access;
      return;
    }
    try {
      const html = await dumpDom(`https://www.vtmgo.be${card.path}`, { chromePath, budgetMs: 3000 });
      card.access = accessFromHtml(html);
      cache[card.path] = { access: card.access, checkedAt: new Date().toISOString() };
    } catch (error) {
      errors.push(`${card.path}: ${error.message}`);
      card.access = "meer";
    }
  });
  await writeJson(cachePath, cache);

  for (const card of cards.values()) {
    items.push(toItem(card));
  }

  const exclusive = items.filter((item) => item.providers.includes("vtmgoplus") && !item.providers.includes("vtmgo")).length;
  if (!items.length) errors.push("Geen VTM GO-titels gevonden.");
  else if (!exclusive) errors.push("Geen exclusieve VTM GO+-titels gevonden op de publieke titelpagina's.");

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
      plusBanner: hasGoPlusBanner(slice),
    });
  }
  return items;
}

function hasGoPlusBanner(slice) {
  const overlay = slice.match(/lfvp-static-overlays\.dpgmedia\.net\/5\/([0-9_]+)/);
  if (!overlay) return false;
  return overlay[1].split("_").some((id) => GO_PLUS_OVERLAYS.has(id));
}

function accessFromHtml(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  if (text.includes("Kijk exclusief met VTM GO+")) return "exclusive";
  if (text.includes("Kijk meer met VTM GO+") || /Kijk nu al[\s\S]{0,40}VTM GO\+/i.test(text)) return "meer";
  if (text.includes("Inbegrepen in VTM GO+ abonnement")) return "meer";
  return "free";
}

function toItem(card) {
  const streamz = card.nearby.includes("streamz");
  const exclusive = card.access === "exclusive";
  const meer = card.access === "meer";
  const providers = exclusive ? ["vtmgoplus"] : meer ? ["vtmgo", "vtmgoplus"] : ["vtmgo"];
  if (!exclusive && streamz) providers.push("streamz");
  return {
    title: card.title,
    type:
      card.hint === "film" && !guessGenres(card.title, ["film"]).includes("nieuws")
        ? "film"
        : guessType(card.title, card.hint === "film" ? [] : [card.hint]),
    providers,
    url: `https://www.vtmgo.be${card.path}`,
    image: card.image,
    synopsis: "",
    publishedAt: card.nearby.includes("nieuw") ? new Date().toISOString() : null,
    genres: guessGenres(card.title, card.hint ? [card.hint] : []),
    isFree: !exclusive && !streamz,
    source: "vtmgo",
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

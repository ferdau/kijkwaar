import { dumpDom } from "../lib/chrome.js";
import { decodeEntities, normalizeTitle, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";
import { fetchJsonTmdb, tmdbEnabled } from "./tmdb.js";

const PLUS_PAGE = "https://www.streamz.be/streamz/storefront/main/detail/f339e1b3-0a2e-4660-9592-b7e185621ff7";

export async function collectStreamz(chromePath) {
  const errors = [];
  let items = [];

  if (tmdbEnabled()) {
    items = await fetchJsonTmdb("streamz");
  }

  if (!items.length) {
    try {
      items = await collectHomepage(chromePath);
    } catch (error) {
      errors.push(error.message);
    }
  }

  try {
    const plusItems = await collectPlus(chromePath);
    items = applyPlus(items, plusItems);
    if (!plusItems.length) errors.push("Geen Streamz Premium+-titels gevonden op de publieke pagina.");
  } catch (error) {
    errors.push(`${PLUS_PAGE}: ${error.message}`);
  }

  if (!items.length) {
    return {
      provider: "streamz",
      status: "unsupported",
      items: [],
      errors: errors.length ? errors : ["Streamz-catalogus is niet publiek beschikbaar zonder login."],
    };
  }

  return {
    provider: "streamz",
    status: "limited",
    items,
    errors: [
      "Streamz toont publiek alleen een selectie. De volledige catalogus vraagt een login.",
      ...errors,
    ],
  };
}

async function collectHomepage(chromePath) {
  const html = await dumpDom("https://www.streamz.be/", { chromePath, budgetMs: 12000 });
  const items = [];
  const seen = new Set();
  const re = /aria-label="([^"]{2,90}), ga naar de pagina op Streamz"/gi;
  let match;
  while ((match = re.exec(html))) {
    const title = decodeEntities(match[1]).trim();
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const slice = html.slice(Math.max(0, match.index - 400), match.index + 400);
    const href = slice.match(/href="(https:\/\/www\.streamz\.be[^"]+|\/[^"]+)"/);
    const img = slice.match(/alt="[^"]+"[^>]*src="([^"]+)"|src="([^"]+)"[^>]*alt="/);
    items.push(toItem({
      title,
      url: href
        ? href[1].startsWith("http")
          ? href[1]
          : `https://www.streamz.be${href[1]}`
        : "https://www.streamz.be/",
      image: img ? img[1] || img[2] : null,
      provider: "streamz",
    }));
  }
  return items;
}

async function collectPlus(chromePath) {
  const html = await dumpDom(PLUS_PAGE, { chromePath, budgetMs: 12000 });
  const items = [];
  const seen = new Set();
  const re = /href="(\/streamz\/[^"]+~[^"]+)"[\s\S]{0,400}?figcaption[^>]*>([^<]{2,120})</gi;
  let match;
  while ((match = re.exec(html))) {
    const title = decodeEntities(match[2]).trim();
    const key = normalizeTitle(title);
    if (!title || seen.has(key)) continue;
    seen.add(key);
    const slice = html.slice(match.index, match.index + 900);
    const img = slice.match(/https:\/\/images[^"' ]+/);
    items.push(toItem({
      title,
      url: `https://www.streamz.be${match[1]}`,
      image: img ? decodeEntities(img[0]) : null,
      provider: "streamzplus",
      hint: "film",
    }));
  }
  return items;
}

function applyPlus(items, plusItems) {
  const plusByKey = new Map(plusItems.map((item) => [normalizeTitle(item.title), item]));
  const merged = items.map((item) => {
    const plus = plusByKey.get(normalizeTitle(item.title));
    if (!plus) return item;
    plusByKey.delete(normalizeTitle(item.title));
    return {
      ...item,
      providers: ["streamzplus"],
      url: item.url && item.url !== "https://www.streamz.be/" ? item.url : plus.url,
      image: item.image || plus.image,
      isFree: false,
    };
  });
  return [...merged, ...plusByKey.values()];
}

function toItem({ title, url, image, provider, hint = "" }) {
  return {
    title,
    type: hint === "film" ? "film" : guessType(title),
    providers: [provider],
    url,
    image,
    synopsis: "",
    publishedAt: null,
    genres: guessGenres(title, hint ? [hint] : []),
    isFree: false,
    source: "streamz",
    slugHint: slugify(title),
  };
}

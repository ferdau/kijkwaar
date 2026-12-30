import { fetchText, sleep } from "./http.js";
import { catalogGenres } from "./genres.js";
import { looksPortraitUrl } from "./image-sizes.js";
import { decodeEntities, slugify } from "./text.js";

const SITEMAP = "https://www.play.tv/sitemap.xml";
const LISTING = "https://www.play.tv/programmas";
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
  "programmas",
  "series",
  "films",
  "advent-calendar",
  "crime",
]);

const CATEGORY_GENRES = {
  docu: "documentaire",
  documentaire: "documentaire",
  reality: "reality",
  humor: "komedie",
  komedie: "komedie",
  fictie: "",
  film: "",
  koken: "",
  entertainment: "",
  lifestyle: "",
  spelprogramma: "",
  "actua & sport": "",
};

export async function listCatalogPrograms() {
  const errors = [];
  const byPath = new Map();

  try {
    const listed = await listFromProgrammas();
    for (const program of listed) byPath.set(program.path, program);
  } catch (error) {
    errors.push(`Play-programmalijst: ${error.message}`);
  }

  try {
    const sitemap = await listFromSitemap();
    for (const program of sitemap) {
      const prior = byPath.get(program.path);
      byPath.set(program.path, prior ? { ...program, ...prior, lastmod: program.lastmod || prior.lastmod } : program);
    }
  } catch (error) {
    errors.push(`Play-sitemap: ${error.message}`);
  }

  const programs = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path, "nl"));
  return {
    programs,
    errors: programs.length ? errors : [...errors, "Play gaf geen catalogustitels terug."],
  };
}

export async function fetchProgramDetails(path, listed = {}) {
  const html = await fetchPublic(programUrl(path));
  return parseTitlePage(html, path, listed);
}

export function listingFingerprint(program) {
  return [
    program.path,
    program.lastmod || "",
    program.title || "",
    program.image || "",
    program.subtype || "",
    program.categoryName || "",
    program.brandName || "",
  ].join("|");
}

export function isKinepolisProgram(program = {}) {
  return Boolean(
    program.kinepolis ||
      /^kp-/i.test(program.path || "") ||
      /kinepolis/i.test(program.brandName || ""),
  );
}

export function programToItem(program) {
  const kinepolis = isKinepolisProgram(program);
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers: kinepolis ? ["playkinepolis"] : ["play"],
    url: program.url,
    image: program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: kinepolis ? false : program.isFree !== false,
    price: kinepolis ? program.price || program.rentPrice || null : null,
    source: kinepolis ? "playkinepolis" : "play",
    slugHint: slugify(program.title),
    playPath: program.path,
  };
}

export function programUrl(path) {
  return `https://www.play.tv/${String(path || "").replace(/^\/+/, "")}`;
}

export async function mapLimit(items, limit, worker) {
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

async function listFromProgrammas() {
  const html = await fetchPublic(LISTING, { timeoutMs: 60000 });
  const payload = readNextPayload(html);
  const programs = [];
  const seen = new Set();
  for (const record of listingRecords(payload)) {
    const data = record.data || {};
    const path = normalizePath(data.path);
    if (!path || SKIP.has(path) || seen.has(path) || record.published === false) continue;
    seen.add(path);
    programs.push({
      path,
      url: programUrl(path),
      title: cleanText(data.title),
      image: listingImage(data.images),
      subtype: record.subtype || "",
      categoryName: data.categoryName || "",
      brandName: data.brandName || "",
      lastmod: "",
    });
  }
  return programs;
}

async function listFromSitemap() {
  const indexXml = await fetchPublic(SITEMAP, { accept: "application/xml,text/xml,*/*" });
  const pages = [...indexXml.matchAll(/<loc>(https:\/\/www\.play\.tv\/sitemap\.xml\?page=\d+)<\/loc>/g)].map((match) => match[1]);
  const sources = pages.length ? pages : [SITEMAP];
  const programs = [];
  const seen = new Set();
  for (const page of sources) {
    const xml = page === SITEMAP && !pages.length ? indexXml : await fetchPublic(page, { accept: "application/xml,text/xml,*/*" });
    for (const block of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      const loc = block[1].match(/<loc>([^<]+)<\/loc>/)?.[1];
      const path = pathFromUrl(decodeEntities(loc || "").trim());
      if (!path || SKIP.has(path) || seen.has(path)) continue;
      seen.add(path);
      programs.push({
        path,
        url: programUrl(path),
        title: "",
        image: null,
        subtype: "",
        categoryName: "",
        brandName: "",
        lastmod: block[1].match(/<lastmod>([^<]+)<\/lastmod>/)?.[1] || "",
      });
    }
  }
  return programs;
}

function parseTitlePage(html, path, listed) {
  const payload = readNextPayload(html);
  const meta = readProgramMeta(payload, `/${path}`) || readProgramMeta(payload, path);
  const pageTitle = decodeEntities(html.match(/<title>([^<]+)/i)?.[1] || "");
  const listedImage = cleanUrl(listed.image);
  const watchable = meta?.type === "program" || (Boolean(cleanText(listed.title)) && Boolean(listedImage) && /online kijken/i.test(pageTitle));
  const robots = html.match(/name="robots" content="([^"]+)"/i)?.[1] || "";
  if (!watchable || meta?.published === false) {
    return { skip: true, path, reason: "geen programmapagina" };
  }
  if (meta?.dateUnpublished && meta.dateUnpublished * 1000 < Date.now()) {
    return { skip: true, path, reason: "niet meer beschikbaar" };
  }
  if (meta?.noIndex === true || /\bnoindex\b/i.test(robots) || /niet langer beschikbaar/i.test(html)) {
    return { skip: true, path, reason: "niet meer beschikbaar" };
  }

  const title = cleanText(meta?.title) || cleanText(listed.title) || titleFromPage(pageTitle) || titleFromPath(path);
  if (!title) throw new Error("geen titel");

  const brandName = meta?.brand?.data?.name || listed.brandName || "";
  const tags = (meta?.tags || []).map((tag) => tag?.data?.name || "").filter(Boolean);
  const synopsis = cleanText(meta?.description) || metaDescription(html);
  const image = pickImage(html, listed.image, meta?.images?.default);
  const type = detectType({ path, listed, html, brandName });
  const year = yearFromImages([image, listed.image, meta?.images?.default, html]);
  const kinepolis = isKinepolisProgram({ path, brandName, kinepolis: /^kp-/i.test(path) });
  const offers = kinepolis ? readOfferPrices(html) : { rent: null, buy: null };

  return {
    skip: false,
    path,
    title,
    url: programUrl(path),
    image,
    synopsis,
    publishedAt: year ? `${year}-01-01` : null,
    type,
    genres: playGenres(listed.categoryName, tags, brandName),
    brandName,
    kinepolis,
    price: offers.rent || offers.buy || null,
    rentPrice: offers.rent,
    buyPrice: offers.buy,
    isFree: !kinepolis && !isPaidBrand(brandName),
  };
}

function readOfferPrices(html) {
  const values = [];
  for (const block of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(block[1]);
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        if (item?.["@type"] !== "Product") continue;
        const value = Number(item?.offers?.price);
        if (Number.isFinite(value) && value > 0) values.push(value);
      }
    } catch {
      // Skip malformed structured data.
    }
  }
  const unique = [...new Set(values)].sort((a, b) => a - b);
  return {
    rent: unique[0] ?? null,
    buy: unique.length > 1 ? unique[unique.length - 1] : null,
  };
}

function listingRecords(payload) {
  const records = [];
  let from = 0;
  while (from < payload.length) {
    const at = payload.indexOf('{"data":{"brandMachineName":', from);
    if (at < 0) break;
    try {
      const record = JSON.parse(sliceJson(payload, at));
      if (record?.type === "program" && record?.data?.path) records.push(record);
    } catch {
      // Skip malformed listing fragments.
    }
    from = at + 24;
  }
  return records;
}

function readProgramMeta(payload, path) {
  let from = 0;
  while (from < payload.length) {
    const at = payload.indexOf('"meta":', from);
    if (at < 0) return null;
    try {
      const meta = JSON.parse(sliceJson(payload, at + 7));
      if (meta?.path === path && meta?.type === "program") return meta;
    } catch {
      // Try the next meta block.
    }
    from = at + 7;
  }
  return null;
}

function readNextPayload(html) {
  let payload = "";
  const re = /self\.__next_f\.push\(/g;
  let match;
  while ((match = re.exec(html))) {
    try {
      const parsed = parseJsonAt(html, match.index + match[0].length);
      if (Array.isArray(parsed.value)) {
        for (const item of parsed.value) {
          if (typeof item === "string") payload += item;
        }
      }
    } catch {
      // Ignore incomplete flight chunks.
    }
  }
  return payload;
}

function parseJsonAt(text, start) {
  let index = start;
  while (index < text.length && /\s/.test(text[index])) index += 1;
  const slice = sliceJson(text, index);
  return { value: JSON.parse(slice), end: index + slice.length };
}

function sliceJson(text, start) {
  const opener = text[start];
  if (opener !== "{" && opener !== "[") throw new Error("geen JSON");
  const closer = opener === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === opener) depth += 1;
    else if (char === closer) {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  throw new Error("onvolledige JSON");
}

async function fetchPublic(url, { accept = "text/html,application/xhtml+xml,*/*", timeoutMs = 25000 } = {}, attempt = 1) {
  try {
    return await fetchText(url, { timeoutMs, headers: { accept } });
  } catch (error) {
    if (attempt < 3 && /429|5\d\d|abort|network|fetch/i.test(error.message)) {
      await sleep(300 * attempt);
      return fetchPublic(url, { accept, timeoutMs }, attempt + 1);
    }
    throw error;
  }
}

function listingImage(images = {}) {
  return cleanUrl(images.poster) || cleanUrl(images.mobile) || cleanUrl(images.posterLandscape) || cleanUrl(images.default);
}

function pickImage(html, listedImage, metaImage) {
  const listed = cleanUrl(listedImage);
  const portrait = portraitFromHtml(html);
  if (listed && looksPortraitUrl(listed)) return listed;
  return (
    portrait ||
    listed ||
    cleanUrl(metaImage) ||
    cleanUrl(html.match(/property="og:image" content="([^"]+)"/i)?.[1])
  );
}

function portraitFromHtml(html) {
  const matches = html.match(/https:\/\/(?:images|assets)\.play\.tv\/[^"'\\\s]+/g) || [];
  for (const raw of matches) {
    const url = cleanUrl(raw);
    if (/1050x1500|cleancover|keyart1050/i.test(url)) return url;
  }
  return null;
}

function playGenres(categoryName, tags, brandName) {
  const raw = [];
  const category = String(categoryName || "").toLowerCase();
  if (CATEGORY_GENRES[category]) raw.push(CATEGORY_GENRES[category]);
  else if (category) raw.push(category);
  if (/crime/i.test(brandName || "")) raw.push("misdaad");
  if (/reality/i.test(brandName || "")) raw.push("reality");
  for (const tag of tags) {
    const cleaned = String(tag || "")
      .toLowerCase()
      .replace(/^pk-/, "");
    raw.push(cleaned.replace(/-/g, " "));
    raw.push(...cleaned.split("-"));
  }
  return catalogGenres(raw);
}

function detectType({ path, listed, html, brandName }) {
  if (listed.subtype === "movie" || listed.categoryName === "Film") return "film";
  if (listed.subtype === "default") return "series";
  if (/^kp-/i.test(path) || /kinepolis/i.test(brandName || "")) return "film";
  const text = visibleText(html);
  if (/\b\d+\s*min\b/i.test(text) && !/\bSeizoen\b/.test(text)) return "film";
  return "series";
}

function isPaidBrand(brandName) {
  return /kinepolis|streamz/i.test(brandName || "");
}

function yearFromImages(values) {
  for (const value of values) {
    const file = String(value || "").split("?")[0].split("/").pop() || "";
    const match = file.match(/(?:^|[_\-])((?:19|20)\d{2})(?:[_\-.]|$)/);
    if (match) return match[1];
  }
  return "";
}

function metaDescription(html) {
  return cleanText(
    html.match(/property="og:description" content="([^"]*)"/i)?.[1] ||
      html.match(/name="description" content="([^"]*)"/i)?.[1] ||
      "",
  );
}

function titleFromPage(pageTitle) {
  return cleanText(String(pageTitle || "").replace(/\s+online kijken$/i, "").replace(/\s+\|\s+Play$/i, ""));
}

function titleFromPath(path) {
  return String(path || "")
    .replace(/^kp-/, "")
    .split("~")[0]
    .replace(/-/g, " ")
    .trim();
}

function pathFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (!/^(www\.)?play\.tv$/i.test(parsed.hostname)) return "";
    const path = parsed.pathname.replace(/^\/+|\/+$/g, "");
    return path && !path.includes("/") ? path : "";
  } catch {
    return "";
  }
}

function normalizePath(path) {
  return String(path || "")
    .replace(/^\/+|\/+$/g, "")
    .trim();
}

function visibleText(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " "),
  );
}

function cleanText(value) {
  const text = decodeEntities(String(value || ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
  return text === "$undefined" ? "" : text;
}

function cleanUrl(value) {
  const raw = decodeEntities(String(value || "").trim()).replace(/\\u0026/g, "&");
  if (!raw || raw === "$undefined" || !/^https?:\/\//i.test(raw)) return null;
  return raw;
}

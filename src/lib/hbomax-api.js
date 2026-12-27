import { dumpDom } from "./chrome.js";
import { catalogGenres } from "./genres.js";
import { fetchText, sleep } from "./http.js";
import { decodeEntities, slugify } from "./text.js";

const ORIGIN = "https://www.hbomax.com";
const LOCALE = "be/nl";
const MOVIES_SITEMAP = `${ORIGIN}/${LOCALE}/sitemap/movies`;
const SHOWS_SITEMAP = `${ORIGIN}/${LOCALE}/sitemap/shows`;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

const GENRE_RULES = [
  [/animatie|animation|tekenfilm|anime/, "animatie"],
  [/kids|kind|gezin|family|familie/, "kinderen"],
  [/kids & gezin|gezin &|family|familie/, "familie"],
  [/comedy|komedie|stand-up|standup|humor|sketch/, "komedie"],
  [/true crime|misdaad|crime|moord|seriemoord|politieonderzoek|misdaadfilm/, "misdaad"],
  [/document/, "documentaire"],
  [/reality|competitie|dating|op het werk/, "reality"],
  [/romant/, "romantiek"],
  [/sciencefiction|sci-fi|sci fi|ruimte|buitenaards|alien/, "sciencefiction"],
  [/fantasy|fantasie/, "fantasie"],
  [/thriller/, "thriller"],
  [/horror|paranormaal|haunted/, "horror"],
  [/western/, "western"],
  [/oorlog|\bwar\b|oorlogs/, "oorlog"],
  [/geschiedenis|histor|biograf/, "geschiedenis"],
  [/muziek|music|concert/, "muziek"],
  [/sport/, "sport"],
  [/nieuws|actualiteit/, "nieuws"],
  [/talkshow|talk show/, "talkshow"],
  [/soap/, "soap"],
  [/\bactie\b|action|superheld|martial/, "actie"],
  [/avontuur|adventure/, "avontuur"],
  [/drama|kostuum/, "drama"],
  [/mysterie|mystery/, "mysterie"],
  [/natuur|wetenschap|nature|science/, "documentaire"],
];

export async function listCatalogPrograms({ chromePath } = {}) {
  const errors = [];
  const byPath = new Map();

  for (const [kind, url] of [
    ["movie", MOVIES_SITEMAP],
    ["show", SHOWS_SITEMAP],
  ]) {
    try {
      const html = await fetchPublic(url, { chromePath, timeoutMs: 45000 });
      for (const program of programsFromSitemap(html, kind)) {
        byPath.set(program.path, program);
      }
    } catch (error) {
      errors.push(`HBO Max ${kind === "movie" ? "filmsitemap" : "seriesitemap"}: ${error.message}`);
    }
  }

  const programs = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path, "nl"));
  return {
    programs,
    errors: programs.length ? errors : [...errors, "HBO Max gaf geen catalogustitels terug."],
  };
}

export async function fetchProgramDetails(path, listed = {}, { chromePath } = {}) {
  const html = await fetchPublic(programUrl(path), { chromePath, timeoutMs: 45000 });
  return parseTitlePage(html, path, listed);
}

export function listingFingerprint(program) {
  return [program.path, program.title || "", program.contentType || "", program.hbomaxId || ""].join("|");
}

export function programToItem(program) {
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers: ["hbomax"],
    url: program.url,
    image: program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: false,
    source: "hbomax",
    slugHint: slugify(program.title),
    hbomaxPath: program.path,
  };
}

export function programUrl(path) {
  return `${ORIGIN}/${LOCALE}/${String(path || "").replace(/^\/+/, "")}`;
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
  await Promise.all(Array.from({ length: Math.min(limit, items.length) || 1 }, run));
}

function programsFromSitemap(html, kind) {
  const pageProps = readPageProps(html);
  const items = collectionItems(pageProps);
  const programs = [];
  const seen = new Set();
  for (const item of items) {
    const path = pathFromListed(item, kind);
    const title = cleanText(item.title);
    if (!path || !title || seen.has(path)) continue;
    seen.add(path);
    programs.push({
      path,
      url: programUrl(path),
      title,
      hbomaxId: item.hbomaxId || path.split("/")[1],
      contentType: item.contentType || (kind === "movie" ? "Feature" : "Series"),
      kind,
    });
  }
  if (programs.length) return programs;

  for (const match of html.matchAll(new RegExp(`href="(/${LOCALE}/(movie|show)/(${UUID}))"[^>]*>\\s*<p[^>]*>([\\s\\S]*?)</p>`, "gi"))) {
    const path = `${match[2].toLowerCase()}/${match[3]}`;
    if (seen.has(path)) continue;
    seen.add(path);
    programs.push({
      path,
      url: programUrl(path),
      title: cleanText(match[4]),
      hbomaxId: match[3],
      contentType: match[2].toLowerCase() === "movie" ? "Feature" : "Series",
      kind: match[2].toLowerCase(),
    });
  }
  return programs;
}

function parseTitlePage(html, path, listed) {
  const pageProps = readPageProps(html);
  if (pageProps?.isNotFound || pageProps?.isCMSErrorPage) {
    return { skip: true, path, reason: "geen titelpagina" };
  }

  const id = listed.hbomaxId || path.split("/")[1];
  const feature = readFeature(pageProps, id);
  const jsonLd = readJsonLd(html);
  const details = pageProps?.contentDetails || {};
  const status = String(feature?.status || "").toLowerCase();
  if (status && status !== "published") {
    return { skip: true, path, reason: "niet gepubliceerd" };
  }
  if (!isCurrentlyOffered(feature?.offeringDates)) {
    return { skip: true, path, reason: "niet meer beschikbaar" };
  }

  const title =
    cleanText(feature?.title?.full || feature?.title?.short) ||
    cleanText(jsonLd.name) ||
    cleanText(listed.title) ||
    titleFromPage(html);
  if (!title) throw new Error("geen titel");

  const kind = path.startsWith("movie/") || pageProps?.contentType === "movie" || jsonLd["@type"] === "Movie" ? "movie" : "show";
  const year = cleanText(feature?.releaseYear || details.releaseYear || "");
  const releaseDate = cleanText(feature?.releaseDate || "");
  const synopsis = cleanText(feature?.summary?.full || feature?.summary?.short || jsonLd.description || metaDescription(html));
  const rawGenres = unique([
    ...(feature?.genres || []),
    ...(Array.isArray(details.genres) ? details.genres : []),
    ...jsonLdGenres(jsonLd.genre),
    feature?.primaryGenre,
    feature?.secondaryGenre,
  ]);

  return {
    skip: false,
    path,
    title,
    url: publicUrl(pageProps?.canonicalURL) || programUrl(path),
    image: pickImage(feature?.images, jsonLd.image, html),
    synopsis,
    publishedAt: publishedAt(releaseDate, year),
    type: kind === "movie" ? "film" : "series",
    genres: mapHboGenres(rawGenres),
    hbomaxId: id,
  };
}

function readPageProps(html) {
  const match = String(html || "").match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match) throw new Error("geen publieke catalogusdata");
  const data = JSON.parse(match[1]);
  return data?.props?.pageProps || {};
}

function collectionItems(pageProps) {
  for (const value of Object.values(pageProps?.mappedData || {})) {
    if (Array.isArray(value?.items) && value.items[0]?.hbomaxId) return value.items;
  }
  return [];
}

function readFeature(pageProps, id) {
  for (const value of Object.values(pageProps?.mappedData || {})) {
    const feature = asObject(value);
    if (feature?.hbomaxId === id && (feature.summary || feature.images || feature.title)) return feature;
  }
  return null;
}

function asObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value === "string" && value.startsWith("{") && value.includes("hbomaxId")) {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return null;
}

function pathFromListed(item, kind) {
  const link = String(item?.imageUrlLink || "");
  const match = link.match(new RegExp(`/(movie|show)/(${UUID})`, "i"));
  if (match) return `${match[1].toLowerCase()}/${match[2]}`;
  const id = String(item?.hbomaxId || "");
  return new RegExp(`^${UUID}$`, "i").test(id) ? `${kind}/${id}` : "";
}

function readJsonLd(html) {
  const block = String(html || "").match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!block) return {};
  try {
    const data = JSON.parse(block);
    return Array.isArray(data) ? data.find((item) => item?.name) || data[0] || {} : data;
  } catch {
    return {};
  }
}

function jsonLdGenres(value) {
  if (Array.isArray(value)) return value;
  const raw = String(value || "").trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return raw.split(",").map((item) => item.trim()).filter(Boolean);
}

function pickImage(images = {}, jsonLdImage, html) {
  return (
    cleanUrl(images["poster-with-logo"]) ||
    cleanUrl(images["cover-artwork"]) ||
    cleanUrl(images.default) ||
    cleanUrl(images["cover-artwork-horizontal"]) ||
    cleanUrl(jsonLdImage) ||
    cleanUrl(String(html || "").match(/property="og:image" content="([^"]+)"/i)?.[1])
  );
}

function mapHboGenres(genres = []) {
  const raw = [];
  for (const genre of genres) {
    const key = String(genre || "").trim().toLowerCase();
    if (!key) continue;
    raw.push(key);
    for (const [pattern, mapped] of GENRE_RULES) {
      if (pattern.test(key)) raw.push(mapped);
    }
  }
  return catalogGenres(raw);
}

function isCurrentlyOffered(dates) {
  const now = Date.now();
  const start = Date.parse(dates?.startDate || "");
  const end = Date.parse(dates?.endDate || "");
  if (Number.isFinite(start) && start > now) return false;
  if (Number.isFinite(end) && end < now) return false;
  return true;
}

function publishedAt(releaseDate, year) {
  if (/^(19|20)\d{2}-\d{2}-\d{2}$/.test(releaseDate)) return releaseDate;
  if (/^(19|20)\d{2}$/.test(year)) return `${year}-01-01`;
  return null;
}

function publicUrl(url) {
  const clean = cleanUrl(url);
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    if (!/^(www\.)?hbomax\.com$/i.test(parsed.hostname)) return "";
    if (!new RegExp(`^/${LOCALE}/(movie|show)/${UUID}/?$`, "i").test(parsed.pathname)) return "";
    return `${ORIGIN}${parsed.pathname.replace(/\/$/, "")}`;
  } catch {
    return "";
  }
}

async function fetchPublic(url, { chromePath, timeoutMs = 25000 } = {}, attempt = 1) {
  try {
    return await fetchText(url, { timeoutMs, headers: { accept: "text/html,application/xhtml+xml,*/*" } });
  } catch (error) {
    if (attempt < 3 && /429|5\d\d|abort|network|fetch|timeout/i.test(error.message)) {
      await sleep(400 * attempt);
      return fetchPublic(url, { chromePath, timeoutMs }, attempt + 1);
    }
    if (chromePath && !/^404\b/.test(error.message)) {
      try {
        return await dumpDom(url, { chromePath, budgetMs: 16000 });
      } catch {
        throw error;
      }
    }
    throw error;
  }
}

function metaDescription(html) {
  const description = cleanText(
    String(html || "").match(/property="og:description" content="([^"]*)"/i)?.[1] ||
      String(html || "").match(/name="description" content="([^"]*)"/i)?.[1] ||
      "",
  );
  return description.replace(/^Kijk\s+"?[^"]+"?\s+op HBO Max\.\s+Abonnementen vanaf €\s*[\d,]+\/maand\.\s*/i, "").trim();
}

function titleFromPage(html) {
  return cleanText(
    String(html || "")
      .match(/<title>([^<]+)/i)?.[1]
      ?.replace(/^Kijk\s+/i, "")
      .replace(/\s+\|\s+HBO Max$/i, "") || "",
  );
}

function cleanText(value) {
  return decodeEntities(String(value || ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function cleanUrl(value) {
  const raw = decodeEntities(String(value || "").trim()).replace(/\\u0026/g, "&");
  if (!raw || !/^https?:\/\//i.test(raw)) return null;
  return raw;
}

function unique(items) {
  return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))];
}

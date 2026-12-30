import { fetchText, sleep } from "./http.js";
import { catalogGenres } from "./genres.js";
import { decodeEntities, slugify } from "./text.js";

const SITEMAP_INDEX = "https://www.disneyplus.com/sitemap.xml";
const LOCALE = "nl-be";
const UA = "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)";
const ENTITY_PREFIX = `https://www.disneyplus.com/${LOCALE}/browse/`;
const ENTITY_ID = /^entity-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const GENRE_MAP = {
  "actie en avontuur": ["actie", "avontuur"],
  "action and adventure": ["actie", "avontuur"],
  "action-adventure": ["actie", "avontuur"],
  actie: ["actie"],
  action: ["actie"],
  avontuur: ["avontuur"],
  adventure: ["avontuur"],
  animatie: ["animatie"],
  animation: ["animatie"],
  anime: ["animatie"],
  comedy: ["komedie"],
  komedie: ["komedie"],
  humor: ["komedie"],
  "stand-up": ["komedie"],
  "stand-up comedy": ["komedie"],
  misdaad: ["misdaad"],
  crime: ["misdaad"],
  "true crime": ["misdaad"],
  documentaire: ["documentaire"],
  documentaires: ["documentaire"],
  documentary: ["documentaire"],
  docu: ["documentaire"],
  "docu-serie": ["documentaire"],
  docuseries: ["documentaire"],
  "docu series": ["documentaire"],
  "dieren en natuur": ["documentaire"],
  "animals and nature": ["documentaire"],
  natuur: ["documentaire"],
  drama: ["drama"],
  familie: ["familie"],
  family: ["familie"],
  fantasie: ["fantasie"],
  fantasy: ["fantasie"],
  geschiedenis: ["geschiedenis"],
  history: ["geschiedenis"],
  horror: ["horror"],
  muziek: ["muziek"],
  music: ["muziek"],
  musical: ["muziek"],
  musicals: ["muziek"],
  mysterie: ["mysterie"],
  mystery: ["mysterie"],
  romantiek: ["romantiek"],
  romance: ["romantiek"],
  sciencefiction: ["sciencefiction"],
  "science fiction": ["sciencefiction"],
  "sci-fi": ["sciencefiction"],
  thriller: ["thriller"],
  oorlog: ["oorlog"],
  war: ["oorlog"],
  western: ["western"],
  westerns: ["western"],
  kinderen: ["kinderen"],
  kids: ["kinderen"],
  "voor kinderen": ["kinderen"],
  reality: ["reality"],
  "reality tv": ["reality"],
  "reality-tv": ["reality"],
  sport: ["sport"],
  sports: ["sport"],
  superhelden: ["actie"],
  superheroes: ["actie"],
  "super heroes": ["actie"],
};

export async function listCatalogPrograms() {
  const errors = [];
  const programs = [];
  const seen = new Set();

  let pages = [];
  try {
    const indexXml = await fetchPublic(SITEMAP_INDEX, {
      accept: "application/xml,text/xml,*/*",
      timeoutMs: 30000,
    });
    pages = [...indexXml.matchAll(/<loc>(https:\/\/www\.disneyplus\.com\/d-sitemap-\d+\.xml)<\/loc>/g)].map((match) =>
      flatten(match[1]),
    );
    if (!pages.length) errors.push("Disney+-sitemapindex gaf geen deelsitemaps terug.");
  } catch (error) {
    return { programs: [], errors: [`Disney+-sitemap: ${error.message}`] };
  }

  let done = 0;
  await mapLimit(pages, 6, async (page) => {
    try {
      const ids = await readSitemapIds(page);
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        programs.push({
          id,
          path: id,
          url: programUrl(id),
        });
      }
    } catch (error) {
      errors.push(`${page}: ${error.message}`);
    }
    done += 1;
    if (done % 50 === 0 || done === pages.length) {
      console.log(`Disney+ sitemap ${done}/${pages.length}, ${programs.length} titels`);
    }
  });

  programs.sort((a, b) => a.id.localeCompare(b.id));
  return {
    programs,
    errors: programs.length ? errors : [...errors, "Disney+ gaf geen Belgische catalogustitels terug."],
  };
}

export async function fetchProgramDetails(id) {
  try {
    const html = await fetchPublic(programUrl(id), { timeoutMs: 30000 });
    return parseTitlePage(html, id);
  } catch (error) {
    if (/^404\b/.test(error.message)) {
      return { skip: true, id, reason: "geen titelpagina" };
    }
    throw error;
  }
}

export function listingFingerprint(program) {
  return [program.id || program.path || "", program.url || ""].join("|");
}

export function programToItem(program) {
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers: ["disneyplus"],
    url: program.url,
    image: posterUrl(program.image) || program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: false,
    source: "disneyplus",
    slugHint: slugify(program.title),
    disneyplusId: program.id || program.path,
  };
}

export function programUrl(id) {
  return `https://www.disneyplus.com/${LOCALE}/browse/${String(id || "").replace(/^\/+/, "")}`;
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

function parseTitlePage(html, id) {
  if (!html.includes("__NEXT_DATA__") && /cannot be found|pagina niet gevonden/i.test(html)) {
    return { skip: true, id, reason: "geen titelpagina" };
  }

  const payload = readNextData(html);
  if (!payload) throw new Error("geen paginagegevens");
  if (payload.hasContent === false) {
    return { skip: true, id, reason: "niet beschikbaar in België" };
  }

  const blocks = payload.stitchDocument?.mainContent || [];
  const hero = blocks.find((block) => block?._type === "DetailEntityHero");
  const details = blocks.find((block) => block?._type === "MediaDetails");
  const metadata = blocks.find((block) => block?._type === "Metadata");
  const episodes = blocks.find((block) => block?._type === "Episodes");
  if (!hero && !details) {
    return { skip: true, id, reason: "geen titelpagina" };
  }

  const title = cleanText(details?.title) || cleanText(hero?.titleVisual?.alt) || titleFromMeta(metadata?.title);
  if (!title) throw new Error("geen titel");

  const synopsis =
    cleanText(details?.summary) ||
    cleanText(hero?.synopsisText) ||
    cleanText(metaContent(metadata, "og:description")) ||
    "";
  const image = posterUrl(
    metaContent(metadata, "og:image") ||
      html.match(/property="og:image" content="([^"]+)"/i)?.[1] ||
      schemaImage(metadata),
  );
  const type = detectType({ hero, details, metadata, episodes });
  const year = firstYear(hero?.releaseYear, details?.release, schemaDate(metadata));
  const genres = disneyGenres(details?.genres || hero?.genres || metadata?.genre || []);

  return {
    skip: false,
    id,
    path: id,
    title,
    url: programUrl(id),
    image,
    synopsis,
    publishedAt: year ? `${year}-01-01` : null,
    type,
    genres,
  };
}

function readNextData(html) {
  const raw = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!raw) return null;
  try {
    return JSON.parse(raw)?.props?.pageProps || null;
  } catch {
    return null;
  }
}

function detectType({ hero, details, metadata, episodes }) {
  const schema = schemaType(metadata);
  if (schema === "Movie") return "film";
  if (schema === "TVSeries" || schema === "TVMiniSeries") return "series";
  if (episodes || hero?.seasonsAvailable || details?.seasonsAvailable) return "series";
  if (hero?.runtimeMs || details?.runtimeMs) return "film";
  return "series";
}

function disneyGenres(values) {
  const raw = [];
  for (const value of values || []) {
    const key = String(value || "")
      .trim()
      .toLowerCase();
    if (!key) continue;
    if (GENRE_MAP[key]) raw.push(...GENRE_MAP[key]);
    else raw.push(key);
  }
  return catalogGenres(raw);
}

export function posterUrl(value) {
  const raw = cleanUrl(value);
  if (!raw) return null;
  if (!/disney\.images\.edge\.bamgrid\.com/i.test(raw)) return raw;
  try {
    const url = new URL(raw);
    // Disney og:image is landscape. Forcing 0.71 pads the artwork into a broken portrait.
    if (url.searchParams.get("aspectRatio") === "0.71") {
      url.searchParams.set("aspectRatio", "1.78");
    }
    url.searchParams.set("format", url.searchParams.get("format") || "webp");
    url.searchParams.set("width", "600");
    return url.toString();
  } catch {
    return raw;
  }
}

function schemaType(metadata) {
  const graph = metadata?.ldJSON?.["@graph"] || [];
  return graph.find((entry) => entry?.["@type"] && entry["@type"] !== "BreadcrumbList")?.["@type"] || "";
}

function schemaImage(metadata) {
  const graph = metadata?.ldJSON?.["@graph"] || [];
  return graph.find((entry) => entry?.image)?.image || "";
}

function schemaDate(metadata) {
  const graph = metadata?.ldJSON?.["@graph"] || [];
  return graph.find((entry) => entry?.datePublished)?.datePublished || "";
}

function metaContent(metadata, property) {
  const tag = (metadata?.metaTags || []).find((item) => item?.property === property || item?.name === property);
  return tag?.content || "";
}

function titleFromMeta(value) {
  return cleanText(
    String(value || "")
      .replace(/^Kijk(?: de volledige afleveringen van)?\s+/i, "")
      .replace(/\s+\|\s+Disney\+$/i, ""),
  );
}

function firstYear(...values) {
  for (const value of values) {
    const match = String(value || "").match(/(?:19|20)\d{2}/);
    if (match) return match[0];
  }
  return "";
}

async function readSitemapIds(url, attempt = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept: "application/xml,text/xml,*/*",
        "accept-language": "nl-BE,nl;q=0.9,en;q=0.6",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText} for ${url}`);
    }
    if (!response.body) {
      throw new Error(`lege sitemap voor ${url}`);
    }

    const ids = new Set();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let carry = "";
    while (true) {
      const { done, value } = await reader.read();
      carry += decoder.decode(value || new Uint8Array(), { stream: !done });
      collectEntityIds(carry, ids);
      carry = carry.slice(-120);
      if (done) break;
    }
    collectEntityIds(carry, ids);
    return [...ids];
  } catch (error) {
    if (attempt < 3 && /429|5\d\d|abort|network|fetch|timeout/i.test(error.message)) {
      await sleep(400 * attempt);
      return readSitemapIds(url, attempt + 1);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function collectEntityIds(text, ids) {
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(ENTITY_PREFIX, from);
    if (at < 0) return;
    const id = flatten(text.slice(at + ENTITY_PREFIX.length, at + ENTITY_PREFIX.length + 43));
    if (ENTITY_ID.test(id)) ids.add(id);
    from = at + ENTITY_PREFIX.length;
  }
}

async function fetchPublic(url, { accept = "text/html,application/xhtml+xml,*/*", timeoutMs = 25000 } = {}, attempt = 1) {
  try {
    return await fetchText(url, { timeoutMs, headers: { accept } });
  } catch (error) {
    if (attempt < 3 && /429|5\d\d|abort|network|fetch|timeout/i.test(error.message)) {
      await sleep(400 * attempt);
      return fetchPublic(url, { accept, timeoutMs }, attempt + 1);
    }
    throw error;
  }
}

function cleanText(value) {
  return decodeEntities(String(value || ""))
    .replace(/<br\s*\/?>/gi, " ")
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

function flatten(value) {
  return Buffer.from(String(value || "")).toString();
}

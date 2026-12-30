import { dumpDom } from "./chrome.js";
import { catalogGenres } from "./genres.js";
import { sleep } from "./http.js";
import { looksPortraitUrl } from "./image-sizes.js";
import { decodeEntities, slugify } from "./text.js";

const UA = "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)";
const ORIGIN = "https://www.netflix.com";
const SEED_GENRES = ["34399", "83", "839338", "783", "6839", "1365"];
const MAX_GENRE_PAGES = 400;

const NETFLIX_GENRES = {
  actie: "actie",
  action: "actie",
  "action & adventure": "actie",
  avontuur: "avontuur",
  adventure: "avontuur",
  animatie: "animatie",
  animation: "animatie",
  anime: "animatie",
  komedie: "komedie",
  comedy: "komedie",
  comedyfilms: "komedie",
  comedyseries: "komedie",
  humor: "komedie",
  misdaad: "misdaad",
  crime: "misdaad",
  "crime movies": "misdaad",
  "crime tv shows": "misdaad",
  documentaire: "documentaire",
  documentaires: "documentaire",
  documentary: "documentaire",
  documentaries: "documentaire",
  drama: "drama",
  dramaseries: "drama",
  familie: "familie",
  family: "familie",
  "children & family movies": "familie",
  fantasie: "fantasie",
  fantasy: "fantasie",
  geschiedenis: "geschiedenis",
  history: "geschiedenis",
  horror: "horror",
  muziek: "muziek",
  music: "muziek",
  musicals: "muziek",
  mysterie: "mysterie",
  mystery: "mysterie",
  romantiek: "romantiek",
  romance: "romantiek",
  romantic: "romantiek",
  "romantic movies": "romantiek",
  scifi: "sciencefiction",
  "sci-fi": "sciencefiction",
  "sci fi": "sciencefiction",
  sciencefiction: "sciencefiction",
  "science fiction": "sciencefiction",
  thriller: "thriller",
  thrillers: "thriller",
  oorlog: "oorlog",
  war: "oorlog",
  western: "western",
  westerns: "western",
  kinderen: "kinderen",
  kids: "kinderen",
  "kids' tv": "kinderen",
  reality: "reality",
  "reality tv": "reality",
  sport: "sport",
  sports: "sport",
};

export function programUrl(id) {
  return `${ORIGIN}/be/title/${encodeURIComponent(String(id || "").trim())}`;
}

export function listingFingerprint(program) {
  return [program.path || program.id || "", program.title || "", program.type || ""].join("|");
}

export function stableImageKey(url = "") {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url || "");
  }
}

export function programToItem(program) {
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers: ["netflix"],
    url: program.url || programUrl(program.path),
    image: program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: false,
    source: "netflix",
    slugHint: slugify(program.title),
  };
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

export async function listCatalogPrograms({ chromePath } = {}) {
  const errors = [];
  const loginGenres = [];
  const byId = new Map();
  const seenGenres = new Set();
  const queue = [...SEED_GENRES];
  let pages = 0;
  let active = 0;

  await new Promise((resolve, reject) => {
    const pump = () => {
      if (!queue.length && active === 0) {
        resolve();
        return;
      }
      while (queue.length && active < 3 && pages + active < MAX_GENRE_PAGES) {
        const genreId = queue.shift();
        if (!genreId || seenGenres.has(genreId)) continue;
        seenGenres.add(genreId);
        active += 1;
        fetchGenrePage(genreId, chromePath)
          .then((page) => {
            pages += 1;
            if (page.login) {
              loginGenres.push(genreId);
              return;
            }
            for (const program of page.programs) {
              const prior = byId.get(program.path);
              byId.set(program.path, prior ? mergeListed(prior, program) : program);
            }
            for (const nextId of page.genreIds) {
              if (!seenGenres.has(nextId)) queue.push(nextId);
            }
          })
          .catch((error) => {
            pages += 1;
            errors.push(`Genre ${genreId}: ${error.message}`);
          })
          .finally(() => {
            active -= 1;
            pump();
          });
      }
      if (active === 0 && (!queue.length || pages >= MAX_GENRE_PAGES)) resolve();
    };
    try {
      pump();
    } catch (error) {
      reject(error);
    }
  });

  if (queue.length) {
    errors.push(`Netflix-genrecrawl stopte na ${MAX_GENRE_PAGES} pagina's.`);
  }
  if (loginGenres.length) {
    errors.push(`${loginGenres.length} Netflix-genrepagina's vragen een login en zijn overgeslagen.`);
  }

  const programs = [...byId.values()].sort((a, b) => a.path.localeCompare(b.path, "nl"));
  return {
    programs,
    errors: programs.length ? errors : [...errors, "Netflix gaf geen publieke catalogustitels terug."],
    listedGenres: seenGenres.size,
  };
}

export async function fetchProgramDetails(id, listed = {}, { chromePath } = {}) {
  const html = await fetchPublicHtml(programUrl(id), chromePath);
  if (html.login) return { skip: true, path: String(id), reason: "login" };
  if (html.status === 404) return { skip: true, path: String(id), reason: "niet gevonden" };
  return parseTitlePage(html.body, id, listed);
}

async function fetchGenrePage(genreId, chromePath) {
  const html = await fetchPublicHtml(`${ORIGIN}/be/browse/genre/${genreId}`, chromePath);
  if (html.login) return { login: true, programs: [], genreIds: [] };
  return parseGenrePage(html.body, genreId);
}

function parseGenrePage(html, genreId) {
  const programs = new Map();
  const genreIds = new Set();
  const cache = readGraphqlCache(html);
  const jsonLd = readJsonLd(html);

  if (cache) {
    for (const [key, value] of Object.entries(cache)) {
      if (!value || typeof value !== "object") continue;
      const id = value.videoId ? String(value.videoId) : "";
      if (!id) continue;
      const typeName = value.__typename || key.split(":")[0];
      if (typeName !== "Movie" && typeName !== "Show") continue;
      programs.set(id, {
        path: id,
        title: cleanText(value.title),
        url: programUrl(id),
        image: null,
        type: typeName === "Movie" ? "film" : "series",
        genres: [],
      });
    }
    collectLolomo(cache, programs, genreIds);
  }

  for (const item of jsonLdItems(jsonLd)) {
    const id = idFromUrl(item.url);
    if (!id) continue;
    const type = item["@type"] === "Movie" ? "film" : item["@type"] === "TVSeries" || item["@type"] === "TVShow" ? "series" : "";
    const prior = programs.get(id) || {
      path: id,
      title: "",
      url: programUrl(id),
      image: null,
      type: type || "series",
      genres: [],
    };
    prior.title = prior.title || cleanText(item.name);
    if (type) prior.type = type;
    programs.set(id, prior);
  }

  for (const match of html.matchAll(/\/browse\/genre\/(\d+)/g)) {
    genreIds.add(match[1]);
  }
  genreIds.delete(String(genreId));

  return {
    login: false,
    programs: [...programs.values()].filter((program) => program.path && program.title),
    genreIds: [...genreIds],
  };
}

function collectLolomo(cache, programs, genreIds) {
  const root = cache.ROOT_QUERY;
  if (!root || typeof root !== "object") return;
  for (const value of Object.values(root)) {
    walkLolomo(value, cache, programs, genreIds);
  }
}

function walkLolomo(node, cache, programs, genreIds) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkLolomo(item, cache, programs, genreIds);
    return;
  }
  if (node.genreId && (node.__typename === "LolomoDefaultRow" || node.isAvailableToNonMembers != null)) {
    genreIds.add(String(node.genreId));
  }
  const entityRef = node.unifiedEntity?.__ref;
  if (entityRef) {
    const entity = cache[entityRef] || {};
    const id = entity.videoId ? String(entity.videoId) : "";
    if (id) {
      const artwork = artworkFromEdge(node);
      const typeName = entity.__typename || entityRef.split(":")[0];
      const prior = programs.get(id) || {
        path: id,
        title: cleanText(entity.title),
        url: programUrl(id),
        image: null,
        type: typeName === "Movie" ? "film" : "series",
        genres: [],
      };
      prior.title = prior.title || cleanText(entity.title);
      prior.image = prior.image || artwork;
      if (typeName === "Movie") prior.type = "film";
      if (typeName === "Show") prior.type = "series";
      programs.set(id, prior);
    }
  }
  for (const value of Object.values(node)) walkLolomo(value, cache, programs, genreIds);
}

function artworkFromEdge(node) {
  const urls = [];
  for (const [key, value] of Object.entries(node)) {
    if (!key.startsWith("artwork")) continue;
    const url = cleanUrl(value?.url);
    if (url) urls.push(url);
  }
  return urls.find((url) => /HNFRnomk/i.test(url)) || urls[0] || null;
}

function boxartFromHtml(html) {
  const raw = String(html || "");
  const match =
    raw.match(/https:\/\/occ-[^"'\\\s]+\/dnm\/api\/v6\/HNFRnomk[^"'\\\s]+/i) ||
    raw.match(/https:\\\/\\\/occ-[^"']+HNFRnomk[^"']+/i);
  if (!match) return null;
  return cleanUrl(match[0].replace(/\\\//g, "/").replace(/\\u002F/g, "/"));
}

function parseTitlePage(html, id, listed) {
  const ctx = readReactContext(html);
  const gql = ctx?.models?.nmTitleGQL?.data || {};
  const meta = gql.metaData || {};
  if (meta.isAvailable === false) {
    return { skip: true, path: String(id), reason: "niet beschikbaar in België" };
  }
  if (meta.type && meta.type !== "Movie" && meta.type !== "Show") {
    return { skip: true, path: String(id), reason: "geen film of serie" };
  }

  const jsonLd = readJsonLd(html);
  const title = cleanText(gql.copy?.title) || cleanText(jsonLd?.name) || cleanText(listed.title);
  if (!title) throw new Error("geen titel");

  const type =
    meta.type === "Movie" || jsonLd?.["@type"] === "Movie" || listed.type === "film"
      ? "film"
      : "series";
  const year = latestYear(html) || yearFromJsonLd(jsonLd);
  const imageChoices = [
    cleanUrl(listed.image),
    boxartFromHtml(html),
    cleanUrl(jsonLd?.image),
    cleanUrl(html.match(/property="og:image" content="([^"]+)"/i)?.[1]),
  ].filter(Boolean);
  const image =
    imageChoices.find((url) => looksPortraitUrl(url)) ||
    imageChoices[0] ||
    cleanUrl(gql.artwork?.heroImage?.url) ||
    cleanUrl(gql.artwork?.billboard?.small);

  return {
    skip: false,
    path: String(id),
    title,
    url: programUrl(id),
    image,
    synopsis: cleanText(gql.copy?.synopsis) || cleanText(jsonLd?.description) || "",
    publishedAt: year ? `${year}-01-01` : null,
    type,
    genres: netflixGenres(gql, jsonLd),
    isFree: false,
  };
}

function netflixGenres(gql, jsonLd) {
  const raw = [];
  for (const item of gql.genreInfo?.coreGenre?.name || []) {
    raw.push(item?.name || item);
  }
  const ldGenre = jsonLd?.genre;
  if (Array.isArray(ldGenre)) raw.push(...ldGenre);
  else if (ldGenre) raw.push(ldGenre);
  return catalogGenres(raw.map(mapNetflixGenre).filter(Boolean));
}

function mapNetflixGenre(value) {
  const key = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ");
  if (!key) return "";
  if (NETFLIX_GENRES[key]) return NETFLIX_GENRES[key];
  if (key.endsWith("films") && NETFLIX_GENRES[key.replace(/films$/, "").trim()]) {
    return NETFLIX_GENRES[key.replace(/films$/, "").trim()];
  }
  if (key.endsWith("series") && NETFLIX_GENRES[key.replace(/series$/, "").trim()]) {
    return NETFLIX_GENRES[key.replace(/series$/, "").trim()];
  }
  return key;
}

function mergeListed(prior, next) {
  return {
    ...prior,
    title: prior.title || next.title,
    image: prior.image || next.image,
    type: prior.type === "film" || next.type === "film" ? "film" : prior.type || next.type,
    genres: [...new Set([...(prior.genres || []), ...(next.genres || [])])],
  };
}

async function fetchPublicHtml(url, chromePath, attempt = 1) {
  try {
    const page = await fetchHtml(url);
    if (page.body.length < 400 && chromePath) {
      const dumped = await dumpDom(url, { chromePath, budgetMs: 14000 });
      return { status: 200, url, body: dumped, login: isLoginPage(url, dumped) };
    }
    return page;
  } catch (error) {
    if (attempt < 3 && /429|5\d\d|abort|network|fetch|timeout|terminated|econnreset/i.test(error.message)) {
      await sleep(350 * attempt);
      return fetchPublicHtml(url, chromePath, attempt + 1);
    }
    if (chromePath) {
      const dumped = await dumpDom(url, { chromePath, budgetMs: 14000 });
      return { status: 200, url, body: dumped, login: isLoginPage(url, dumped) };
    }
    throw error;
  }
}

async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept: "text/html,application/xhtml+xml,*/*",
        "accept-language": "nl-BE,nl;q=0.9,en;q=0.6",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    const body = await response.text();
    if (!response.ok && response.status !== 404) {
      throw new Error(`${response.status} ${response.statusText} for ${url}`);
    }
    return {
      status: response.status,
      url: response.url,
      body,
      login: isLoginPage(response.url, body),
    };
  } finally {
    clearTimeout(timer);
  }
}

function isLoginPage(finalUrl, html) {
  return /\/login(?:\?|$)/i.test(String(finalUrl || "")) || /nextpage=https?%3A%2F%2Fwww\.netflix\.com/i.test(String(finalUrl || ""));
}

function readReactContext(html) {
  const marker = "netflix.reactContext = ";
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  const raw = html.slice(idx + marker.length).replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => `\\u00${hex}`);
  try {
    return parseJsonAt(raw, 0).value;
  } catch {
    return null;
  }
}

function readGraphqlCache(html) {
  const marker = "netflix.reactContext.models.graphql = JSON.parse('";
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  try {
    const raw = readJsSingleQuoted(html, idx + marker.length);
    const parsed = JSON.parse(raw);
    return parsed?.data && Object.keys(parsed.data).length ? parsed.data : parsed;
  } catch {
    return null;
  }
}

function readJsonLd(html) {
  const match = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function jsonLdItems(data) {
  if (!data) return [];
  if (data["@type"] === "ItemList") {
    return (data.itemListElement || []).map((entry) => entry?.item).filter(Boolean);
  }
  return data.name ? [data] : [];
}

function latestYear(html) {
  const match = String(html || "").match(/"latestYear"\s*:\s*((?:19|20)\d{2})/);
  return match ? match[1] : "";
}

function yearFromJsonLd(jsonLd) {
  const value = String(jsonLd?.startDate || "");
  const match = value.match(/((?:19|20)\d{2})/);
  return match ? match[1] : "";
}

function idFromUrl(url) {
  const match = String(url || "").match(/\/title\/(\d+)/);
  return match ? match[1] : "";
}

function readJsSingleQuoted(text, start) {
  let out = "";
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") {
      const next = text[index + 1];
      if (next === "x" && /^[0-9a-fA-F]{2}$/.test(text.slice(index + 2, index + 4))) {
        out += String.fromCharCode(parseInt(text.slice(index + 2, index + 4), 16));
        index += 3;
        continue;
      }
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(index + 2, index + 6))) {
        out += String.fromCharCode(parseInt(text.slice(index + 2, index + 6), 16));
        index += 5;
        continue;
      }
      const mapped = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"', "/": "/" }[next];
      out += mapped ?? next ?? "";
      index += 1;
      continue;
    }
    if (char === "'") return out;
    out += char;
  }
  throw new Error("onvolledige GraphQL-cache");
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

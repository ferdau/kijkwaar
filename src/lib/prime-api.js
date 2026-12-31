import { dumpDom } from "./chrome.js";
import { catalogGenres } from "./genres.js";
import { decodeEntities, slugify } from "./text.js";
import { sleep } from "./http.js";

const ORIGIN = "https://www.primevideo.com";
const LOCALE_ROOT = `${ORIGIN}/-/nl`;
const PAGINATE_URL = `${ORIGIN}/api/paginateCollection?tr=be`;
const UA = "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)";
const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SEED_PATHS = [
  "/-/nl/movie",
  "/-/nl/tv",
  "/-/nl/movie?jic=8%7CEgRzdm9k",
  "/-/nl/tv?jic=8%7CEgRzdm9k",
  "/-/nl/categories",
  "/-/nl/genre/action",
  "/-/nl/genre/comedy",
  "/-/nl/genre/documentary",
  "/-/nl/genre/drama",
  "/-/nl/genre/fantasy",
  "/-/nl/genre/horror",
  "/-/nl/genre/suspense",
  "/-/nl/genre/romance",
  "/-/nl/genre/science-fiction",
  "/-/nl/genre/kids",
  "/-/nl/genre/international",
  "/-/nl/collection/newandupcoming",
  "/-/nl/collection/EuropeanWorks",
  "/-/nl/collection/homepremiere",
];

const TITLE_TYPES = new Set(["Movie", "TV Show"]);
const SKIP_TITLE_TYPES = new Set(["episode", "trailer", "bonus", "promotion"]);

const GENRE_MAP = {
  actie: "actie",
  action: "actie",
  avontuur: "avontuur",
  adventure: "avontuur",
  animatie: "animatie",
  animation: "animatie",
  comedy: "komedie",
  komedie: "komedie",
  misdaad: "misdaad",
  crime: "misdaad",
  documentaire: "documentaire",
  documentaires: "documentaire",
  documentary: "documentaire",
  drama: "drama",
  familie: "familie",
  family: "familie",
  fantasie: "fantasie",
  fantasy: "fantasie",
  geschiedenis: "geschiedenis",
  history: "geschiedenis",
  horror: "horror",
  muziek: "muziek",
  music: "muziek",
  musical: "muziek",
  mysterie: "mysterie",
  mystery: "mysterie",
  romantiek: "romantiek",
  romance: "romantiek",
  sciencefiction: "sciencefiction",
  "science fiction": "sciencefiction",
  "science-fiction": "sciencefiction",
  spanning: "thriller",
  thriller: "thriller",
  suspense: "thriller",
  oorlog: "oorlog",
  war: "oorlog",
  western: "western",
  kinderen: "kinderen",
  kids: "kinderen",
  "kinderen en familie": "kinderen",
  reality: "reality",
  sport: "sport",
  sporten: "sport",
};

export async function listCatalogPrograms({ chromePath } = {}) {
  const errors = [];
  const programs = new Map();
  const seenPages = new Set();
  const carouselJobs = [];
  let territory = "";

  for (const path of SEED_PATHS) {
    try {
      const walked = await walkStorefront(absoluteUrl(path), { chromePath, seenPages });
      if (walked.territory) territory = walked.territory;
      for (const program of walked.programs) mergeListed(programs, program);
      carouselJobs.push(...walked.carousels);
      errors.push(...walked.errors);
    } catch (error) {
      errors.push(`${path}: ${error.message}`);
    }
  }

  if (territory && territory !== "BE") {
    errors.push(`Prime Video gaf territorium ${territory} terug, geen BE.`);
  }

  await mapLimit(carouselJobs, 3, async (job) => {
    try {
      const extras = await paginateCarousel(job);
      for (const program of extras) mergeListed(programs, program);
    } catch (error) {
      errors.push(`${job.label}: ${error.message}`);
    }
    await sleep(80);
  });

  const listed = [...programs.values()].sort((a, b) => a.path.localeCompare(b.path, "nl"));
  return {
    programs: listed,
    errors: listed.length ? errors : [...errors, "Prime Video gaf geen catalogustitels terug."],
    territory: territory || "",
  };
}

export async function fetchProgramDetails(path, listed = {}, { chromePath } = {}) {
  const compactId = compactIdFromPath(path) || listed.compactId;
  if (!compactId) throw new Error("geen titel-id");
  const page = await fetchCatalogPage(programUrl(compactId), { chromePath });
  await sleep(40);
  return parseDetailPage(page, compactId, listed);
}

export function includedWithPrime(program) {
  const offer = String(program?.offer || "");
  if (!offer) return true;
  return /gratis proefversie|eerste aflevering gratis/i.test(offer);
}

export function listingFingerprint(program) {
  return [
    program.path,
    program.titleId || "",
    program.title || "",
    program.image || "",
    program.synopsis || "",
    program.publishedAt || "",
    program.type || "",
    program.offer || "",
    program.url || "",
  ].join("|");
}

export function programToItem(program) {
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers: ["prime"],
    url: program.url,
    image: program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: false,
    source: "prime",
    slugHint: slugify(program.title),
    primePath: program.path,
  };
}

export function programUrl(compactId) {
  return `${LOCALE_ROOT}/detail/${encodeURIComponent(String(compactId || "").trim())}`;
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

async function walkStorefront(startUrl, { chromePath, seenPages }) {
  const programs = [];
  const carousels = [];
  const errors = [];
  let territory = "";
  let url = startUrl;
  let pages = 0;

  while (url && pages < 20) {
    const key = pageKey(url);
    if (seenPages.has(key)) break;
    seenPages.add(key);
    pages += 1;

    const page = await fetchCatalogPage(url, { chromePath });
    if (page.territory) territory = page.territory;
    assertBelgium(page);

    const body = page.body || {};
    const swift = body.swiftParameters || {};
    const pageParams = body.swiftPageParameters || {};
    for (const container of body.containers || []) {
      for (const entity of container.entities || []) {
        const listed = entityToListed(entity);
        if (listed) programs.push(listed);
      }
      if (container.paginationServiceToken && container.paginationTargetId) {
        carousels.push({
          label: `${pageParams.pageType || "page"}:${container.text || container.containerType || "carousel"}`,
          pageType: pageParams.pageType || "",
          pageId: pageParams.pageId || "",
          paginationTargetId: container.paginationTargetId,
          serviceToken: container.paginationServiceToken,
          startIndex: Number(container.paginationStartIndex || 20),
          estimatedTotal: Number(container.estimatedTotal || 0),
          journeyIngressContext: container.journeyIngressContext || body.journeyIngressContext || "",
          swift,
        });
      }
    }

    url = nextStorefrontUrl(url, body.pagination);
    if (url) await sleep(80);
  }

  return { programs, carousels, errors, territory };
}

async function paginateCarousel(job) {
  const programs = [];
  let startIndex = job.startIndex;
  let serviceToken = job.serviceToken;
  let targetId = job.paginationTargetId;
  const maxPages = Math.min(40, Math.ceil(((job.estimatedTotal || 400) + 20) / 20) + 2);

  for (let page = 0; page < maxPages; page += 1) {
    const payload = {
      pageType: job.pageType,
      pageId: job.pageId,
      collectionType: "Container",
      paginationTargetId: targetId,
      serviceToken,
      startIndex,
      actionScheme: "default",
      payloadScheme: "default",
      decorationScheme: job.swift?.decorationScheme,
      featureScheme: job.swift?.featureScheme,
      dynamicFeatures: job.swift?.dynamicFeatures || [],
      widgetScheme: job.swift?.widgetScheme,
      variant: job.swift?.variant,
      journeyIngressContext: job.journeyIngressContext,
    };
    const data = await postPublic(PAGINATE_URL, payload);
    for (const entity of data.entities || []) {
      const listed = entityToListed(entity);
      if (listed) programs.push(listed);
    }
    if (!data.hasMoreItems) break;
    const next = data.pagination || {};
    const nextStart = Number(data.startIndex || next.startIndex || 0);
    const nextToken = next.serviceToken || next.token || "";
    if (!nextToken || nextStart <= startIndex) break;
    startIndex = nextStart;
    serviceToken = nextToken;
    targetId = next.targetId || targetId;
    await sleep(70);
  }

  return programs;
}

function entityToListed(entity) {
  if (!entity || !TITLE_TYPES.has(entity.entityType)) return null;
  const titleId = cleanText(entity.titleID || entity.gti || entity.impressionId);
  const compactId = compactIdFromPath(entity.link?.url);
  const title = cleanTitle(entity.displayTitle || entity.title);
  if (!titleId || !compactId || !title) return null;
  const type = entity.entityType === "Movie" ? "film" : "series";
  return {
    path: catalogKey({ titleId, title, type }),
    titleId,
    compactId,
    title,
    url: programUrl(compactId),
    image: listingImage(entity.images),
    synopsis: cleanText(entity.synopsis),
    publishedAt: publishedAtFromYear(entity.releaseYear),
    type,
    offer: cleanText(entity.entitlementCues?.focusMessage?.message || entity.entitlementCues?.glanceMessage?.message),
    genres: [],
  };
}

function parseDetailPage(page, compactId, listed) {
  const state = page.body?.atf?.state || {};
  const btf = page.body?.btf?.state || {};
  const gti = state.pageTitleId || listed.titleId;
  const header = state.detail?.headerDetail?.[gti] || btf.detail?.detail?.[gti] || {};
  const self = state.self?.[gti] || {};
  const titleType = String(header.titleType || self.titleType || "").toLowerCase();
  if (SKIP_TITLE_TYPES.has(titleType) || self.isLaunched === false) {
    return { skip: true, path: listed.path, reason: "geen catalogustitel" };
  }

  const rawTitle = header.parentTitle || header.title || listed.title;
  const title = cleanTitle(rawTitle);
  if (!title) throw new Error("geen titel");

  const type = detectType(header, self, listed);
  const genres = primeGenres(header.genres);
  const image = detailImage(header.images) || listed.image || null;
  const year = header.releaseYear || yearFromDate(header.releaseDate) || yearFromPublished(listed.publishedAt);
  const synopsis = cleanText(header.synopsis) || listed.synopsis || "";
  const detailId = self.compactGTI || compactId;

  return {
    skip: false,
    path: catalogKey({ titleId: gti || listed.titleId, title, type }),
    titleId: gti || listed.titleId,
    compactId: detailId,
    title,
    url: programUrl(detailId),
    image,
    synopsis,
    publishedAt: year ? `${year}-01-01` : listed.publishedAt || null,
    type,
    genres,
    offer: listed.offer || "",
  };
}

function parsePage(html) {
  const scripts = [...String(html || "").matchAll(/<script[^>]*type="application\/json"[^>]*>(.*?)<\/script>/gs)].map(
    (match) => match[1],
  );
  if (!scripts.length) throw new Error("geen publieke catalogus-JSON");
  const data = JSON.parse(scripts[0]);
  const extra = scripts[1] ? JSON.parse(scripts[1]) : {};
  const context = extra.RequestContext || {};
  return {
    body: data?.init?.preparations?.body || {},
    territory: context.currentTerritory || context.recordTerritory || "",
    marketplaceId: context.marketplaceID || "",
  };
}

function nextStorefrontUrl(currentUrl, pagination) {
  if (!pagination) return "";
  if (pagination.url) return absoluteUrl(pagination.url);
  const token = pagination.serviceToken || pagination.token;
  const startIndex = pagination.startIndex;
  if (!token || startIndex == null) return "";
  const next = new URL(currentUrl);
  next.searchParams.set("startIndex", String(startIndex));
  next.searchParams.set("serviceToken", token);
  if (pagination.targetId) next.searchParams.set("targetId", pagination.targetId);
  if (pagination.pageNumber) next.searchParams.set("page", String(pagination.pageNumber));
  if (pagination.pageSize) next.searchParams.set("pageSize", String(pagination.pageSize));
  return withBelgium(next.toString());
}

function mergeListed(programs, program) {
  const key = catalogKey(program);
  const prior = programs.get(key);
  if (!prior) {
    programs.set(key, { ...program, path: key });
    return;
  }
  programs.set(key, {
    ...prior,
    title: prior.title || program.title,
    url: prior.url || program.url,
    image: prior.image || program.image,
    synopsis: prior.synopsis || program.synopsis,
    publishedAt: prior.publishedAt || program.publishedAt,
    offer: prior.offer || program.offer,
    compactId: prior.compactId || program.compactId,
    titleId: prior.titleId || program.titleId,
    path: key,
  });
}

function catalogKey(program) {
  if (program.type === "film") return `film:${program.titleId || program.compactId}`;
  return `series:${slugify(cleanTitle(program.title))}`;
}

function detectType(header, self, listed) {
  const titleType = String(header.titleType || self.titleType || "").toLowerCase();
  if (titleType === "movie" || header.entityType === "Movie") return "film";
  if (listed.type === "film") return "film";
  return "series";
}

function primeGenres(genres = []) {
  const raw = [];
  for (const genre of genres || []) {
    const text = cleanText(genre?.text || genre).toLowerCase();
    if (!text) continue;
    raw.push(GENRE_MAP[text] || text);
  }
  return catalogGenres(raw);
}

function listingImage(images = {}) {
  return cleanUrl(images.packshot?.url) || cleanUrl(images.poster?.url) || cleanUrl(images.cover?.url) || cleanUrl(images.hero?.url);
}

function detailImage(images = {}) {
  return cleanUrl(images.packshot) || cleanUrl(images.poster) || cleanUrl(images.covershot) || cleanUrl(images.titleshot) || cleanUrl(images.heroshot);
}

function publishedAtFromYear(year) {
  const value = String(year || "").trim();
  return /^(19|20)\d{2}$/.test(value) ? `${value}-01-01` : null;
}

function yearFromDate(value) {
  const match = String(value || "").match(/(19|20)\d{2}/);
  return match ? match[0] : "";
}

function yearFromPublished(value) {
  const match = String(value || "").match(/^(19|20)\d{2}/);
  return match ? match[0] : "";
}

function cleanTitle(value) {
  return cleanText(value)
    .replace(/,\s*(season|seizoen|saison)\s*\d+.*$/i, "")
    .replace(/\s+-\s+(season|seizoen|saison)\s*\d+.*$/i, "")
    .trim();
}

function compactIdFromPath(value) {
  const match = String(value || "").match(/\/detail\/([A-Z0-9]{10,})/i);
  return match ? match[1] : "";
}

function withBelgium(url) {
  try {
    const parsed = new URL(url, ORIGIN);
    parsed.searchParams.set("tr", "be");
    return parsed.toString();
  } catch {
    return url;
  }
}

function absoluteUrl(path) {
  const raw = decodeEntities(String(path || "").trim());
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return withBelgium(raw);
  return withBelgium(`${ORIGIN}${raw.startsWith("/") ? raw : `/${raw}`}`);
}

function pageKey(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.searchParams.delete("ref_");
    parsed.searchParams.delete("ref");
    return parsed.toString();
  } catch {
    return String(url || "");
  }
}

function assertBelgium(page) {
  if (page.territory && page.territory !== "BE") {
    throw new Error(`Prime Video territorium ${page.territory}, verwacht BE`);
  }
}

async function fetchCatalogPage(url, { chromePath } = {}, attempt = 1) {
  try {
    const html = await fetchPublic(withBelgium(url), { chromePath });
    const page = parsePage(html);
    assertBelgium(page);
    return page;
  } catch (error) {
    if (attempt < 3 && /catalogus-JSON|JSON|territorium|429|5\d\d|abort|network|fetch/i.test(error.message)) {
      await sleep(350 * attempt);
      return fetchCatalogPage(url, { chromePath }, attempt + 1);
    }
    throw error;
  }
}

async function fetchPublic(url, { chromePath, timeoutMs = 35000 } = {}, attempt = 1) {
  try {
    return await fetchText(url, timeoutMs);
  } catch (error) {
    if (attempt < 3 && /429|5\d\d|abort|network|fetch|catalogus-JSON/i.test(error.message)) {
      await sleep(350 * attempt);
      return fetchPublic(url, { chromePath, timeoutMs }, attempt + 1);
    }
    if (chromePath) {
      const html = await dumpDom(url, { chromePath, budgetMs: 14000 });
      if (html && html.length > 200) return html;
    }
    throw error;
  }
}

async function fetchText(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response = await fetch(url, {
      headers: publicHeaders(),
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok && response.status === 403) {
      response = await fetch(url, {
        headers: publicHeaders(BROWSER_UA),
        redirect: "follow",
        signal: controller.signal,
      });
    }
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function postPublic(url, payload, attempt = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...publicHeaders(),
        accept: "application/json, text/javascript, */*; q=0.01",
        "content-type": "application/x-www-form-urlencoded",
        origin: ORIGIN,
        referer: `${LOCALE_ROOT}/movie`,
        "x-requested-with": "XMLHttpRequest",
      },
      body: encodeForm(payload),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
    return await response.json();
  } catch (error) {
    if (attempt < 3 && /429|5\d\d|abort|network|fetch/i.test(error.message)) {
      await sleep(350 * attempt);
      return postPublic(url, payload, attempt + 1);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function publicHeaders(userAgent = UA) {
  return {
    "user-agent": userAgent,
    accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "accept-language": "nl-BE,nl;q=0.9,fr;q=0.8,en;q=0.6",
  };
}

function encodeForm(payload) {
  const parts = [];
  for (const [key, value] of Object.entries(payload || {})) {
    if (value == null || value === "") continue;
    if (Array.isArray(value)) {
      for (const item of value) parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
    } else if (typeof value === "boolean") {
      parts.push(`${encodeURIComponent(key)}=${value ? "1" : "0"}`);
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  }
  return parts.join("&");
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

import { gunzipSync } from "node:zlib";
import { fetchBuffer, fetchText, sleep } from "./http.js";
import { catalogGenres } from "./genres.js";
import { decodeEntities, slugify } from "./text.js";

const STOREFRONT = "https://tv.apple.com/be";
const CHANNEL_ID = "tvs.sbd.4000";
const COMING_SOON_ROOM = "edt.item.62e4314e-8707-4e17-9b77-cdb29787ba94";
const UTS = "https://uts-api.itunes.apple.com";
const UA = "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)";

const SITEMAPS = [
  { index: "https://tv.apple.com/sitemaps_tv_index_original-show_1.xml", kind: "show" },
  { index: "https://tv.apple.com/sitemaps_tv_index_original-movie_1.xml", kind: "movie" },
];

const GENRE_MAP = {
  actie: "actie",
  action: "actie",
  avontuur: "avontuur",
  adventure: "avontuur",
  "actie-avontuur": "actie",
  animatie: "animatie",
  animation: "animatie",
  comedy: "komedie",
  komedie: "komedie",
  komedies: "komedie",
  misdaad: "misdaad",
  crime: "misdaad",
  documentary: "documentaire",
  documentaire: "documentaire",
  documentaires: "documentaire",
  "non-fictie": "documentaire",
  "non fictie": "documentaire",
  drama: "drama",
  "drama's": "drama",
  dramas: "drama",
  familie: "familie",
  family: "familie",
  "voor de hele familie": "familie",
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
  "sci-fi": "sciencefiction",
  "sci fi": "sciencefiction",
  sciencefiction: "sciencefiction",
  "science fiction": "sciencefiction",
  thriller: "thriller",
  oorlog: "oorlog",
  war: "oorlog",
  western: "western",
  kids: "kinderen",
  kinderen: "kinderen",
  "kinderen en familie": "kinderen",
  reality: "reality",
  sport: "sport",
  biography: "drama",
  biografie: "drama",
};

let session = null;

export async function listCatalogPrograms() {
  const errors = [];
  const byPath = new Map();

  try {
    for (const program of await listFromOriginalSitemaps()) remember(byPath, program);
  } catch (error) {
    errors.push(`Apple TV-sitemap: ${error.message}`);
  }

  try {
    await ensureSession();
    await collectChannel(byPath, errors);
  } catch (error) {
    errors.push(`Apple TV-kanaal: ${error.message}`);
  }

  const programs = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path, "nl"));
  return {
    programs,
    errors: programs.length ? errors : [...errors, "Apple TV gaf geen catalogustitels terug."],
  };
}

export async function fetchProgramDetails(path, listed = {}) {
  const parsed = parsePath(path);
  if (!parsed) return { skip: true, path, reason: "geen titelpad" };
  const meta = await fetchMetadata(parsed);
  if (!meta?.title) throw new Error("geen titel");
  if (meta.url && !isBelgiumTitleUrl(meta.url)) {
    return { skip: true, path, reason: "geen Belgische Apple TV-pagina" };
  }
  return {
    skip: false,
    path: parsed.path,
    title: cleanText(meta.title) || listed.title || parsed.slug,
    url: programUrl(parsed.path),
    image: artworkUrl(meta.images?.coverArt2X3?.url) || artworkUrl(listed.image) || artworkUrl(meta.images?.coverArt16X9?.url),
    synopsis: cleanText(meta.description || meta.longNote || meta.heroDescription || listed.synopsis || ""),
    publishedAt: publishedAtFrom(meta.releaseDate) || listed.publishedAt || null,
    type: parsed.kind === "movie" || meta.type === "Movie" ? "film" : "series",
    genres: appleGenres([...(meta.genres || []).map((genre) => genre?.name), ...(listed.genres || [])]),
    isAppleOriginal: Boolean(meta.isAppleOriginal || listed.isAppleOriginal),
  };
}

export function listingFingerprint(program) {
  return [
    program.path || "",
    program.title || "",
    program.image || "",
    program.typeHint || "",
    program.publishedAt || "",
    (program.genres || []).join(","),
    program.isAppleOriginal ? "original" : "",
  ].join("|");
}

export function programToItem(program) {
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers: ["appletv"],
    url: program.url,
    image: program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: false,
    source: "appletv",
    slugHint: slugify(program.title),
  };
}

export function programUrl(path) {
  return `${STOREFRONT}/${String(path || "").replace(/^\/+/, "")}`;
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

async function collectChannel(byPath, errors) {
  const roomIds = new Set();
  const shelfIds = new Set();
  await paginateCanvas(`/uts/v3/canvases/channels/${CHANNEL_ID}`, (canvas) => {
    collectCanvas(canvas, byPath, roomIds, shelfIds);
  });

  await mapLimit([...roomIds], 3, async (roomId) => {
    if (roomId === COMING_SOON_ROOM) return;
    try {
      await paginateCanvas(`/uts/v3/canvases/rooms/${roomId}`, (canvas) => {
        collectCanvas(canvas, byPath, roomIds, shelfIds);
      });
    } catch (error) {
      errors.push(`Apple TV-ruimte ${roomId}: ${error.message}`);
    }
  });

  await mapLimit([...shelfIds], 4, async (shelfId) => {
    try {
      await paginateShelf(shelfId, (item) => remember(byPath, programFromLockup(item)));
    } catch (error) {
      errors.push(`Apple TV-collectie ${shelfId}: ${error.message}`);
    }
  });
}

async function listFromOriginalSitemaps() {
  const programs = [];
  const seen = new Set();
  for (const source of SITEMAPS) {
    const indexXml = await fetchPublic(source.index, { accept: "application/xml,text/xml,*/*" });
    const files = [...indexXml.matchAll(/<loc>(https:\/\/tv\.apple\.com\/sitemaps_tv_[^<]+)<\/loc>/g)].map((match) => match[1]);
    await mapLimit(files, 6, async (file) => {
      const xml = await fetchSitemapFile(file);
      const pattern = new RegExp(`<loc>(https://tv\\.apple\\.com/be/${source.kind}/[^<]+)</loc>`, "g");
      for (const match of xml.matchAll(pattern)) {
        const parsed = parseTitleUrl(decodeEntities(match[1]).trim());
        if (!parsed || seen.has(parsed.path)) continue;
        seen.add(parsed.path);
        programs.push({
          path: parsed.path,
          url: programUrl(parsed.path),
          title: "",
          image: null,
          typeHint: source.kind === "movie" ? "film" : "series",
          publishedAt: null,
          genres: [],
          synopsis: "",
          isAppleOriginal: true,
        });
      }
    });
  }
  return programs;
}

function collectCanvas(canvas, byPath, roomIds, shelfIds) {
  for (const shelf of canvas?.shelves || []) {
    const shelfId = String(shelf?.id || "");
    if (isCatalogShelf(shelfId)) shelfIds.add(shelfId);
    for (const item of shelf?.items || []) {
      if (item?.type === "Room" && item.id && item.id !== COMING_SOON_ROOM) roomIds.add(item.id);
      remember(byPath, programFromLockup(item));
    }
  }
}

function programFromLockup(item) {
  if (!item || (item.type !== "Show" && item.type !== "Movie")) return null;
  const parsed = parseTitleUrl(item.url) || parsePath(`${item.type === "Movie" ? "movie" : "show"}/${slugify(item.title || "titel")}/${item.id}`);
  if (!parsed || !item.id) return null;
  return {
    path: parsed.path.includes(item.id) ? parsed.path : `${parsed.kind}/${parsed.slug}/${item.id}`,
    url: programUrl(parsed.path.includes(item.id) ? parsed.path : `${parsed.kind}/${parsed.slug}/${item.id}`),
    title: cleanText(item.title),
    image: artworkUrl(item.images?.coverArt2X3?.url) || artworkUrl(item.images?.shelfItemImage?.url) || artworkUrl(item.images?.coverArt16X9?.url),
    typeHint: item.type === "Movie" ? "film" : "series",
    publishedAt: publishedAtFrom(item.releaseDate),
    genres: appleGenres((item.genres || []).map((genre) => genre?.name)),
    synopsis: "",
    isAppleOriginal: Boolean(item.isAppleOriginal),
  };
}

async function fetchMetadata(parsed) {
  const resource = parsed.kind === "movie" ? "movies" : "shows";
  const payload = await utsGet(`/uts/v3/${resource}/${parsed.id}/metadata`);
  return payload?.data || null;
}

async function paginateCanvas(path, onCanvas) {
  let nextToken = null;
  for (let page = 0; page < 12; page += 1) {
    const payload = await utsGet(path, nextToken ? { nextToken } : {});
    const canvas = payload?.data?.canvas;
    if (!canvas) break;
    onCanvas(canvas);
    if (!canvas.nextToken || canvas.nextToken === nextToken) break;
    nextToken = canvas.nextToken;
    await sleep(40);
  }
}

async function paginateShelf(shelfId, onItem) {
  let nextToken = null;
  for (let page = 0; page < 40; page += 1) {
    const payload = await utsGet(`/uts/v3/shelves/${shelfId}`, nextToken ? { nextToken } : {});
    const shelf = payload?.data?.shelf;
    if (!shelf) break;
    for (const item of shelf.items || []) onItem(item);
    if (!shelf.nextToken || shelf.nextToken === nextToken) break;
    nextToken = shelf.nextToken;
    await sleep(40);
  }
}

async function utsGet(path, extra = {}, attempt = 1) {
  const current = await ensureSession();
  const url = new URL(`${UTS}${path}`);
  for (const [key, value] of Object.entries({ ...current.params, locale: "nl-NL", ...extra })) {
    if (value != null && value !== "") url.searchParams.set(key, String(value));
  }
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept: "application/json",
        "accept-language": "nl-BE,nl;q=0.9,en;q=0.6",
        origin: "https://tv.apple.com",
        referer: `${STOREFRONT}?l=nl`,
      },
    });
    if (!response.ok) {
      if (attempt < 3 && (response.status === 400 || response.status === 401 || response.status === 403 || response.status === 429 || response.status >= 500)) {
        session = null;
        await sleep(250 * attempt);
        return utsGet(path, extra, attempt + 1);
      }
      throw new Error(`Apple TV-catalogus gaf ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    if (attempt < 3 && /abort|network|fetch|429|5\d\d/i.test(error.message)) {
      await sleep(250 * attempt);
      return utsGet(path, extra, attempt + 1);
    }
    throw error;
  }
}

async function ensureSession() {
  if (session?.params?.utsk) return session;
  const html = await fetchPublic(`${STOREFRONT}?l=nl`, { timeoutMs: 40000 });
  const payload = readPageJson(html);
  const config = payload?.data?.[0]?.data?.configuration || {};
  const required = config.applicationProps?.requiredParamsMap?.WithoutUtsk || {};
  const utsk = config.utskProps?.utsk;
  if (!utsk || !required.sf) throw new Error("publieke Apple TV-winkelconfiguratie ontbreekt");
  session = {
    params: {
      utscf: required.utscf,
      caller: required.caller || "web",
      sf: required.sf,
      v: required.v,
      pfm: required.pfm || "web",
      locale: "nl-NL",
      utsk,
    },
  };
  return session;
}

async function fetchSitemapFile(url) {
  const buffer = await fetchBuffer(url, { timeoutMs: 40000 });
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) return gunzipSync(buffer).toString("utf8");
  return buffer.toString("utf8");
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

function readPageJson(html) {
  const htmlText = String(html || "");
  const start = htmlText.indexOf('{"data":[{"intent"');
  if (start < 0) throw new Error("geen Apple TV-paginagegevens");
  const end = htmlText.indexOf("</script>", start);
  if (end < 0) throw new Error("geen Apple TV-paginagegevens");
  return JSON.parse(htmlText.slice(start, end));
}

function remember(byPath, program) {
  if (!program?.path) return;
  const prior = byPath.get(program.path);
  if (!prior) {
    byPath.set(program.path, program);
    return;
  }
  byPath.set(program.path, {
    ...prior,
    title: prior.title || program.title,
    image: prior.image || program.image,
    typeHint: prior.typeHint || program.typeHint,
    publishedAt: prior.publishedAt || program.publishedAt,
    genres: unique([...(prior.genres || []), ...(program.genres || [])]),
    synopsis: prior.synopsis || program.synopsis,
    isAppleOriginal: Boolean(prior.isAppleOriginal || program.isAppleOriginal),
  });
}

function parseTitleUrl(url) {
  try {
    const parsed = new URL(url, STOREFRONT);
    if (!/^(tv\.apple\.com)$/i.test(parsed.hostname)) return null;
    return parsePath(parsed.pathname.replace(/^\/be\//, ""));
  } catch {
    return null;
  }
}

function parsePath(path) {
  const clean = String(path || "")
    .replace(/^\/+/, "")
    .replace(/[?#].*$/, "");
  const match = clean.match(/^(show|movie)\/([^/]+)\/(umc\.cmc\.[a-z0-9]+)$/i);
  if (!match) return null;
  return {
    kind: match[1].toLowerCase(),
    slug: match[2],
    id: match[3],
    path: `${match[1].toLowerCase()}/${match[2]}/${match[3]}`,
  };
}

function isBelgiumTitleUrl(url) {
  return /^https:\/\/tv\.apple\.com\/be\/(show|movie)\//i.test(String(url || ""));
}

function isCatalogShelf(shelfId) {
  return /^(uts\.col\.|edt\.col\.)/i.test(shelfId) && !/ChannelUpNext|upsell|WebBanner/i.test(shelfId);
}

function appleGenres(values = []) {
  return catalogGenres(
    values.flatMap((value) => {
      const key = String(value || "")
        .trim()
        .toLowerCase();
      if (!key || key === "tv-programma" || key === "film" || key === "special interest") return [];
      return [GENRE_MAP[key] || key];
    }),
  );
}

function artworkUrl(template) {
  const raw = String(template || "").trim();
  if (!raw) return null;
  const filled = raw
    .replace(/\{w\}/g, "600")
    .replace(/\{h\}/g, "900")
    .replace(/\{c\}/g, "bb")
    .replace(/\{f\}/g, "jpg");
  return /^https:\/\//i.test(filled) ? filled : null;
}

function publishedAtFrom(value) {
  const time = Number(value);
  if (!Number.isFinite(time) || time <= 0) return null;
  const date = new Date(time > 1e12 ? time : time * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function cleanText(value) {
  return decodeEntities(String(value || ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

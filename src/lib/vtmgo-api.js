import { sleep } from "./http.js";
import { catalogGenres } from "./genres.js";
import { decodeEntities, slugify } from "./text.js";
import { collectPortraitsFromPage } from "./dpg-images.js";

const SITEMAP = "https://www.vtmgo.be/sitemap.xml";
const CONSENT = "https://www.vtmgo.be/privacygate-confirm?redirectUri=%2Fvtmgo";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const GENRE_MAP = {
  actie: "actie",
  avontuur: "avontuur",
  animatie: "animatie",
  comedy: "komedie",
  komedie: "komedie",
  "stand-up comedy": "komedie",
  misdaad: "misdaad",
  crime: "misdaad",
  documentary: "documentaire",
  documentaire: "documentaire",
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
  mystery: "mysterie",
  mysterie: "mysterie",
  romantiek: "romantiek",
  romance: "romantiek",
  "sci-fi": "sciencefiction",
  sciencefiction: "sciencefiction",
  thriller: "thriller",
  oorlog: "oorlog",
  war: "oorlog",
  western: "western",
  kids: "kinderen",
  kinderen: "kinderen",
  reality: "reality",
  "scripted reality": "reality",
  nieuws: "nieuws",
  soap: "soap",
  sport: "sport",
};

const jar = new Map();
let sessionReady = false;

export async function listCatalogPrograms() {
  const xml = await fetchPublic(SITEMAP, { accept: "application/xml,text/xml,*/*" });
  const programs = [];
  const seen = new Set();
  for (const match of xml.matchAll(/<loc>(https:\/\/www\.vtmgo\.be\/vtmgo\/[^<]+~[^<]+)<\/loc>/g)) {
    const url = decodeEntities(match[1]).trim();
    const path = pathFromUrl(url);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    programs.push({
      path,
      url: programUrl(path),
      slug: path.split("~")[0],
    });
  }
  return { programs, errors: programs.length ? [] : ["VTM GO-sitemap gaf geen titels terug."] };
}

export async function fetchProgramDetails(path) {
  const html = await fetchTitlePage(programUrl(path));
  return parseTitlePage(html, path);
}

export function listingFingerprint(program) {
  return [program.path, program.url, "access-v2"].join("|");
}

export async function listPortraitImages() {
  const portraits = new Map();
  const collections = new Set();
  const details = new Set();
  const pages = [
    "https://www.vtmgo.be/vtmgo",
    "https://www.vtmgo.be/vtmgo/zoeken",
    "https://www.vtmgo.be/vtmgo/storefront/series",
    "https://www.vtmgo.be/vtmgo/storefront/films",
    "https://www.vtmgo.be/vtmgo/storefront/kids",
    "https://www.vtmgo.be/vtmgo/storefront/cinema",
    "https://www.vtmgo.be/vtmgo/storefront/streamz",
    "https://www.vtmgo.be/vtmgo/storefront/vtmgoplus",
    "https://www.vtmgo.be/vtmgo/storefront/studio100",
  ];
  await mapLimit(pages, 4, async (url) => {
    collectPortraitsFromPage(await fetchNextPage(url), portraits, collections, details);
  });
  await mapLimit([...collections], 4, async (path) => {
    collectPortraitsFromPage(await fetchNextPage(vtmgoAbsolute(path)), portraits, collections, details);
  });
  await mapLimit([...details].filter((path) => /\/storefront\/[^/]+\/detail\//i.test(path)), 4, async (path) => {
    collectPortraitsFromPage(await fetchNextPage(vtmgoAbsolute(path)), portraits, collections, details);
  });
  return portraits;
}

export function programToItem(program) {
  const access = program.access || "free";
  const cinema = access === "cinema";
  const exclusive = access === "exclusive";
  const meer = access === "meer";
  const streamz = access === "streamz";
  const providers = streamz ? [] : cinema ? ["vtmcinema"] : exclusive ? ["vtmgoplus"] : meer ? ["vtmgo", "vtmgoplus"] : ["vtmgo"];
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers,
    url: program.url,
    image: program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: !exclusive && !cinema && !streamz,
    source: cinema ? "vtmcinema" : "vtmgo",
    slugHint: slugify(program.title),
    vtmgoPath: program.path,
  };
}

export function programUrl(path) {
  return `https://www.vtmgo.be/vtmgo/${String(path || "").replace(/^\/+/, "")}`;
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

async function fetchTitlePage(url) {
  let html = await fetchPublic(url);
  if (isPrivacyGate(html)) {
    sessionReady = false;
    jar.clear();
    await ensureSession();
    html = await fetchPublic(url);
  }
  if (isPrivacyGate(html)) throw new Error("VTM GO privacygate bleef staan");
  return html;
}

async function ensureSession() {
  if (sessionReady && jar.size) return;
  try {
    await fetchPublic(CONSENT);
  } catch {
    // De consent-URL kan ontbreken; publieke pagina's werken vaak zonder.
  }
  sessionReady = true;
}

async function fetchNextPage(url) {
  try {
    const html = await fetchTitlePage(url);
    const block = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
    if (!block) return {};
    return JSON.parse(block)?.props?.pageProps || {};
  } catch {
    return {};
  }
}

function vtmgoAbsolute(path) {
  const raw = String(path || "").trim();
  if (!raw) return "";
  if (raw.startsWith("http")) return raw;
  if (raw.startsWith("/vtmgo/")) return `https://www.vtmgo.be${raw}`;
  return `https://www.vtmgo.be/vtmgo/${raw.replace(/^\/+/, "")}`;
}

async function fetchPublic(url, { accept = "text/html,application/xhtml+xml,*/*" } = {}, attempt = 1) {
  let current = url;
  for (let hop = 0; hop < 8; hop += 1) {
    const response = await fetch(current, {
      redirect: "manual",
      headers: {
        "user-agent": UA,
        accept,
        "accept-language": "nl-BE,nl;q=0.9,en;q=0.6",
        cookie: cookieHeader(),
      },
    });
    rememberCookies(response);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error(`VTM GO redirect zonder locatie voor ${current}`);
      current = new URL(location, current).href;
      continue;
    }
    if (!response.ok) {
      if (attempt < 3 && response.status >= 500) {
        await sleep(250 * attempt);
        return fetchPublic(url, { accept }, attempt + 1);
      }
      throw new Error(`VTM GO gaf ${response.status} voor ${url}`);
    }
    return await response.text();
  }
  throw new Error(`VTM GO te veel redirects voor ${url}`);
}

function parseTitlePage(html, path) {
  const data = readJsonLd(html);
  const text = visibleText(html);
  const title = cleanText(data.name) || titleFromPath(path);
  if (!title) throw new Error("geen titel");
  const year = text.match(/Productiejaar\s+((?:19|20)\d{2})/)?.[1] || "";
  return {
    path,
    title,
    url: programUrl(path),
    image: posterUrl(data.image),
    synopsis: cleanText(data.description),
    publishedAt: year ? `${year}-01-01` : null,
    type: data["@type"] === "Movie" || /video\.movie/i.test(html) ? "film" : "series",
    genres: readGenres(html),
    access: readAccess(text),
  };
}

function readJsonLd(html) {
  const block = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!block) return {};
  try {
    const data = JSON.parse(block);
    return Array.isArray(data) ? data.find((item) => item?.name) || data[0] || {} : data;
  } catch {
    return {};
  }
}

function readGenres(html) {
  return [...html.matchAll(/<dd title="Genre"[^>]*>([^<]+)<\/dd>/gi)]
    .map((match) => GENRE_MAP[decodeEntities(match[1]).trim().toLowerCase()] || "")
    .filter(Boolean);
}

function readAccess(text) {
  if (text.includes("Kijk exclusief met Cinema")) return "cinema";
  if (text.includes("Kijk exclusief met Streamz")) return "streamz";
  if (text.includes("Kijk exclusief met VTM GO+")) return "exclusive";
  if (text.includes("Kijk meer met VTM GO+") || /Kijk nu al[\s\S]{0,40}VTM GO\+/i.test(text)) return "meer";
  if (text.includes("Inbegrepen in VTM GO+")) return "meer";
  return "free";
}

function posterUrl(value) {
  const raw = decodeEntities(String(value || "").trim());
  return raw || null;
}

function pathFromUrl(url) {
  try {
    const path = new URL(url).pathname.replace(/^\/vtmgo\//, "");
    return path.includes("~") ? path : "";
  } catch {
    return "";
  }
}

function titleFromPath(path) {
  return String(path || "")
    .split("~")[0]
    .replace(/-/g, " ")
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
  return decodeEntities(String(value || ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function isPrivacyGate(html) {
  return /Privacy Gate|myprivacy\.dpgmedia\.be\/consent/i.test(html);
}

function rememberCookies(response) {
  const lines = response.headers.getSetCookie?.() || [];
  for (const line of lines) {
    const pair = line.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
  }
}

function cookieHeader() {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

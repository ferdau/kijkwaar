import { sleep } from "./http.js";
import { catalogGenres } from "./genres.js";
import { decodeEntities, slugify } from "./text.js";
import { isDpgPortraitUrl } from "./dpg-images.js";

const BASE = "https://www.streamz.be/streamz";
const SITEMAP = `${BASE}/sitemap.xml`;
const SEARCH = `${BASE}/zoeken`;
const PREMIUM_PAGE = `${BASE}/storefront/main/detail/f339e1b3-0a2e-4660-9592-b7e185621ff7`;
const STOREFRONTS = ["main", "series", "films", "comedy", "kids"];
const UA = "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)";

const GENRE_MAP = {
  actie: "actie",
  avontuur: "avontuur",
  animatie: "animatie",
  biopic: "drama",
  comedy: "komedie",
  dans: "muziek",
  dating: "reality",
  documentary: "documentaire",
  documentaire: "documentaire",
  drama: "drama",
  familie: "familie",
  family: "familie",
  fantasy: "fantasie",
  fantasie: "fantasie",
  historisch: "geschiedenis",
  geschiedenis: "geschiedenis",
  horror: "horror",
  jeugd: "kinderen",
  kids: "kinderen",
  kinderen: "kinderen",
  komedie: "komedie",
  misdaad: "misdaad",
  musical: "muziek",
  muziek: "muziek",
  music: "muziek",
  mysterie: "mysterie",
  mystery: "mysterie",
  oorlog: "oorlog",
  politie: "misdaad",
  reality: "reality",
  romantiek: "romantiek",
  romantisch: "romantiek",
  romance: "romantiek",
  "sci-fi": "sciencefiction",
  sciencefiction: "sciencefiction",
  "stand-upcomedy": "komedie",
  superhelden: "actie",
  talentenjacht: "reality",
  thriller: "thriller",
  "true crime": "misdaad",
  western: "western",
  sport: "sport",
};

export async function listCatalogPrograms() {
  const errors = [];
  const byPath = new Map();

  try {
    for (const program of await listFromSitemap()) remember(byPath, program);
  } catch (error) {
    errors.push(`Streamz-sitemap: ${error.message}`);
  }

  const swimlaneUrls = new Set();
  await mapLimit(STOREFRONTS, 3, async (storefrontId) => {
    try {
      const data = await fetchNextPage(`${BASE}/storefront/${storefrontId}`);
      collectStorefront(byPath, swimlaneUrls, data?.props?.pageProps?.storefrontData);
    } catch (error) {
      errors.push(`Streamz-storefront ${storefrontId}: ${error.message}`);
    }
  });

  try {
    const search = await fetchNextPage(SEARCH);
    const rows = search?.props?.pageProps?.exploreData?.rows || [];
    const collections = [];
    for (const row of rows) {
      for (const item of row.items || []) {
        if (!String(item.url || "").includes("/collection/")) continue;
        const id = collectionId(item.url);
        if (id) collections.push(id);
      }
    }
    await mapLimit([...new Set(collections)], 4, async (id) => {
      try {
        const data = await fetchNextPage(`${BASE}/collection/${id}`);
        const collection = data?.props?.pageProps?.collectionData || {};
        for (const teaser of collection.teasers || []) remember(byPath, teaserToListed(teaser, collection.title));
      } catch (error) {
        errors.push(`Streamz-collectie ${id}: ${error.message}`);
      }
    });
  } catch (error) {
    errors.push(`Streamz-genres: ${error.message}`);
  }

  swimlaneUrls.add("/storefront/main/detail/f339e1b3-0a2e-4660-9592-b7e185621ff7");
  await mapLimit([...swimlaneUrls], 4, async (detailPath) => {
    try {
      const data = await fetchNextPage(absoluteUrl(detailPath));
      const row = data?.props?.pageProps?.swimlaneDetailData?.row || {};
      const premium = isPremiumRow(row.title) || absoluteUrl(detailPath) === PREMIUM_PAGE;
      for (const teaser of row.teasers || []) {
        remember(byPath, teaserToListed(teaser, row.title, premium));
      }
    } catch (error) {
      errors.push(`Streamz-lijst ${detailPath}: ${error.message}`);
    }
  });

  const programs = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path, "nl"));
  return {
    programs,
    errors: programs.length ? errors : [...errors, "Streamz gaf geen catalogustitels terug."],
  };
}

export async function fetchProgramDetails(path, listed = {}) {
  const html = await fetchPublic(programUrl(path));
  return parseTitlePage(html, path, listed);
}

export function listingFingerprint(program) {
  return [
    program.path || "",
    program.title || "",
    imageKey(program.image),
    program.typeHint || "",
    program.premiumPlus ? "plus" : "streamz",
    program.comingSoon ? "soon" : "now",
  ].join("|");
}

export function programToItem(program) {
  const plus = Boolean(program.premiumPlus);
  return {
    title: program.title,
    type: program.type === "film" ? "film" : "series",
    providers: plus ? ["streamzplus"] : ["streamz"],
    url: program.url,
    image: program.image || null,
    synopsis: program.synopsis || "",
    publishedAt: program.publishedAt || null,
    genres: catalogGenres(program.genres || []),
    isFree: false,
    source: "streamz",
    slugHint: slugify(program.title),
    streamzPath: program.path,
  };
}

export function programUrl(path) {
  return `${BASE}/${String(path || "").replace(/^\/+/, "")}`;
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

async function listFromSitemap() {
  const xml = await fetchPublic(SITEMAP, { accept: "application/xml,text/xml,*/*" });
  const programs = [];
  const seen = new Set();
  for (const match of xml.matchAll(/<loc>(https:\/\/www\.streamz\.be\/streamz\/[^<]+~[^<]+)<\/loc>/g)) {
    const url = decodeEntities(match[1]).trim();
    const path = pathFromUrl(url);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    programs.push({
      path,
      url: programUrl(path),
      title: titleFromPath(path),
      image: null,
      typeHint: "",
      premiumPlus: false,
      comingSoon: false,
    });
  }
  return programs;
}

function collectStorefront(byPath, swimlaneUrls, storefront) {
  for (const row of storefront?.rows || []) {
    const premium = isPremiumRow(row.title);
    if (row.detailUrl) swimlaneUrls.add(row.detailUrl);
    if (row.detailId && row.title) {
      remember(byPath, {
        path: pathFromTeaser(row),
        url: programUrl(pathFromTeaser(row)),
        title: cleanText(row.title),
        image: cleanUrl(row.images?.large || row.images?.compressed || row.titleArtImageUrl),
        typeHint: "",
        premiumPlus: premium,
        comingSoon: Boolean(row.comingSoon),
      });
    }
    for (const teaser of row.teasers || []) remember(byPath, teaserToListed(teaser, row.title, premium));
  }
}

function teaserToListed(teaser, rowTitle = "", premium = false) {
  const path = pathFromTeaser(teaser);
  if (!path) return null;
  return {
    path,
    url: programUrl(path),
    title: cleanText(teaser.title),
    image:
      cleanUrl(teaser.portraitImageUrl) ||
      cleanUrl(teaser.portraitTeaserImageUrl) ||
      cleanUrl(teaser.posterImageUrl) ||
      cleanUrl(teaser.imageUrl),
    typeHint: typeHintFrom(teaser.genre || rowTitle),
    premiumPlus: premium || isPremiumRow(rowTitle),
    comingSoon: Boolean(teaser.comingSoon),
  };
}

function remember(byPath, program) {
  const id = programId(program?.path);
  if (!id) return;
  const prior = byPath.get(id);
  if (!prior) {
    byPath.set(id, program);
    return;
  }
  byPath.set(id, {
    ...prior,
    title: program.title || prior.title,
    image: preferredListedImage(prior.image, program.image),
    typeHint: program.typeHint || prior.typeHint,
    premiumPlus: Boolean(prior.premiumPlus || program.premiumPlus),
    comingSoon: Boolean(prior.comingSoon || program.comingSoon),
  });
}

function parseTitlePage(html, path, listed) {
  const data = readNextData(html);
  const detail = data?.props?.pageProps?.detailData;
  if (!detail?.title?.label && !listed.title) throw new Error("geen titel");

  const labels = detail?.headerLabels || [];
  const format = labelValue(labels, "Format") || moreInfoValue(detail, "Format");
  const year = labelValue(labels, "Productiejaar") || yearFromText(html);
  const genres = [
    ...labels.filter((item) => item.accessibilityLabel === "Genre").map((item) => item.label),
    ...moreInfoItems(detail, "Genre"),
  ];
  if (/documentaire/i.test(format || "")) genres.push("documentaire");

  const title = cleanText(detail?.title?.label) || cleanText(listed.title) || titleFromPath(path);
  const canonical = pathFromUrl(data?.props?.pageProps?.currentUrl || "") || path;
  const listedImage = cleanUrl(listed.image);
  const image =
    cleanUrl(detail?.portraitImageUrl) ||
    cleanUrl(detail?.portraitTeaserImageUrl) ||
    cleanUrl(detail?.posterImageUrl) ||
    (isDpgPortraitUrl(listedImage) ? listedImage : null) ||
    listedImage ||
    cleanUrl(detail?.landscapeImageUrl) ||
    cleanUrl(detail?.landscapeTeaserImageUrl) ||
    cleanUrl(detail?.backgroundImage?.url1280) ||
    cleanUrl(detail?.title?.imageUrl);

  return {
    path: canonical,
    title,
    url: programUrl(canonical),
    image,
    landscapeImage: cleanUrl(detail?.landscapeImageUrl) || cleanUrl(detail?.landscapeTeaserImageUrl) || null,
    synopsis: cleanText(detail?.description) || metaDescription(html),
    publishedAt: year ? `${year}-01-01` : null,
    type: detectType(detail, format, listed.typeHint),
    genres: mapGenres(genres),
    premiumPlus: Boolean(listed.premiumPlus),
    comingSoon: Boolean(listed.comingSoon) || /Beschikbaar vanaf/i.test(JSON.stringify(detail?.badges || [])),
  };
}

function detectType(detail, format, typeHint) {
  if (detail?.type === "MOVIE" || /^film$/i.test(format || "") || typeHint === "film") return "film";
  return "series";
}

function mapGenres(genres) {
  return [...new Set(genres.map((genre) => GENRE_MAP[String(genre || "").trim().toLowerCase()] || "").filter(Boolean))];
}

function moreInfoValue(detail, label) {
  return moreInfoItems(detail, label)[0] || "";
}

function moreInfoItems(detail, label) {
  const rows = detail?.additionalRows || [];
  const info = rows.find((row) => row.type === "MORE_INFO")?.data?.meta || [];
  const match = info.find((item) => item.label === label);
  return (match?.items || []).map((item) => item.label).filter(Boolean);
}

function labelValue(labels, name) {
  return labels.find((item) => item.accessibilityLabel === name)?.label || "";
}

function typeHintFrom(value) {
  const hay = String(value || "").toLowerCase();
  if (/\bfilms?\b/.test(hay)) return "film";
  if (/\bseries?\b/.test(hay)) return "series";
  return "";
}

function isPremiumRow(title) {
  return /premium\s*\+/i.test(String(title || ""));
}

function pathFromTeaser(teaser) {
  return pathFromUrl(teaser?.url || "") || pathFromId(teaser);
}

function pathFromId(teaser) {
  const id = String(teaser?.detailId || "").trim();
  const slug = slugify(teaser?.title || "");
  return id && slug ? `${slug}~${id}` : "";
}

function programId(path) {
  return String(path || "").split("~")[1] || "";
}

function pathFromUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  try {
    const absolute = raw.startsWith("http") ? raw : `${BASE}${raw.startsWith("/") ? raw : `/${raw}`}`;
    const path = new URL(absolute).pathname.replace(/^\/streamz\//, "").replace(/^\//, "");
    return path.includes("~") ? path : "";
  } catch {
    return raw.includes("~") ? raw.replace(/^\/+/, "") : "";
  }
}

function collectionId(value) {
  const match = String(value || "").match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return match ? match[0] : "";
}

function absoluteUrl(path) {
  if (!path) return "";
  if (path.startsWith("http")) return path;
  return path.startsWith("/streamz/") ? `https://www.streamz.be${path}` : `${BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

function titleFromPath(path) {
  return String(path || "")
    .split("~")[0]
    .replace(/-/g, " ")
    .trim();
}

async function fetchNextPage(url) {
  const html = await fetchPublic(url);
  const data = readNextData(html);
  if (!data) throw new Error("geen publieke paginagegevens");
  return data;
}

function readNextData(html) {
  const block = String(html || "").match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!block) return null;
  try {
    return JSON.parse(block);
  } catch {
    return null;
  }
}

async function fetchPublic(url, { accept = "text/html,application/xhtml+xml,*/*" } = {}, attempt = 1) {
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept,
        "accept-language": "nl-BE,nl;q=0.9,en;q=0.6",
      },
      redirect: "follow",
    });
    if (!response.ok) {
      if (attempt < 3 && (response.status >= 500 || response.status === 429)) {
        await sleep(300 * attempt);
        return fetchPublic(url, { accept }, attempt + 1);
      }
      throw new Error(`Streamz gaf ${response.status} voor ${url}`);
    }
    return await response.text();
  } catch (error) {
    if (attempt < 3 && error.name !== "Error") {
      await sleep(300 * attempt);
      return fetchPublic(url, { accept }, attempt + 1);
    }
    if (attempt < 3 && /fetch|network|abort|timeout/i.test(error.message || error.name || "")) {
      await sleep(300 * attempt);
      return fetchPublic(url, { accept }, attempt + 1);
    }
    throw error;
  }
}

function metaDescription(html) {
  return cleanText(html.match(/<meta[^>]+name="description"[^>]+content="([^"]+)"/i)?.[1] || "");
}

function yearFromText(html) {
  return String(html || "").match(/Productiejaar[^0-9]{0,40}((?:19|20)\d{2})/)?.[1] || "";
}

function cleanText(value) {
  return decodeEntities(String(value || ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function preferredListedImage(prior, next) {
  if (isDpgPortraitUrl(next)) return next;
  if (isDpgPortraitUrl(prior)) return prior;
  return next || prior || null;
}

function cleanUrl(value) {
  const raw = decodeEntities(String(value || "").trim());
  return raw || null;
}

export function imageKey(value) {
  const raw = String(value || "").trim();
  return raw.match(/diocontent\/(\d+)/)?.[1] || raw;
}

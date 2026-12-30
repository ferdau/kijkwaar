import { sleep } from "./http.js";
import { catalogGenres } from "./genres.js";
import { slugify } from "./text.js";

const ENDPOINT = "https://www.vrt.be/vrtnu-api/graphql/public/v1";
const UA = "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)";

const BRANDS = ["een", "canvas", "ketnet", "ketnet-jr", "vrtnws", "sporza", "nws.nws.nws"];
const CONTENT_TYPES = ["series", "films", "docu", "talkshows"];
const GENRES = [
  "met-audiodescriptie",
  "cultuur",
  "entertainment",
  "human-interest",
  "humor",
  "voor-kinderen",
  "koken",
  "levensbeschouwing",
  "lifestyle",
  "muziek",
  "nieuws-en-actua",
  "nostalgie",
  "sport",
  "met-gebarentaal",
  "wetenschap-en-natuur",
];

const GENRE_LABELS = {
  "met-audiodescriptie": "",
  cultuur: "",
  entertainment: "",
  "human-interest": "",
  humor: "komedie",
  "voor-kinderen": "kinderen",
  koken: "",
  levensbeschouwing: "",
  lifestyle: "",
  muziek: "muziek",
  "nieuws-en-actua": "nieuws",
  nostalgie: "",
  sport: "sport",
  "met-gebarentaal": "",
  "wetenschap-en-natuur": "documentaire",
  films: "",
  series: "",
  docu: "documentaire",
  talkshows: "talkshow",
  film: "",
  "kinderen en jongeren": "kinderen",
  "nieuws en actua": "nieuws",
};

const LIST_QUERY = `
query($input: SearchInput, $after: ID) {
  pageSearch(input: $input) {
    ... on SearchResultPage {
      components {
        ... on ContainerNavigation {
          items {
            title
            components {
              ... on PaginatedTileList {
                paginatedItems(first: 50, after: $after) {
                  pageInfo { hasNextPage endCursor }
                  edges {
                    node {
                      ... on ProgramTile {
                        title
                        description
                        image { templateUrl }
                        primaryMeta { value }
                        action { ... on LinkAction { link } }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}`;

const PAGE_QUERY = `
query($id: ID!) {
  page(id: $id) {
    __typename
    ... on ProgramPage {
      title
      brand
      permalink
      seo { description }
      header {
        title
        richDescription { text }
        image { templateUrl }
        secondaryMeta { value }
      }
    }
  }
}`;

export function programPath(link = "") {
  const path = String(link || "").trim();
  if (!path) return "";
  const absolute = path.startsWith("http") ? path : `https://www.vrt.be${path.startsWith("/") ? path : `/${path}`}`;
  try {
    const url = new URL(absolute);
    if (!/^\/vrtmax\/a-z\/[^/]+\/?$/i.test(url.pathname) || /\/trailer\/?$/i.test(url.pathname)) return "";
    return url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  } catch {
    return "";
  }
}

export function programUrl(path) {
  return path ? `https://www.vrt.be${path}` : "";
}

export function listingFingerprint(entry) {
  return [
    entry.title || "",
    entry.description || "",
    entry.image || "",
    (entry.meta || []).join("|"),
    (entry.genres || []).join(","),
    (entry.contentTypes || []).join(","),
  ].join("::");
}

export async function listCatalogPrograms() {
  const programs = new Map();
  const errors = [];

  for (const value of BRANDS) {
    await collectFacet(programs, errors, "brand", value);
  }
  for (const value of CONTENT_TYPES) {
    await collectFacet(programs, errors, "contenttype", value);
  }
  for (const value of GENRES) {
    await collectFacet(programs, errors, "genre", value);
  }

  return { programs: [...programs.values()], errors };
}

export async function fetchProgramDetails(path) {
  const data = await graphql(PAGE_QUERY, { id: path });
  const page = data?.page;
  if (!page || page.__typename !== "ProgramPage") return null;
  const meta = (page.header?.secondaryMeta || []).map((item) => item?.value).filter(Boolean);
  const synopsis = cleanText(page.header?.richDescription?.text || page.seo?.description || "");
  return {
    title: page.header?.title || page.title || "",
    url: page.permalink || programUrl(path),
    image: posterUrl(page.header?.image?.templateUrl),
    synopsis,
    meta,
    brand: page.brand || "",
  };
}

export async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) || 1 }, run));
  return out;
}

export function programToItem(program) {
  const type = programType(program);
  const genres = catalogGenres([
    ...(program.genres || []).map(mapGenre),
    ...(program.meta || []).map(mapGenre),
    ...(program.contentTypes || []).map(mapGenre),
    type === "film" ? "" : "",
  ]);
  return {
    title: program.title,
    type,
    providers: ["vrtmax"],
    url: program.url || programUrl(program.path),
    image: program.image || null,
    landscapeImage: program.landscapeImage || null,
    synopsis: program.synopsis || "",
    publishedAt: publishedAtFromMeta(program.meta),
    genres,
    isFree: true,
    source: "vrtmax",
    slugHint: slugify(program.title),
    vrtmaxPath: program.path,
  };
}

async function collectFacet(programs, errors, name, value) {
  let after = null;
  let pages = 0;
  try {
    while (pages < 40) {
      const data = await graphql(LIST_QUERY, {
        input: { facets: [{ name, values: [value] }] },
        after,
      });
      const list = kijkList(data?.pageSearch);
      const paginated = list?.paginatedItems;
      for (const edge of paginated?.edges || []) {
        const node = edge?.node;
        const path = programPath(node?.action?.link);
        if (!path || !node?.title) continue;
        const current = programs.get(path) || {
          path,
          title: node.title,
          description: cleanText(node.description || ""),
          image: posterUrl(node.image?.templateUrl),
          meta: [],
          genres: [],
          contentTypes: [],
          brands: [],
        };
        current.title = current.title || node.title;
        current.description = current.description || cleanText(node.description || "");
        current.image = current.image || posterUrl(node.image?.templateUrl);
        current.meta = unique([...(current.meta || []), ...((node.primaryMeta || []).map((item) => item?.value).filter(Boolean))]);
        if (name === "genre") current.genres = unique([...(current.genres || []), value]);
        if (name === "contenttype") current.contentTypes = unique([...(current.contentTypes || []), value]);
        if (name === "brand") current.brands = unique([...(current.brands || []), value]);
        programs.set(path, current);
      }
      pages += 1;
      if (!paginated?.pageInfo?.hasNextPage) break;
      after = paginated.pageInfo.endCursor;
      await sleep(60);
    }
  } catch (error) {
    errors.push(`${name}:${value}: ${error.message}`);
  }
}

function kijkList(page) {
  for (const component of page?.components || []) {
    for (const item of component?.items || []) {
      if (!String(item?.title || "").startsWith("Kijk")) continue;
      const list = (item.components || []).find((entry) => entry?.paginatedItems);
      if (list) return list;
    }
  }
  return null;
}

async function graphql(query, variables = {}, attempt = 1) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": UA,
      "x-vrt-client-name": "WEB",
      "x-vrt-client-version": "1.6.0",
      "x-vrt-zone": "default",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    if (attempt < 3 && response.status >= 500) {
      await sleep(250 * attempt);
      return graphql(query, variables, attempt + 1);
    }
    throw new Error(`VRT MAX catalogus gaf ${response.status}`);
  }
  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(payload.errors[0].message || "VRT MAX catalogusfout");
  }
  return payload.data;
}

function programType(program) {
  const hay = [...(program.contentTypes || []), ...(program.meta || [])].join(" ").toLowerCase();
  return /\bfilms?\b/.test(hay) ? "film" : "series";
}

function publishedAtFromMeta(meta = []) {
  const year = meta.map(String).find((value) => /^(19|20)\d{2}$/.test(value));
  return year ? `${year}-01-01` : null;
}

function mapGenre(value) {
  const key = String(value || "").trim().toLowerCase();
  if (!key) return "";
  if (key in GENRE_LABELS) return GENRE_LABELS[key];
  return key;
}

function posterUrl(template) {
  const raw = String(template || "").trim();
  if (!raw) return null;
  const absolute = raw.startsWith("//") ? `https:${raw}` : raw;
  if (!/^https:\/\/images\.vrt\.be\//i.test(absolute)) return absolute;
  if (/[?&]w=\d+/.test(absolute)) return absolute;
  return `${absolute}${absolute.includes("?") ? "&" : "?"}w=426`;
}

function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

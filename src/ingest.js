import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { collectAppleTv } from "./collectors/appletv.js";
import { collectDisney } from "./collectors/disneyplus.js";
import { collectEpg } from "./collectors/epg.js";
import { collectHboMax } from "./collectors/hbomax.js";
import { collectNetflix } from "./collectors/netflix.js";
import { collectPlay } from "./collectors/play.js";
import { collectPodcasts } from "./collectors/podcasts.js";
import { collectPrime } from "./collectors/prime.js";
import { collectStreamz } from "./collectors/streamz.js";
import { collectVrtMax, pickVrtMaxWatchUrl, vrtMaxSearchUrl } from "./collectors/vrtmax.js";
import { collectVtmGo } from "./collectors/vtmgo.js";
import { collectYoutube } from "./collectors/youtube.js";
import { chromeAvailable } from "./lib/chrome.js";
import { readJson, writeJson } from "./lib/http.js";
import { brusselsDate, normalizeTitle, slugify } from "./lib/text.js";
import { loadEnv } from "./lib/env.js";
import { fallbackPosterRank, looksLandscapeUrl, looksPortraitUrl } from "./lib/image-sizes.js";
import { enrichPosters } from "./lib/posters.js";
import { enrichGenres } from "./lib/genres.js";
import { enrichSynopses } from "./lib/synopses.js";
import { formatDuration, timePhase } from "./lib/timing.js";

const root = resolve(import.meta.dirname, "..");

async function main() {
  loadEnv(root);
  const sources = await readJson(resolve(root, "config/sources.json"));
  const previous = (await readJson(resolve(root, "data/catalog.json"), { titles: [] })) || { titles: [] };
  const previousByKey = new Map(
    (previous.titles || []).map((title) => [title.key, title]),
  );

  await mkdir(resolve(root, "data"), { recursive: true });

  const chromePath = await resolveChromePath(sources.chromePath);
  const chromeOk = await chromeAvailable(chromePath);
  const reports = [];
  const phases = [];
  const ingestStarted = Date.now();
  let podcastShows = previous.podcastShows || [];

  const chrome = chromeOk ? chromePath : null;
  const [
    youtubeReport,
    podcastReport,
    playReport,
    tvReport,
    vrtReport,
    vtmReport,
    streamzReport,
    netflixReport,
    disneyReport,
    primeReport,
    hboReport,
    appleReport,
  ] = await Promise.all([
    timePhase(phases, "youtube", "YouTube", () =>
      safe("youtube", () =>
        collectYoutube(
          sources.youtube,
          (previous.titles || []).filter((title) => title.type === "youtube" || title.type === "short"),
        ),
      ),
    ),
    timePhase(phases, "podcast", "Podcasts", () => safe("podcast", () => collectPodcasts(sources.podcasts))),
    timePhase(phases, "play", "Play", () => safe("play", () => collectPlay())),
    timePhase(phases, "tv", "Tv-gids", () => safe("tv", () => collectEpg(sources.epgUrl, sources.primetimeChannels))),
    timePhase(phases, "vrtmax", "VRT MAX", () => safe("vrtmax", () => collectVrtMax())),
    timePhase(phases, "vtmgo", "VTM GO", () => safe("vtmgo", () => collectVtmGo())),
    timePhase(phases, "streamz", "Streamz", () => safe("streamz", () => collectStreamz(chrome))),
    timePhase(phases, "netflix", "Netflix", () => safe("netflix", () => collectNetflix(chrome))),
    timePhase(phases, "disneyplus", "Disney+", () => safe("disneyplus", () => collectDisney(chrome))),
    timePhase(phases, "prime", "Prime Video", () => safe("prime", () => collectPrime(chrome))),
    timePhase(phases, "hbomax", "HBO Max", () => safe("hbomax", () => collectHboMax(chrome))),
    timePhase(phases, "appletv", "Apple TV", () => safe("appletv", () => collectAppleTv(chrome))),
  ]);

  reports.push(youtubeReport, podcastReport);
  if (podcastReport.shows?.length) podcastShows = podcastReport.shows;
  const playItems = playReport.items || [];
  reports.push({
    ...playReport,
    items: playItems.filter((item) => (item.providers || []).includes("play")),
  });
  const kinepolisItems = playItems.filter((item) => (item.providers || []).includes("playkinepolis"));
  reports.push({
    provider: "playkinepolis",
    status: kinepolisItems.length ? "ok" : playReport.status === "error" ? "error" : "limited",
    items: kinepolisItems,
    errors: kinepolisItems.length ? [] : ["Geen Play Kinepolis-films gevonden op de publieke titelpagina's."],
  });
  reports.push(tvReport, vrtReport);
  const vtmItems = vtmReport.items || [];
  const freeItems = vtmItems.filter((item) => (item.providers || []).includes("vtmgo"));
  const plusItems = vtmItems.filter((item) => (item.providers || []).includes("vtmgoplus"));
  reports.push({ ...vtmReport, items: freeItems });
  reports.push({
    provider: "vtmgoplus",
    status: plusItems.length ? "ok" : vtmReport.status === "unsupported" ? "unsupported" : "limited",
    items: plusItems,
    errors: plusItems.length ? [] : ["Geen VTM GO+-titels gevonden op de publieke titelpagina's."],
  });
  const cinemaItems = vtmItems.filter((item) => (item.providers || []).includes("vtmcinema"));
  reports.push({
    provider: "vtmcinema",
    status: cinemaItems.length ? "ok" : vtmReport.status === "unsupported" ? "unsupported" : "limited",
    items: cinemaItems,
    errors: cinemaItems.length ? [] : ["Geen VTM Cinema-titels gevonden op de publieke titelpagina's."],
  });

  const streamzItems = streamzReport.items || [];
  reports.push({
    ...streamzReport,
    items: streamzItems.filter((item) => (item.providers || []).includes("streamz")),
  });
  const streamzPlusItems = streamzItems.filter((item) => (item.providers || []).includes("streamzplus"));
  reports.push({
    provider: "streamzplus",
    status: streamzPlusItems.length ? "ok" : streamzReport.status === "error" ? "error" : "limited",
    items: streamzPlusItems,
    errors: streamzPlusItems.length ? [] : ["Geen Streamz Premium+-titels gevonden op de publieke catalogus."],
  });
  reports.push(netflixReport, disneyReport, primeReport, hboReport, appleReport);
  keepPreviousProvider(youtubeReport, previous.titles, (title) => title.type === "youtube" || title.type === "short", "youtube");
  keepPreviousProvider(primeReport, previous.titles, (title) => (title.providers || []).includes("prime"), "prime");

  const now = new Date().toISOString();
  const merged = new Map();

  for (const report of reports) {
    for (const item of report.items || []) {
      const key = catalogKey(item);
      if (!key) continue;
      const prior = merged.get(key);
      const existing = prior || previousMatch(previousByKey, key, item);
      const firstSeenAt = existing?.firstSeenAt || now;
      const inheritedProviders = prior
        ? existing?.providers || []
        : (existing?.providers || []).filter((id) => !isCatalogProvider(id));
      const providers = new Set([...inheritedProviders, ...(item.providers || [])]);
      const playFree = (item.providers || []).includes("play") ? item.isFree !== false : existing?.playFree;
      const price = mergedPrice(prior, existing, item);
      const genres = mergeGenres(prior, item);
      const links = { ...(existing?.links || {}) };
      if (!prior) {
        for (const id of CATALOG_PROVIDERS) delete links[id];
      }
      if ((item.providers || []).includes("vtmgoplus") && !(item.providers || []).includes("vtmgo")) {
        providers.delete("vtmgo");
        if (links.vtmgo && !item.url) links.vtmgoplus = links.vtmgo;
        delete links.vtmgo;
      }
      if ((item.providers || []).includes("vtmcinema") && !(item.providers || []).includes("vtmgo")) {
        providers.delete("vtmgo");
        providers.delete("vtmgoplus");
        if ((links.vtmgo || links.vtmgoplus) && !item.url) links.vtmcinema = links.vtmgo || links.vtmgoplus;
        delete links.vtmgo;
        delete links.vtmgoplus;
      }
      if ((item.providers || []).includes("streamzplus") && !(item.providers || []).includes("streamz")) {
        providers.delete("streamz");
        if (links.streamz && !item.url) links.streamzplus = links.streamz;
        delete links.streamz;
      }
      for (const provider of item.providers || []) {
        if (provider === "vrtmax") {
          const next = item.url || vrtMaxSearchUrl(item.title);
          const picked = pickVrtMaxWatchUrl(links[provider], next);
          if (picked) links[provider] = picked;
          continue;
        }
        if (item.url) links[provider] = item.url;
      }
      const airings = [...(existing?.airings || [])];
      if (item.airsAt) {
        airings.push({
          channel: item.channel,
          channelId: item.channelId,
          airsAt: item.airsAt,
          endsAt: item.endsAt,
          episodeTitle: item.episodeTitle || "",
        });
      }
      merged.set(key, {
        key,
        slug: existing?.slug || item.slugHint || slugify(item.title),
        title: pickTitle(existing?.title, item),
        showTitle: item.showTitle || existing?.showTitle || null,
        type: preferType(existing?.type, item.type),
        providers: [...providers],
        links,
        image: pickMergedImage(existing, item),
        synopsis: pickMergedSynopsis(existing, item),
        publishedAt: pickMergedPublishedAt(existing, item),
        firstSeenAt,
        genres: [...genres],
        isFree: freeAfterMerge(existing, item, providers, playFree),
        price,
        playFree,
        channel: item.channel || existing?.channel || null,
        guest: item.guest || existing?.guest || null,
        topic: item.topic || existing?.topic || null,
        showSlug: item.showSlug || existing?.showSlug || null,
        cadenceLabel: item.cadenceLabel || existing?.cadenceLabel || null,
        nextAt: item.nextAt || existing?.nextAt || null,
        videoId: item.videoId || existing?.videoId || null,
        airings: dedupeAirings(airings),
        sources: [...new Set([...(existing?.sources || []), item.source].filter(Boolean))],
      });
    }
  }

  for (const title of merged.values()) {
    delete title.playFree;
    if (title.price == null) delete title.price;
  }

  const usedSlugs = new Set();
  const titles = await timePhase(phases, "posters", "Posters", () =>
    enrichPosters(
      [...merged.values()]
        .map((title) => ({
          ...title,
          slug: uniqueSlug(title.slug, usedSlugs),
          airings: title.airings.sort((a, b) => a.airsAt.localeCompare(b.airsAt)).slice(-12),
        }))
        .sort((a, b) => a.title.localeCompare(b.title, "nl")),
      { chromePath: chromeOk ? chromePath : null },
    ),
  );
  await timePhase(phases, "genres", "Genres", () => enrichGenres(titles));
  await timePhase(phases, "synopses", "Omschrijvingen", () =>
    enrichSynopses(titles, { chromePath: chromeOk ? chromePath : null }),
  );

  const ingestMs = Date.now() - ingestStarted;
  const timings = { totalMs: ingestMs, phases };
  console.log(`Tijd ingest totaal: ${formatDuration(ingestMs)}`);

  const catalog = {
    generatedAt: now,
    date: brusselsDate(),
    titleCount: titles.length,
    providers: reports.map((report) => ({
      id: report.provider,
      status: report.status,
      itemCount: (report.items || []).length,
      errors: report.errors || [],
    })),
    timings,
    podcastShows,
    titles,
  };

  await writeJson(resolve(root, "data/catalog.json"), catalog);
  await writeJson(resolve(root, "data/ingest-report.json"), {
    generatedAt: now,
    chromeOk,
    providers: catalog.providers,
    timings,
  });

  console.log(`Catalogus: ${titles.length} titels`);
  for (const report of catalog.providers) {
    console.log(`- ${report.id}: ${report.status} (${report.itemCount})`);
  }
}

function freeAfterMerge(existing, item, providers, playFree) {
  const playCountsAsFree = providers.has("play") && playFree !== false;
  const exclusivePlus = (providers.has("vtmgoplus") && !providers.has("vtmgo"))
    || (providers.has("streamzplus") && !providers.has("streamz") && !providers.has("vtmgo") && !playCountsAsFree);
  const exclusiveCinema = providers.has("vtmcinema") && !providers.has("vtmgo");
  if (exclusivePlus || exclusiveCinema) {
    return ["vrtmax", "tv", "youtube", "podcast"].some((id) => providers.has(id)) || playCountsAsFree;
  }
  if ((item.providers || []).includes("play") && item.isFree === false) {
    const freeElsewhere = ["vrtmax", "vtmgo", "tv", "youtube", "podcast"].some((id) => providers.has(id));
    if (freeElsewhere) return true;
    return Boolean(existing?.isFree && (existing?.providers || []).some((id) => id !== "play"));
  }
  if ((item.providers || []).includes("playkinepolis")) {
    const freeElsewhere = ["vrtmax", "vtmgo", "play", "tv", "youtube", "podcast"].some((id) => providers.has(id));
    if (freeElsewhere) return true;
    return Boolean(existing?.isFree && (existing?.providers || []).some((id) => id !== "playkinepolis" && id !== "play"));
  }
  return Boolean(existing?.isFree || item.isFree);
}

function mergedPrice(prior, existing, item) {
  const next = Number(item.price);
  if (!prior) return Number.isFinite(next) && next > 0 ? next : null;
  const prev = Number(existing?.price);
  const values = [prev, next].filter((value) => Number.isFinite(value) && value > 0);
  return values.length ? Math.min(...values) : null;
}

function catalogKey(item) {
  const titled = normalizeTitle(item.showTitle && item.type !== "tv" ? `${item.showTitle} ${item.title}` : item.title);
  if (item.type === "youtube" || item.type === "short") return `${item.type}:${item.videoId || titled}`;
  if (item.type === "podcast") return `podcast:${normalizeTitle(`${item.showSlug || item.showTitle || ""} ${item.title}`)}`;
  return titled;
}

function previousMatch(previousByKey, key, item) {
  const direct = previousByKey.get(key);
  if (direct) return sanitizePrevious(direct, item);
  const legacy = normalizeTitle(item.showTitle && item.type !== "tv" ? `${item.showTitle} ${item.title}` : item.title);
  const old = previousByKey.get(legacy);
  if (!old) return null;
  if (old.type === item.type) return sanitizePrevious(old, item);
  const loose = new Set(["youtube", "short", "podcast"]);
  if (!loose.has(item.type) && !loose.has(old.type)) return sanitizePrevious(old, item);
  return null;
}

function sanitizePrevious(old, item) {
  if (item.type === "youtube" || item.type === "short") {
    return {
      ...old,
      type: item.type,
      providers: ["youtube"],
      links: old.links?.youtube ? { youtube: old.links.youtube } : {},
    };
  }
  if (item.type === "podcast") {
    return {
      ...old,
      type: "podcast",
      providers: ["podcast"],
      links: old.links?.podcast ? { podcast: old.links.podcast } : {},
    };
  }
  const links = { ...(old.links || {}) };
  delete links.youtube;
  delete links.podcast;
  return {
    ...old,
    providers: (old.providers || []).filter((id) => id !== "youtube" && id !== "podcast"),
    links,
  };
}

function pickTitle(existing, item) {
  if (item.type === "youtube" || item.type === "short" || item.type === "podcast") return item.title;
  return existing || item.title;
}

function preferType(current, next) {
  const rank = { film: 4, series: 3, youtube: 2, short: 2, podcast: 2, tv: 1 };
  if (!current) return next || "series";
  if (next === "short" || current === "short") return "short";
  return (rank[next] || 0) > (rank[current] || 0) ? next : current;
}

function latest(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a > b ? a : b;
}

const CATALOG_PROVIDERS = [
  "vrtmax",
  "vtmgo",
  "vtmgoplus",
  "vtmcinema",
  "play",
  "playkinepolis",
  "streamz",
  "streamzplus",
  "netflix",
  "disneyplus",
  "prime",
  "hbomax",
  "appletv",
];

function isVtmProvider(id) {
  return id === "vtmgo" || id === "vtmgoplus" || id === "vtmcinema";
}

function isCatalogProvider(id) {
  return CATALOG_PROVIDERS.includes(id);
}

function hasVtmProvider(title) {
  return (title?.providers || []).some(isVtmProvider);
}

function hasPlayProvider(title) {
  return (title?.providers || []).some((id) => id === "play" || id === "playkinepolis");
}

function pickMergedImage(existing, item) {
  const preferred = pickPreferredProviderImage(existing, item);
  const filmOrSeries = ["film", "series"].includes(item?.type) || ["film", "series"].includes(existing?.type);
  if (!filmOrSeries) return preferred;
  const options = [...new Set([existing?.image, item?.image, preferred].filter(Boolean))];
  return pickCatalogImage(options, preferred || existing?.image || item?.image || null);
}

function pickCatalogImage(options, fallback) {
  if (!options.length) return fallback;
  const bestRank = Math.min(...options.map((url) => fallbackPosterRank(url)));
  const pool = options.filter((url) => fallbackPosterRank(url) === bestRank);
  const portrait = pool.find((url) => looksPortraitUrl(url));
  if (portrait) return portrait;
  const usable = pool.find((url) => !looksLandscapeUrl(url));
  return usable || pool[0] || fallback;
}

function pickPreferredProviderImage(existing, item) {
  if ((item.providers || []).includes("vrtmax") && item.image) return item.image;
  if ((existing?.providers || []).includes("vrtmax") && existing?.image) return existing.image;
  if (hasVtmProvider(item) && item.image) return item.image;
  if (hasVtmProvider(existing) && existing?.image) return existing.image;
  if (hasPlayProvider(item) && item.image) return item.image;
  if (hasPlayProvider(existing) && existing?.image) return existing.image;
  return item.image || existing?.image || null;
}

function pickMergedSynopsis(existing, item) {
  if ((item.providers || []).includes("vrtmax") && item.synopsis) return item.synopsis;
  if ((existing?.providers || []).includes("vrtmax") && existing?.synopsis) return existing.synopsis;
  if (hasVtmProvider(item) && item.synopsis) return item.synopsis;
  if (hasVtmProvider(existing) && existing?.synopsis) return existing.synopsis;
  if (hasPlayProvider(item) && item.synopsis) return item.synopsis;
  if (hasPlayProvider(existing) && existing?.synopsis) return existing.synopsis;
  return item.synopsis || existing?.synopsis || "";
}

function mergeGenres(prior, item) {
  const itemIsVrt = (item.providers || []).includes("vrtmax");
  const priorIsVrt = (prior?.providers || []).includes("vrtmax");
  if (itemIsVrt) return new Set([...(priorIsVrt ? prior.genres || [] : []), ...(item.genres || [])]);
  if (priorIsVrt) return new Set(prior.genres || []);
  const itemIsVtm = hasVtmProvider(item);
  const priorIsVtm = hasVtmProvider(prior);
  if (itemIsVtm) return new Set([...(priorIsVtm ? prior.genres || [] : []), ...(item.genres || [])]);
  if (priorIsVtm) return new Set(prior.genres || []);
  const itemIsPlay = hasPlayProvider(item);
  const priorIsPlay = hasPlayProvider(prior);
  if (itemIsPlay) return new Set([...(priorIsPlay ? prior.genres || [] : []), ...(item.genres || [])]);
  if (priorIsPlay) return new Set(prior.genres || []);
  return new Set([...(prior?.genres || []), ...(item.genres || [])]);
}

function pickMergedPublishedAt(existing, item) {
  if ((item.providers || []).includes("vrtmax")) return item.publishedAt || null;
  if ((existing?.providers || []).includes("vrtmax")) return existing.publishedAt || null;
  if (hasVtmProvider(item)) return item.publishedAt || null;
  if (hasVtmProvider(existing)) return existing.publishedAt || null;
  if (hasPlayProvider(item)) return item.publishedAt || null;
  if (hasPlayProvider(existing)) return existing.publishedAt || null;
  return latest(existing?.publishedAt, item.publishedAt);
}

function dedupeAirings(airings) {
  const seen = new Set();
  return airings.filter((airing) => {
    const key = `${airing.channelId}-${airing.airsAt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueSlug(slug, used) {
  let candidate = slug || "titel";
  let i = 2;
  while (used.has(candidate)) {
    candidate = `${slug}-${i}`;
    i += 1;
  }
  used.add(candidate);
  return candidate;
}

async function resolveChromePath(configured) {
  const candidates = [
    process.env.CHROME_PATH,
    configured,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const path of candidates) {
    if (await chromeAvailable(path)) return path;
  }
  return configured;
}

async function safe(name, fn) {
  try {
    return await fn();
  } catch (error) {
    return { provider: name, status: "error", items: [], errors: [error.message] };
  }
}

function keepPreviousProvider(report, previousTitles, match, provider) {
  if ((report.items || []).length) return;
  const kept = (previousTitles || []).filter(match).map((title) => previousTitleToItem(title, provider));
  if (!kept.length) return;
  report.items = kept;
  report.status = "limited";
  report.errors = [...(report.errors || []), "Vorige catalogustitels blijven staan omdat de bron niets teruggaf."];
}

function previousTitleToItem(title, provider) {
  return {
    title: title.title,
    showTitle: title.showTitle || title.channel || null,
    type: title.type,
    providers: [provider],
    url: title.links?.[provider] || "",
    image: title.image || null,
    synopsis: title.synopsis || "",
    publishedAt: title.publishedAt || null,
    genres: title.genres || [],
    isFree: Boolean(title.isFree),
    source: provider,
    channel: title.channel || null,
    videoId: title.videoId || null,
    slugHint: title.slug,
  };
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

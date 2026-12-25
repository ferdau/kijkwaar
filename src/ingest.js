import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { collectDisney } from "./collectors/disneyplus.js";
import { collectEpg } from "./collectors/epg.js";
import { collectNetflix } from "./collectors/netflix.js";
import { collectPlay } from "./collectors/play.js";
import { collectPodcasts } from "./collectors/podcasts.js";
import { collectStreamz } from "./collectors/streamz.js";
import { fetchJsonTmdb, tmdbEnabled } from "./collectors/tmdb.js";
import { unsupportedProviders } from "./collectors/unsupported.js";
import { collectVrtMax, pickVrtMaxWatchUrl, vrtMaxSearchUrl } from "./collectors/vrtmax.js";
import { collectVtmGo } from "./collectors/vtmgo.js";
import { collectYoutube } from "./collectors/youtube.js";
import { chromeAvailable } from "./lib/chrome.js";
import { readJson, writeJson } from "./lib/http.js";
import { brusselsDate, normalizeTitle, slugify } from "./lib/text.js";
import { loadEnv } from "./lib/env.js";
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

  reports.push(await timePhase(phases, "youtube", "YouTube", () => safe("youtube", () => collectYoutube(sources.youtube))));
  const podcastReport = await timePhase(phases, "podcast", "Podcasts", () => safe("podcast", () => collectPodcasts(sources.podcasts)));
  reports.push(podcastReport);
  if (podcastReport.shows?.length) podcastShows = podcastReport.shows;
  reports.push(await timePhase(phases, "play", "Play", () => safe("play", () => collectPlay())));
  reports.push(await timePhase(phases, "tv", "Tv-gids", () => safe("tv", () => collectEpg(sources.epgUrl, sources.primetimeChannels))));

  if (chromeOk) {
    reports.push(await timePhase(phases, "vrtmax", "VRT MAX", () => safe("vrtmax", () => collectVrtMax(chromePath))));
    const vtmReport = await timePhase(phases, "vtmgo", "VTM GO", () => safe("vtmgo", () => collectVtmGo(chromePath)));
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
    const streamzReport = await timePhase(phases, "streamz", "Streamz", () => safe("streamz", () => collectStreamz(chromePath)));
    const streamzItems = streamzReport.items || [];
    reports.push({
      ...streamzReport,
      items: streamzItems.filter((item) => (item.providers || []).includes("streamz")),
    });
    const streamzPlusItems = streamzItems.filter((item) => (item.providers || []).includes("streamzplus"));
    reports.push({
      provider: "streamzplus",
      status: streamzPlusItems.length ? "limited" : streamzReport.status === "unsupported" ? "unsupported" : "limited",
      items: streamzPlusItems,
      errors: streamzPlusItems.length
        ? ["Streamz Premium+ toont de publieke blockbusterlijst, niet de volledige catalogus."]
        : ["Geen Streamz Premium+-titels gevonden op de publieke pagina."],
    });
    reports.push(await timePhase(phases, "netflix", "Netflix", () => safe("netflix", () => collectNetflix(chromePath))));
    reports.push(await timePhase(phases, "disneyplus", "Disney+", () => safe("disneyplus", () => collectDisney(chromePath))));
  } else {
    for (const provider of ["vrtmax", "vtmgo", "vtmgoplus", "vtmcinema", "streamz", "streamzplus", "netflix", "disneyplus"]) {
      reports.push({
        provider,
        status: "unsupported",
        items: [],
        errors: ["Google Chrome ontbreekt, dus JavaScript-catalogi kunnen niet gelezen worden."],
      });
    }
  }

  if (tmdbEnabled()) {
    for (const [provider, label] of [
      ["prime", "Prime Video"],
      ["hbomax", "HBO Max"],
      ["appletv", "Apple TV"],
    ]) {
      const items = await timePhase(phases, provider, label, () => fetchJsonTmdb(provider).catch(() => []));
      reports.push({
        provider,
        status: items.length ? "ok" : "unsupported",
        items,
        errors: items.length ? [] : ["TMDB gaf geen titels terug voor deze dienst."],
      });
    }
  } else {
    reports.push(...unsupportedProviders());
  }

  const now = new Date().toISOString();
  const merged = new Map();

  for (const report of reports) {
    for (const item of report.items || []) {
      const key = catalogKey(item);
      if (!key) continue;
      const prior = merged.get(key);
      const existing = prior || previousMatch(previousByKey, key, item);
      const firstSeenAt = existing?.firstSeenAt || now;
      const providers = new Set([...(existing?.providers || []), ...(item.providers || [])]);
      const genres = new Set([...(prior?.genres || []), ...(item.genres || [])]);
      const links = { ...(existing?.links || {}) };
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
          const next = item.url && !/themoviedb\.org/i.test(item.url) ? item.url : vrtMaxSearchUrl(item.title);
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
        image: item.image || existing?.image || null,
        synopsis: item.synopsis || existing?.synopsis || "",
        publishedAt: latest(existing?.publishedAt, item.publishedAt),
        firstSeenAt,
        genres: [...genres],
        isFree: freeAfterMerge(existing, item, providers),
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
    const current = title.links?.vrtmax;
    if (!current || !/themoviedb\.org/i.test(current)) continue;
    title.links = { ...title.links, vrtmax: vrtMaxSearchUrl(title.title) };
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
    tmdb: tmdbEnabled(),
    providers: catalog.providers,
    timings,
  });

  console.log(`Catalogus: ${titles.length} titels`);
  for (const report of catalog.providers) {
    console.log(`- ${report.id}: ${report.status} (${report.itemCount})`);
  }
}

function freeAfterMerge(existing, item, providers) {
  const exclusivePlus = (providers.has("vtmgoplus") && !providers.has("vtmgo"))
    || (providers.has("streamzplus") && !providers.has("streamz") && !providers.has("vtmgo") && !providers.has("play"));
  const exclusiveCinema = providers.has("vtmcinema") && !providers.has("vtmgo");
  if (exclusivePlus || exclusiveCinema) {
    return ["vrtmax", "play", "tv", "youtube", "podcast"].some((id) => providers.has(id));
  }
  return Boolean(existing?.isFree || item.isFree);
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

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

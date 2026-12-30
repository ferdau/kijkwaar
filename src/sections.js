import { brusselsDate, brusselsHour, daysAgo, hoursAgo } from "./lib/text.js";
import { episodeNumberFromTitle } from "./lib/classify.js";

const SOAP_HINTS = ["familie", "thuis", "lisa", "spoed", "wittekerke", "home and away", "sturm der liebe"];

export const PRIME_CHANNELS = ["VRT 1", "VTM", "Play4"];
export const SECONDARY_CHANNELS = ["VRT CANVAS", "Play5", "VTM 2"];
export const TERTIARY_CHANNELS = ["Ketnet", "VTM 3", "Play6", "Play7"];

export function weeklyNewFilmSeries(catalog, now = new Date()) {
  const titles = catalog.titles || [];
  const start = catalogStart(titles);
  return sortNew(titles.filter((title) => (title.type === "film" || title.type === "series") && isWeeklyNew(title, now, start)));
}

export function buildSections(catalog, sectionDefs, now = new Date()) {
  const titles = catalog.titles || [];
  const today = brusselsDate(now);
  const start = catalogStart(titles);
  const built = sectionDefs.map((def) => {
    if (def.id === "vanavond") {
      const pool = tonightPool(titles, today);
      return { ...def, pool, items: completeTonight(pool) };
    }
    return {
      ...def,
      items: pick(def.id, titles, now, today, start).slice(0, 24),
    };
  });
  return built;
}

function pick(id, titles, now, today, start) {
  switch (id) {
    case "nieuw-24u":
      return sortNew(titles.filter((title) => title.type !== "short" && isFresh(title, now, start, 24)));
    case "vanavond":
      return completeTonight(tonightPool(titles, today));
    case "vanavond-20u":
      return tonight(titles, today, 19.75, 21.25).filter((title) =>
        title.airings?.some((airing) => PRIME_CHANNELS.includes(airing.channel)),
      );
    case "primetime":
      return sortAir(titles.filter((title) => title.airings?.some((airing) => isPrimetime(airing) && daysAgo(airing.airsAt, now) <= 7 && daysAgo(airing.airsAt, now) >= -1)));
    case "nieuw-deze-week":
      return sortNew(titles.filter((title) => isWeeklyNew(title, now, start)));
    case "youtube-week":
      return sortNew(titles.filter((title) => title.type === "youtube" && daysAgo(title.publishedAt, now) <= 8));
    case "podcast-week":
      return sortNew(titles.filter((title) => title.type === "podcast" && daysAgo(title.publishedAt, now) <= 8));
    case "shorts-week":
      return sortNew(titles.filter((title) => title.type === "short" && daysAgo(title.publishedAt, now) <= 8));
    case "nu-live":
      return sortAir(titles.filter((title) => title.airings?.some((airing) => isLive(airing, now))));
    case "gemist-gisteren": {
      const yesterday = brusselsDate(new Date(now.getTime() - 864e5));
      const missed = titles.filter((title) => title.airings?.some((airing) => brusselsDate(new Date(airing.airsAt)) === yesterday));
      if (missed.length) return sortAir(missed);
      return sortAir(titles.filter((title) => title.airings?.some((airing) => {
        const start = new Date(airing.airsAt);
        return brusselsDate(start) === brusselsDate(now) && start < now;
      })));
    }
    case "weekend":
      return sortAir(titles.filter((title) => title.airings?.some((airing) => isWeekend(airing.airsAt))));
    case "series":
      return popularish(titles.filter((title) => title.type === "series"));
    case "films":
      return popularish(titles.filter((title) => title.type === "film"));
    case "documentaires":
      return byGenre(titles, "documentaire");
    case "reality":
      return byGenre(titles, "reality");
    case "komedie":
      return byGenre(titles, "komedie");
    case "kinderen":
      return titles.filter((title) => isWatchTitle(title) && title.genres?.includes("kinderen"));
    case "nieuws":
      return byGenre(titles, "nieuws");
    case "sport":
      return byGenre(titles, "sport");
    case "talkshows":
      return titles.filter((title) => /talk|gert| tafel |van gils|deaf/i.test(title.title));
    case "true-crime":
      return byGenre(titles, "true-crime");
    case "vlaamse-fictie":
      return titles.filter((title) => title.type === "series" && isFlemish(title));
    case "internationale-series":
      return titles.filter((title) => title.type === "series" && !isFlemish(title) && title.providers?.some((p) => ["netflix", "disneyplus", "streamz", "streamzplus", "play", "vtmgo", "vtmgoplus"].includes(p)));
    case "gratis":
      return popularish(titles.filter((title) => title.isFree));
    case "vrtmax":
      return popularish(titles.filter((title) => title.providers?.includes("vrtmax")));
    case "vtmgo":
      return popularish(titles.filter((title) => title.providers?.some((provider) => provider === "vtmgo" || provider === "vtmgoplus")));
    case "play":
      return popularish(titles.filter((title) => title.providers?.includes("play")));
    case "streamz":
      return popularish(titles.filter((title) => title.providers?.some((provider) => provider === "streamz" || provider === "streamzplus")));
    case "netflix":
      return popularish(titles.filter((title) => title.providers?.includes("netflix")));
    case "disneyplus":
      return popularish(titles.filter((title) => title.providers?.includes("disneyplus")));
    case "online":
      return sortNew(titles.filter((title) => title.type === "youtube"));
    case "youtube":
      return sortNew(titles.filter((title) => title.type === "youtube"));
    case "shorts":
      return sortNew(titles.filter((title) => title.type === "short"));
    case "podcasts":
      return sortNew(titles.filter((title) => title.type === "podcast"));
    case "net-begonnen":
      return sortNew(titles.filter((title) => title.type === "series" && !isLongRunner(title) && !isNews(title) && (isPilot(title) || publishedWithin(title, 21 * 24, now) || appearedAfterCatalogStart(title, start, now, 10 * 24))));
    case "familieavond":
      return titles.filter((title) => title.genres?.includes("kinderen") || title.genres?.includes("komedie") || title.type === "film");
    case "eigen-bodem":
      return titles.filter((title) => isFlemish(title));
    case "canvas":
      return titles.filter((title) => title.channel === "VRT CANVAS" || title.airings?.some((a) => a.channel === "VRT CANVAS"));
    case "ketnet":
      return titles.filter((title) => isWatchTitle(title) && (title.channel === "Ketnet" || title.airings?.some((a) => a.channel === "Ketnet")));
    case "vrt1":
      return titles.filter((title) => title.airings?.some((a) => a.channel === "VRT 1"));
    case "vtm":
      return titles.filter((title) => title.airings?.some((a) => a.channel === "VTM"));
    case "play4":
      return titles.filter((title) => title.airings?.some((a) => a.channel === "Play4"));
    case "klassiekers":
      return titles.filter((title) => /backeljau|fawlty|mr\. bean|columbo|friends/i.test(title.title));
    case "nieuwe-films":
      return sortLatest(titles.filter((title) => title.type === "film" && isFresh(title, now, start, 21 * 24)));
    case "korte-kijk":
      return sortNew(titles.filter((title) => title.type === "short"));
    case "binge":
      return titles.filter((title) => title.type === "series" && (title.providers || []).length >= 1);
    case "achter-de-schermen":
      return titles.filter((title) => /achter de schermen|media/i.test(`${title.title} ${title.showTitle || ""}`));
    case "comedy-specials":
      return titles.filter((title) => /agnew|special|comedy cup|stand-up/i.test(title.title));
    case "koken":
      return titles.filter((title) => /koken|kitchen|restaurant|bak|chef|meester/i.test(title.title));
    case "muziek":
      return titles.filter((title) => /muziek|singer|k3|concert/i.test(title.title) || title.genres?.includes("muziek"));
    case "binnenkort":
      return sortAir(titles.filter((title) => title.airings?.some((airing) => new Date(airing.airsAt) > now && daysAgo(airing.airsAt, now) >= -3)));
    case "niet-ondersteund":
      return [];
    default:
      return [];
  }
}

function freshStamp(title) {
  return title.publishedAt || title.firstSeenAt;
}

function catalogStart(titles) {
  return titles.map((title) => title.firstSeenAt).filter(Boolean).sort()[0] || null;
}

function isFirstCatalogBatch(title, start) {
  if (!title.firstSeenAt || !start) return false;
  return Math.abs(new Date(title.firstSeenAt) - new Date(start)) < 3 * 36e5;
}

function publishedWithin(title, hours, now) {
  if (!title.publishedAt) return false;
  const age = hoursAgo(title.publishedAt, now);
  return age >= 0 && age <= hours;
}

function appearedAfterCatalogStart(title, start, now, hours) {
  if (!title.firstSeenAt || isFirstCatalogBatch(title, start)) return false;
  const age = hoursAgo(title.firstSeenAt, now);
  return age >= 0 && age <= hours;
}

function airedPrimetimeWithin(title, hours, now) {
  if (isNews(title)) return false;
  return (title.airings || []).some((airing) => {
    const age = hoursAgo(airing.airsAt, now);
    if (!(age >= 0 && age <= hours)) return false;
    if (!isPrimetime(airing)) return false;
    const duration = airing.endsAt ? (new Date(airing.endsAt) - new Date(airing.airsAt)) / 60000 : 30;
    return duration >= 20;
  });
}

function isWatchTitle(title) {
  return title.type !== "youtube" && title.type !== "short" && title.type !== "podcast";
}

function isNews(title) {
  return title.genres?.includes("nieuws") || /nieuws|journaal|telefacts/i.test(title.title);
}

function isFresh(title, now, start, hours) {
  if (title.type === "youtube" || title.type === "short" || title.type === "podcast") return publishedWithin(title, hours, now);
  if (publishedWithin(title, hours, now) && !isNews(title)) return true;
  if (appearedAfterCatalogStart(title, start, now, hours) && title.type !== "tv") return true;
  return airedPrimetimeWithin(title, hours, now);
}

function isWeeklyNew(title, now, start) {
  if (title.type === "youtube" || title.type === "podcast") {
    return daysAgo(title.publishedAt, now) <= 7;
  }
  if (title.type === "short") return false;
  if (isLongRunner(title) || isNews(title)) return false;
  return isFresh(title, now, start, 7 * 24);
}

function isPilot(title) {
  const stamps = [title.title, ...(title.airings || []).map((airing) => airing.episodeTitle || "")];
  return stamps.some((value) => episodeNumberFromTitle(value) === 1 || /\b(aflevering|episode)\s*1\b/i.test(value));
}

function isLongRunner(title) {
  const hay = `${title.title} ${(title.airings || []).map((airing) => airing.episodeTitle || "").join(" ")}`.toLowerCase();
  if (SOAP_HINTS.some((hint) => hay.includes(hint))) return true;
  const episode = episodeNumberFromTitle(hay);
  return Boolean(episode && episode > 8);
}

function isFlemish(title) {
  return (title.providers || []).some((provider) => ["vrtmax", "vtmgo", "vtmgoplus", "vtmcinema", "play", "streamz", "streamzplus"].includes(provider));
}

function tonightPool(titles, today) {
  const channels = [
    ...PRIME_CHANNELS.map((name) => ({ name, tier: "prime", weight: 1 })),
    ...SECONDARY_CHANNELS.map((name) => ({ name, tier: "secondary", weight: 0.38 })),
    ...TERTIARY_CHANNELS.map((name) => ({ name, tier: "tertiary", weight: 0.16 })),
  ];
  return channels
    .map((channel) => {
      const programs = titles
        .map((title) => ({ title, airing: channelAiring(title, channel.name, today, 19, 23.5) }))
        .filter((entry) => entry.airing && isFeatureProgram(entry.title, entry.airing))
        .sort((a, b) => programScore(b.airing) - programScore(a.airing) || a.airing.airsAt.localeCompare(b.airing.airsAt))
        .slice(0, 2)
        .map((entry) => entry.title);
      return { ...channel, programs };
    })
    .filter((channel) => channel.programs.length);
}

function completeTonight(pool) {
  return pool.flatMap((channel) => channel.programs);
}

function channelAiring(title, channel, today, fromHour, toHour) {
  return (title.airings || []).find((airing) => {
    if (airing.channel !== channel) return false;
    const date = new Date(airing.airsAt);
    if (brusselsDate(date) !== today) return false;
    const hour = brusselsHour(date) + date.getMinutes() / 60;
    return hour >= fromHour && hour <= toHour;
  });
}

function isFeatureProgram(title, airing) {
  if (title.genres?.includes("nieuws") || /nieuws|journaal|weer|geen uitzending/i.test(title.title)) return false;
  const duration = airing.endsAt ? (new Date(airing.endsAt) - new Date(airing.airsAt)) / 60000 : 30;
  return duration >= 20;
}

function programScore(airing) {
  const start = new Date(airing.airsAt);
  const hour = brusselsHour(start) + start.getMinutes() / 60;
  const duration = airing.endsAt ? (new Date(airing.endsAt) - start) / 60000 : 30;
  const primeSlot = hour >= 20 && hour <= 22.5 ? 40 : 0;
  return primeSlot + Math.min(duration, 120);
}

function tonight(titles, today, fromHour, toHour) {
  const matches = titles.filter((title) => tonightAiring(title, today, fromHour, toHour));
  return matches.sort((a, b) => tonightAiring(a, today, fromHour, toHour).airsAt.localeCompare(tonightAiring(b, today, fromHour, toHour).airsAt));
}

function tonightAiring(title, today, fromHour, toHour) {
  return (title.airings || []).find((airing) => {
    const date = new Date(airing.airsAt);
    if (brusselsDate(date) !== today) return false;
    const hour = brusselsHour(date) + date.getMinutes() / 60;
    return hour >= fromHour && hour <= toHour;
  });
}

function isPrimetime(airing) {
  const date = new Date(airing.airsAt);
  const hour = brusselsHour(date);
  return hour >= 19 && hour <= 23;
}

function isLive(airing, now) {
  const start = new Date(airing.airsAt).getTime();
  const end = airing.endsAt ? new Date(airing.endsAt).getTime() : start + 45 * 60000;
  return start <= now.getTime() && now.getTime() <= end;
}

function isWeekend(iso) {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/Brussels" }).format(new Date(iso));
  return day === "Sat" || day === "Sun";
}

function byGenre(titles, genre) {
  return popularish(titles.filter((title) => title.genres?.includes(genre)));
}

function sortNew(titles) {
  return [...titles].sort((a, b) => String(freshStamp(b)).localeCompare(String(freshStamp(a))));
}

function sortLatest(titles) {
  return [...titles].sort(
    (a, b) =>
      String(b.firstSeenAt || "").localeCompare(String(a.firstSeenAt || "")) ||
      String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")) ||
      a.title.localeCompare(b.title, "nl"),
  );
}

function sortAir(titles) {
  return [...titles].sort((a, b) => nextAir(a).localeCompare(nextAir(b)));
}

function nextAir(title) {
  return title.airings?.[0]?.airsAt || "9999";
}

function popularish(titles) {
  return [...titles].sort((a, b) => (b.providers?.length || 0) - (a.providers?.length || 0) || a.title.localeCompare(b.title, "nl"));
}

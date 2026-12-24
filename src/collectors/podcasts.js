import { rssItems, xmlTag } from "../lib/xml.js";
import { fetchText } from "../lib/http.js";
import { slugify } from "../lib/text.js";
import { analyzeCadence, episodeFocus, isInactiveShow } from "../lib/cadence.js";

const FLEMISH_HINT =
  /vrt|radio 1|radio 2|sporza|play|hln|humo|nieuwsblad|standaard|de tijd|de morgen|vtm|klara|mnm|qmusic|stubru|studio story|nerdland|universiteit van vlaanderen|hbvl|roularta|goplay|audiohuis|ketnet|canvas|voetbal|vierkante paal|tendances|trends/i;
const FLEMISH_PLACE =
  /vlaanderen|vlaamse|belgië|belgie|antwerpen|gentse|\bgent\b|brugge|leuven|mechelen|hasselt|kortrijk|oostende|west-vlaams|antwerps|limburg/i;
const FLEMISH_FEED = new RegExp(`nl-be|${FLEMISH_PLACE.source}`, "i");
const SKIP_CHART =
  /rtl|france|bbc|goalhanger|new york times|konbini|rmc|europe 1|radio classique|grosses têtes|c dans l'air|heure du crime|affaires sensibles|hondelatte|rest is /i;

export async function collectPodcasts(shows) {
  const catalog = await expandShows(shows);
  const items = [];
  const discovered = [];
  const errors = [];

  for (const show of catalog) {
    try {
      const xml = await fetchText(show.feed);
      const episodes = rssItems(xml)
        .filter((entry) => entry.title)
        .sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
      const cadence = analyzeCadence(episodes.map((entry) => entry.publishedAt).filter(Boolean));
      const image = episodes.find((entry) => entry.image)?.image || show.image || null;
      const showUrl = podcastShowUrl(xml, show);
      discovered.push({
        id: show.id,
        slug: slugify(show.id || show.name),
        name: show.name,
        publisher: show.publisher || "",
        feed: show.feed,
        url: showUrl,
        image,
        cadence,
        latestAt: episodes[0]?.publishedAt ? new Date(episodes[0].publishedAt).toISOString() : null,
        latestTitle: episodes[0]?.title || "",
        episodeCount: episodes.length,
        inactive: isInactiveShow(episodes[0]?.publishedAt ? new Date(episodes[0].publishedAt).toISOString() : null),
      });
      for (const entry of episodes.slice(0, 6)) {
        const focus = episodeFocus(entry.title, show.name);
        items.push({
          title: entry.title,
          showTitle: show.name,
          showSlug: slugify(show.id || show.name),
          type: "podcast",
          providers: ["podcast"],
          url: entry.link || podcastEpisodeUrl(showUrl, entry),
          image: entry.image || image,
          synopsis: entry.description,
          publishedAt: entry.publishedAt ? new Date(entry.publishedAt).toISOString() : null,
          genres: ["podcast"],
          isFree: true,
          source: "podcast",
          channel: show.name,
          guest: focus.guest,
          topic: focus.topic,
          cadenceLabel: cadence.label,
          nextAt: cadence.nextAt,
          slugHint: slugify(`${show.id}-${entry.title}`),
        });
      }
    } catch (error) {
      errors.push(`${show.name}: ${error.message}`);
    }
  }

  return {
    provider: "podcast",
    status: items.length ? "ok" : "error",
    items,
    shows: discovered,
    errors,
  };
}

async function expandShows(shows) {
  const byFeed = new Map(shows.map((show) => [show.feed, show]));
  try {
    for (const row of await chartRows()) {
      const hay = `${row.name} ${row.artistName}`;
      if (SKIP_CHART.test(hay)) continue;
      const lookup = JSON.parse(await fetchText(`https://itunes.apple.com/lookup?id=${row.id}&country=be&entity=podcast`));
      const hit = lookup.results?.[0];
      if (!hit?.feedUrl || byFeed.has(hit.feedUrl)) continue;
      if (!(await chartEligible(hay, hit.feedUrl))) continue;
      byFeed.set(hit.feedUrl, {
        id: slugify(hit.collectionName),
        name: hit.collectionName,
        publisher: hit.artistName,
        feed: hit.feedUrl,
        image: hit.artworkUrl600 || row.artworkUrl100 || null,
      });
    }
  } catch {
    // Chart is extra discovery; curated feeds blijven de basis.
  }
  return [...byFeed.values()];
}

async function chartRows() {
  const rows = [];
  const seen = new Set();
  const add = (row) => {
    if (!row?.id || seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
  };

  const top = JSON.parse(await fetchText("https://rss.marketingtools.apple.com/api/v2/be/podcasts/top/50/podcasts.json"));
  for (const row of top.feed?.results || []) add(row);

  for (const genre of ["1303", "1496"]) {
    const chart = JSON.parse(await fetchText(`https://itunes.apple.com/be/rss/toppodcasts/limit=50/genre=${genre}/json`));
    for (const entry of chart.feed?.entry || []) {
      add({
        id: entry.id?.attributes?.["im:id"],
        name: entry["im:name"]?.label,
        artistName: entry["im:artist"]?.label,
        artworkUrl100: entry["im:image"]?.[0]?.label || null,
      });
    }
  }
  return rows;
}

async function chartEligible(hay, feedUrl) {
  const info = await feedInfo(feedUrl);
  if (!info) return FLEMISH_HINT.test(hay);
  if (SKIP_CHART.test(info.hay)) return false;
  if (/^nl-nl\b/i.test(info.language) && !FLEMISH_PLACE.test(info.hay)) return false;
  return FLEMISH_HINT.test(hay) || FLEMISH_FEED.test(info.hay);
}

async function feedInfo(feedUrl) {
  try {
    const xml = await fetchText(feedUrl);
    const channel = xml.split(/<item[\s>]/i)[0] || xml;
    const language = xmlTag(channel, "language");
    const hay = [
      language,
      xmlTag(channel, "title"),
      xmlTag(channel, "description"),
      xmlTag(channel, "itunes:author"),
      xmlTag(channel, "itunes:summary"),
    ].join(" ");
    return { language, hay };
  } catch {
    return null;
  }
}

function podcastShowUrl(xml, show) {
  const channel = xml.split(/<item[\s>]/i)[0] || xml;
  const channelLink = xmlTag(channel, "link");
  const station = channelLink.match(/\/vrtmax\/kanalen\/([^/]+)/i)?.[1];
  if (station) return `https://www.vrt.be/vrtmax/podcasts/${station}/-/-${slugify(show.name)}/`;
  return channelLink || "";
}

function podcastEpisodeUrl(showUrl, entry) {
  if (!showUrl || !entry.season || !entry.title) return showUrl || "";
  if (!/vrt\.be\/vrtmax\/podcasts\//i.test(showUrl)) return showUrl;
  return `${showUrl.replace(/\/$/, "")}/${entry.season}/${slugify(entry.title)}/`;
}

import { atomEntries } from "../lib/xml.js";
import { fetchText, sleep } from "../lib/http.js";
import { slugify } from "../lib/text.js";

export async function collectYoutube(channels, previousTitles = []) {
  const items = [];
  const errors = [];
  const previousByChannel = groupPrevious(previousTitles);
  for (const channel of channels) {
    const name = channel.name || channel.handle || channel.channelId;
    try {
      const resolved = await resolveChannel(channel);
      const xml = await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${resolved.channelId}`);
      const shortIds = await loadShortIds(resolved);
      const entries = atomEntries(xml).slice(0, 12);
      if (!shortIds.size) {
        for (const entry of entries) {
          if (await looksLikeShort(entry)) shortIds.add(entry.videoId);
        }
      }
      for (const entry of entries) {
        if (!(await isAvailable(entry.videoId))) continue;
        const short = isShort(entry, shortIds);
        items.push({
          title: entry.title,
          showTitle: resolved.name,
          type: short ? "short" : "youtube",
          providers: ["youtube"],
          url: short
            ? `https://www.youtube.com/shorts/${entry.videoId}`
            : entry.link || `https://www.youtube.com/watch?v=${entry.videoId}`,
          image: entry.image,
          synopsis: entry.description,
          publishedAt: entry.publishedAt ? new Date(entry.publishedAt).toISOString() : null,
          genres: short ? ["short"] : ["online"],
          isFree: true,
          source: "youtube",
          channel: resolved.name,
          videoId: entry.videoId,
          slugHint: slugify(`${resolved.id}-${entry.title}`),
        });
      }
    } catch (error) {
      errors.push(`${name}: ${error.message}`);
      items.push(...(await availableItems(previousByChannel.get(name) || [])));
    }
    await sleep(200);
  }
  return {
    provider: "youtube",
    status: !items.length ? "error" : errors.length ? "limited" : "ok",
    items,
    errors,
  };
}

function groupPrevious(titles) {
  const grouped = new Map();
  for (const title of titles) {
    if (title.type !== "youtube" && title.type !== "short") continue;
    const name = title.channel || title.showTitle;
    if (!name) continue;
    if (!grouped.has(name)) grouped.set(name, []);
    grouped.get(name).push({
      title: title.title,
      showTitle: title.showTitle || name,
      type: title.type,
      providers: ["youtube"],
      url: title.links?.youtube || (title.videoId ? `https://www.youtube.com/watch?v=${title.videoId}` : ""),
      image: title.image || null,
      synopsis: title.synopsis || "",
      publishedAt: title.publishedAt || null,
      genres: title.genres || (title.type === "short" ? ["short"] : ["online"]),
      isFree: true,
      source: "youtube",
      channel: name,
      videoId: title.videoId,
      slugHint: title.slug,
    });
  }
  return grouped;
}

async function resolveChannel(channel) {
  const name = channel.name || channel.handle || channel.channelId;
  const id = channel.id || slugify(name);
  const handle = String(channel.handle || "").replace(/^@/, "");
  if (channel.channelId) return { ...channel, name, id, handle, channelId: channel.channelId };
  if (!handle) throw new Error("geen handle of channelId");
  const html = await fetchChannelPage(handle);
  const channelId = html.match(/"channelId":"(UC[\w-]{22})"/)?.[1]
    || html.match(/"externalId":"(UC[\w-]{22})"/)?.[1]
    || html.match(/channel_id=(UC[\w-]{22})/)?.[1];
  if (!channelId) throw new Error(`channel-id niet gevonden voor @${handle}`);
  return { ...channel, name, id, handle, channelId };
}

async function fetchChannelPage(handle) {
  const clean = handle.replace(/^https?:\/\/(www\.)?youtube\.com\//, "").replace(/^@/, "").replace(/\/.*$/, "");
  const urls = [
    `https://www.youtube.com/@${clean}`,
    `https://www.youtube.com/c/${clean}`,
    `https://www.youtube.com/user/${clean}`,
  ];
  let lastError;
  for (const url of urls) {
    try {
      return await fetchText(url);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function loadShortIds(channel) {
  const ids = new Set();
  const urls = [
    channel.handle ? `https://www.youtube.com/@${channel.handle}/shorts` : null,
    `https://www.youtube.com/channel/${channel.channelId}/shorts`,
  ].filter(Boolean);
  for (const url of urls) {
    try {
      const html = await fetchText(url);
      for (const match of html.matchAll(/"videoId":"([\w-]{11})"/g)) ids.add(match[1]);
      if (ids.size) break;
    } catch {
      // Volgende URL proberen.
    }
  }
  return ids;
}

function isShort(entry, shortIds) {
  if (entry.videoId && shortIds.has(entry.videoId)) return true;
  if (/\/shorts\//.test(entry.link || "")) return true;
  return /#shorts?\b/i.test(`${entry.title} ${entry.description}`);
}

async function availableItems(items) {
  const kept = [];
  for (const item of items) {
    if (await isAvailable(item.videoId)) kept.push(item);
  }
  return kept;
}

async function isAvailable(videoId) {
  if (!videoId) return false;
  try {
    const response = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      {
        headers: {
          "user-agent": "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)",
          accept: "application/json",
        },
      },
    );
    return response.status !== 404;
  } catch {
    return true;
  }
}

async function looksLikeShort(entry) {
  if (!entry.videoId) return false;
  try {
    const html = await fetchText(`https://www.youtube.com/watch?v=${entry.videoId}`);
    const seconds = Number(html.match(/"lengthSeconds":"(\d+)"/)?.[1] || 0);
    const vertical = /"isShortsEligible":true/.test(html) || /\/shorts\//.test(html.slice(0, 4000));
    return seconds > 0 && seconds <= 180 && (vertical || seconds <= 90);
  } catch {
    return false;
  }
}

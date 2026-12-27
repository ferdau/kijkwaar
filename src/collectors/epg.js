import { gunzipSync } from "node:zlib";
import { fetchBuffer } from "../lib/http.js";
import { decodeEntities, normalizeTitle, slugify } from "../lib/text.js";
import { guessGenres, guessType } from "../lib/classify.js";
import { catalogGenres } from "../lib/genres.js";

const AUDIO_DESCRIPTION_SUFFIX = /\s*(?:\((?:(?:open|met)\s+)?audiodescriptie\)|(?:[-–:]\s*)?(?:open|met)\s+audiodescriptie)$/i;

export async function collectEpg(epgUrl, channels) {
  const buffer = await fetchBuffer(epgUrl);
  const xml = buffer[0] === 0x1f ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
  const wanted = new Map(channels.map((channel) => [channel.id, channel]));
  const items = [];
  const blocks = xml.match(/<programme[\s\S]*?<\/programme>/g) || [];

  for (const block of blocks) {
    const channelId = attr(block, "channel");
    const channel = wanted.get(channelId);
    if (!channel) continue;
    const start = parseXmltv(attr(block, "start"));
    const stop = parseXmltv(attr(block, "stop"));
    const title = decodeEntities(inner(block, "title"));
    if (!title || !start) continue;
    const subtitle = decodeEntities(inner(block, "sub-title"));
    const desc = decodeEntities(inner(block, "desc")).slice(0, 280);
    const category = decodeEntities(inner(block, "category"));
    const icon = (block.match(/<icon[^>]*src="([^"]+)"/) || [])[1] || null;
    items.push({
      title,
      episodeTitle: subtitle,
      type: guessType(title, [category]),
      providers: ["tv"],
      url: null,
      image: icon,
      synopsis: desc,
      publishedAt: null,
      airsAt: start.toISOString(),
      endsAt: stop ? stop.toISOString() : null,
      channel: channel.name,
      channelId,
      genres: guessGenres(title, [category, channel.name]),
      isFree: true,
      source: "epg",
      slugHint: slugify(title),
    });
  }

  // The guide can label audio-described broadcasts on Ketnet as Kids even when the original is not.
  const kidsTitles = new Set(items
    .filter(({ title, genres }) => !AUDIO_DESCRIPTION_SUFFIX.test(title) && catalogGenres(genres).includes("kinderen"))
    .map(({ title }) => normalizeTitle(title)));
  for (const item of items) {
    if (item.channel !== "Ketnet") continue;
    const originalTitle = item.title.replace(AUDIO_DESCRIPTION_SUFFIX, "");
    if (originalTitle === item.title || kidsTitles.has(normalizeTitle(originalTitle))) continue;
    item.genres = item.genres.filter((genre) => !catalogGenres([genre]).includes("kinderen"));
  }

  return {
    provider: "tv",
    status: items.length ? "ok" : "error",
    items,
    errors: items.length ? [] : ["Geen EPG-programma's gevonden voor de Vlaamse zenders."],
  };
}

function attr(block, name) {
  const match = block.match(new RegExp(`${name}="([^"]+)"`));
  return match ? match[1] : "";
}

function inner(block, tag) {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() : "";
}

function parseXmltv(value) {
  if (!value) return null;
  const match = value.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${
    match[7] ? `${match[7].slice(0, 3)}:${match[7].slice(3)}` : "Z"
  }`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

import { resolve } from "node:path";
import { readJson, writeJson } from "./http.js";

const root = resolve(import.meta.dirname, "../..");
const cachePath = resolve(root, "data/cache/image-sizes.json");
const UA = "KijkWaar/0.1 (+https://kijkwaar.be; catalogusgids; geen video-download)";

let cache = null;
let dirty = false;

export async function loadImageSizeCache() {
  if (!cache) cache = (await readJson(cachePath, {})) || {};
  return cache;
}

export async function saveImageSizeCache() {
  if (!dirty || !cache) return;
  await writeJson(cachePath, cache);
  dirty = false;
}

export function looksLandscapeUrl(url = "") {
  const value = String(url || "");
  if (!value) return false;
  if (/persgroep\.net/i.test(value) && !/_fitwidth\/320(?:\?|$)/i.test(value)) return true;
  if (/images\.vrt\.be/i.test(value) && /[?&]gravity=/i.test(value)) return true;
  if (/coverArt16X9|\/\d+x\d+bb\.(?:jpg|png|webp).*16/i.test(value)) return true;
  if (/aspectRatio=1\.7|aspectRatio=1\.78/i.test(value)) return true;
  if (/disney\.images\.edge\.bamgrid\.com/i.test(value) && /aspectRatio=0\.71/i.test(value)) return true;
  if (/posterLandscape|heroImage|billboard/i.test(value)) return true;
  return false;
}

export function looksPortraitUrl(url = "") {
  const value = String(url || "");
  if (!value) return false;
  if (/aspectRatio=0\.71/i.test(value) && !/disney\.images\.edge\.bamgrid\.com/i.test(value)) return true;
  if (/\/\d+x\d+\/600x900|\/600x900\.(?:jpg|jpeg|png|webp)|1050x1500|cleancover|keyart1050|HNFRnomk/i.test(value)) return true;
  if (/coverArt2X3|poster-with-logo/i.test(value)) return true;
  if (/persgroep\.net/i.test(value) && /_fitwidth\/320(?:\?|$)/i.test(value)) return true;
  if (/images\.vrt\.be/i.test(value) && !/[?&]gravity=/i.test(value) && !/[?&]h=\d+/i.test(value)) return true;
  if (playStyleIsPortrait(value)) return true;
  return false;
}

export function isDisneyImage(url = "") {
  return /disney\.images\.edge\.bamgrid\.com/i.test(String(url || ""));
}

export function isAppleImage(url = "") {
  return /mzstatic\.com/i.test(String(url || ""));
}

export function isFallbackPoster(url = "") {
  return isDisneyImage(url) || isAppleImage(url);
}

export function fallbackPosterRank(url = "") {
  if (isAppleImage(url)) return 2;
  if (isDisneyImage(url)) return 1;
  return 0;
}

function playStyleIsPortrait(url) {
  if (!/images\.play\.tv|assets\.play\.tv/i.test(url)) return false;
  const style = url.match(/[?&]style=([^&]+)/i)?.[1];
  if (!style) return false;
  try {
    const decoded = Buffer.from(decodeURIComponent(style), "base64").toString("utf8");
    const width = Number(decoded.match(/"width"\s*:\s*(\d+)/)?.[1]);
    const height = Number(decoded.match(/"height"\s*:\s*(\d+)/)?.[1]);
    return Boolean(width && height && height > width);
  } catch {
    return false;
  }
}

export async function imageOrientation(url) {
  const size = await readImageSize(url);
  if (!size?.width || !size?.height) {
    if (looksPortraitUrl(url)) return "portrait";
    if (looksLandscapeUrl(url)) return "landscape";
    return "";
  }
  if (size.height > size.width) return "portrait";
  if (size.width > size.height) return "landscape";
  return "square";
}

export async function isPortraitImage(url) {
  return (await imageOrientation(url)) === "portrait";
}

export async function preferPortraitUrl(urls, fallback = null) {
  const candidates = [...new Set((urls || []).map((url) => String(url || "").trim()).filter(Boolean))];
  if (fallback && !candidates.includes(fallback)) candidates.unshift(fallback);
  let firstKnown = fallback || candidates[0] || null;
  for (const url of candidates) {
    if (looksPortraitUrl(url)) return url;
  }
  for (const url of candidates) {
    const orientation = await imageOrientation(url);
    if (orientation === "portrait") return url;
    if (!firstKnown) firstKnown = url;
  }
  return firstKnown;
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

async function readImageSize(url) {
  if (!url) return null;
  await loadImageSizeCache();
  if (cache[url]?.width && cache[url]?.height) return cache[url];
  try {
    const size = await fetchImageSize(url);
    cache[url] = size;
    dirty = true;
    if (Object.keys(cache).length % 250 === 0) await saveImageSizeCache();
    return size;
  } catch {
    return null;
  }
}

async function fetchImageSize(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        range: "bytes=0-262143",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok && response.status !== 206) throw new Error(String(response.status));
    const buffer = Buffer.from(await response.arrayBuffer());
    const size = parseImageSize(buffer);
    if (!size) throw new Error("onbekend formaat");
    return size;
  } finally {
    clearTimeout(timer);
  }
}

function parseImageSize(buffer) {
  if (!buffer || buffer.length < 24) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return jpegSize(buffer);
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return webpSize(buffer);
  if (buffer.toString("ascii", 0, 3) === "GIF") {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  return null;
}

function jpegSize(buffer) {
  let offset = 2;
  while (offset < buffer.length - 8) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
    }
    if (!length) break;
    offset += 2 + length;
  }
  return null;
}

function webpSize(buffer) {
  const chunk = buffer.toString("ascii", 12, 16);
  if (chunk === "VP8X" && buffer.length >= 30) {
    return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
  }
  if (chunk === "VP8 " && buffer.length >= 30) {
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L" && buffer.length >= 25) {
    const bits = buffer.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

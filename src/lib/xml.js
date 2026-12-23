import { decodeEntities, stripTags } from "./text.js";

export function xmlItems(xml, tag) {
  const re = new RegExp(`<${tag}[\\s>][\\s\\S]*?<\\/${tag}>`, "gi");
  return xml.match(re) || [];
}

export function xmlTag(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = block.match(re);
  return match ? decodeEntities(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim() : "";
}

export function xmlAttr(block, tag, attr) {
  const re = new RegExp(`<${tag}[^>]*\\s${attr}="([^"]+)"`, "i");
  const match = block.match(re);
  return match ? decodeEntities(match[1]) : "";
}

export function rssChannelImage(xml) {
  const channel = xml.split(/<item[\s>]/i)[0] || xml;
  return xmlAttr(channel, "itunes:image", "href") || xmlTag(channel.match(/<image[\s>][\s\S]*?<\/image>/i)?.[0] || "", "url") || "";
}

export function rssItems(xml) {
  const fallback = rssChannelImage(xml);
  return xmlItems(xml, "item").map((block) => ({
    title: stripTags(xmlTag(block, "title")),
    link: xmlTag(block, "link") || xmlAttr(block, "link", "href") || (/^https?:/i.test(xmlTag(block, "guid")) ? xmlTag(block, "guid") : ""),
    season: xmlTag(block, "itunes:season"),
    publishedAt: xmlTag(block, "pubDate") || xmlTag(block, "published") || xmlTag(block, "updated"),
    image:
      xmlAttr(block, "itunes:image", "href") ||
      xmlAttr(block, "media:thumbnail", "url") ||
      xmlAttr(block, "media:content", "url") ||
      fallback,
    description: stripTags(xmlTag(block, "description") || xmlTag(block, "itunes:summary")).slice(0, 280),
  }));
}

export function atomEntries(xml) {
  return xmlItems(xml, "entry").map((block) => ({
    title: stripTags(xmlTag(block, "title")),
    link: xmlAttr(block, "link", "href"),
    publishedAt: xmlTag(block, "published") || xmlTag(block, "updated"),
    image: xmlAttr(block, "media:thumbnail", "url"),
    videoId: xmlTag(block, "yt:videoId"),
    description: stripTags(xmlTag(block, "media:description")).slice(0, 280),
  }));
}

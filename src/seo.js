import { escapeHtml } from "./lib/text.js";
import { GENRE_LABELS, catalogGenres } from "./lib/genres.js";

export const SITE_URL = (process.env.KIJKWAAR_SITE_URL || "https://ferdau.github.io/kijkwaar").replace(/\/$/, "");

export const WEEK_PROVIDERS = [
  { id: "netflix", name: "Netflix", match: ["netflix"] },
  { id: "streamz", name: "Streamz", match: ["streamz", "streamzplus"] },
  { id: "disneyplus", name: "Disney+", match: ["disneyplus"] },
  { id: "prime", name: "Prime Video", match: ["prime"] },
  { id: "hbomax", name: "HBO Max", match: ["hbomax"] },
  { id: "appletv", name: "Apple TV", match: ["appletv"] },
  { id: "vrtmax", name: "VRT MAX", match: ["vrtmax"] },
  { id: "vtmgo", name: "VTM GO", match: ["vtmgo", "vtmgoplus"] },
  { id: "play", name: "Play", match: ["play"] },
];

export function absoluteUrl(path = "") {
  if (!path || path === "/") return `${SITE_URL}/`;
  return `${SITE_URL}/${String(path).replace(/^\//, "")}`;
}

export function providerNames(ids, labels) {
  const names = [];
  const seen = new Set();
  for (const id of ids || []) {
    const name = labels[id] || id;
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

export function whereToWatchPhrase(title, labels) {
  const names = providerNames(title.providers, labels);
  const lead = `Waar kijk je ${title.title} in België`;
  return names.length ? `${lead}: ${names.join(", ")}.` : `${lead}.`;
}

export function titlePageSeo(title, labels) {
  const phrase = whereToWatchPhrase(title, labels);
  const kind = title.type === "series" ? "serie" : "film";
  const synopsis = String(title.synopsis || "").replace(/\s+/g, " ").trim();
  const description = [phrase, synopsis].filter(Boolean).join(" ").slice(0, 300);
  const url = absoluteUrl(`titel/${title.slug}.html`);
  const genres = catalogGenres(title.genres).map((genre) => GENRE_LABELS[genre] || genre);
  const watchTargets = Object.values(title.links || {}).filter(Boolean);
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": title.type === "series" ? "TVSeries" : "Movie",
      name: title.title,
      description: synopsis || phrase,
      url,
      inLanguage: "nl-BE",
      ...(title.image ? { image: title.image } : {}),
      ...(genres.length ? { genre: genres } : {}),
      ...(title.publishedAt && /^\d{4}/.test(title.publishedAt) ? { datePublished: title.publishedAt.slice(0, 10) } : {}),
      ...(watchTargets.length
        ? {
            potentialAction: {
              "@type": "WatchAction",
              target: watchTargets,
            },
          }
        : {}),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "KijkWaar", item: absoluteUrl("/") },
        {
          "@type": "ListItem",
          position: 2,
          name: title.type === "series" ? "Series" : "Films",
          item: absoluteUrl(title.type === "series" ? "series.html" : "films.html"),
        },
        { "@type": "ListItem", position: 3, name: title.title, item: url },
      ],
    },
  ];
  return {
    pageTitle: `Waar kijk je ${title.title} in België — KijkWaar`,
    description: description || `Waar kijk je deze ${kind} in België.`,
    phrase,
    jsonLd,
    canonical: `titel/${title.slug}.html`,
    image: title.image || "",
  };
}

export function weekPageSeo(provider) {
  const pageTitle = `Nieuw deze week op ${provider.name} — KijkWaar`;
  const description = `Nieuw deze week op ${provider.name} in België. Films en series die recent bij deze dienst zijn bijgekomen.`;
  const url = absoluteUrl(`nieuw/${provider.id}.html`);
  return {
    pageTitle,
    description,
    canonical: `nieuw/${provider.id}.html`,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: `Nieuw deze week op ${provider.name}`,
      description,
      url,
      inLanguage: "nl-BE",
      isPartOf: { "@type": "WebSite", name: "KijkWaar", url: absoluteUrl("/") },
    },
  };
}

export function jsonLdScript(data) {
  if (!data) return "";
  const payload = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<script type="application/ld+json">${payload}</script>`;
}

export function sitemapXml(entries) {
  const urls = entries
    .map((entry) => {
      const lastmod = entry.lastmod ? `\n    <lastmod>${escapeHtml(entry.lastmod)}</lastmod>` : "";
      return `  <url>\n    <loc>${escapeHtml(absoluteUrl(entry.path))}</loc>${lastmod}\n  </url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robotsTxt() {
  return `User-agent: *\nAllow: /\nDisallow: /admin.html\nSitemap: ${absoluteUrl("sitemap.xml")}\n`;
}

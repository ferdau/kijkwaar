import { escapeHtml } from "./lib/text.js";
import { GENRE_LABELS, catalogGenres } from "./lib/genres.js";

export const SITE_URL = (process.env.KIJKWAAR_SITE_URL || "https://kijkwaar.be").replace(/\/$/, "");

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

const RENT_PROVIDERS = new Set(["vtmcinema", "playkinepolis"]);

export function whereToWatchPhrase(title, labels) {
  const names = providerNames(
    (title.providers || []).filter((id) => id !== "tv"),
    labels,
  );
  const lead = `Waar kijk je ${title.title} in België?`;
  return names.length ? `${lead} ${names.join(", ")}.` : lead;
}

export function watchAnswer(title, labels, kinds = {}) {
  const offers = [];
  for (const id of title.providers || []) {
    if (id === "tv") continue;
    const name = labels[id] || id;
    let access = "betalend";
    if (RENT_PROVIDERS.has(id)) access = "huren of kopen";
    else if (kinds[id] === "free") access = "gratis";
    offers.push(`${name} (${access})`);
  }
  const channels = [...new Set((title.airings || []).map((airing) => airing.channel).filter(Boolean))];
  const sentences = [];
  if (offers.length) {
    sentences.push(`Je kan ${title.title} in België kijken op ${joinNl(offers)}.`);
  } else {
    sentences.push(`Waar kijk je ${title.title} in België?`);
  }
  if (channels.length) sentences.push(`Op lineaire tv: ${channels.join(", ")}.`);
  else if ((title.providers || []).includes("tv")) sentences.push("Ook op lineaire tv.");
  return sentences.join(" ");
}

function joinNl(items) {
  if (items.length <= 1) return items[0] || "";
  if (items.length === 2) return `${items[0]} en ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} en ${items.at(-1)}`;
}

export function titlePageSeo(title, labels, kinds = {}) {
  const phrase = whereToWatchPhrase(title, labels);
  const answer = watchAnswer(title, labels, kinds);
  const kind = title.type === "series" ? "serie" : "film";
  const names = providerNames(
    (title.providers || []).filter((id) => id !== "tv"),
    labels,
  );
  const synopsis = String(title.synopsis || "").replace(/\s+/g, " ").trim();
  const description = (answer || phrase).slice(0, 300);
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
    pageTitle: names.length
      ? `Waar kijk je ${title.title} in België? ${names.join(", ")} — KijkWaar`
      : `Waar kijk je ${title.title} in België? — KijkWaar`,
    description: description || `Waar kijk je deze ${kind} in België?`,
    phrase,
    answer,
    jsonLd,
    canonical: `titel/${title.slug}.html`,
    image: title.image || "",
  };
}

export function mediaPageSeo(title) {
  const channel = title.channel || title.showTitle || "";
  let pageTitle;
  if (title.type === "podcast") {
    pageTitle = channel
      ? `Beluister ${title.title} van ${channel} — KijkWaar`
      : `Beluister ${title.title} — KijkWaar`;
  } else if (title.type === "short") {
    pageTitle = channel
      ? `Bekijk de Short ${title.title} van ${channel} — KijkWaar`
      : `Bekijk de Short ${title.title} — KijkWaar`;
  } else {
    pageTitle = channel
      ? `Kijk ${title.title} van ${channel} — KijkWaar`
      : `Kijk ${title.title} — KijkWaar`;
  }
  const synopsis = String(title.synopsis || "").replace(/\s+/g, " ").trim();
  return {
    pageTitle,
    description: (synopsis || pageTitle).slice(0, 300),
    canonical: `titel/${title.slug}.html`,
    image: title.image || "",
  };
}

export function homePageSeo() {
  const description = "KijkWaar toont waar je series, films, tv en online programma's kan kijken in België.";
  const url = absoluteUrl("/");
  return {
    pageTitle: "KijkWaar — Alles wat je kan kijken. Op één plek.",
    description,
    canonical: "",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "KijkWaar",
      description,
      url,
      inLanguage: "nl-BE",
      publisher: {
        "@type": "Organization",
        name: "KijkWaar",
        url,
        logo: absoluteUrl("assets/icon-512.png"),
      },
    },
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
  const sitemap = absoluteUrl("sitemap.xml");
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin.html",
    "",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "Disallow: /admin.html",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "Disallow: /admin.html",
    "",
    "User-agent: Claude-SearchBot",
    "Allow: /",
    "Disallow: /admin.html",
    "",
    "User-agent: GPTBot",
    "Disallow: /",
    "",
    `Sitemap: ${sitemap}`,
    "",
  ].join("\n");
}

export function llmsTxt() {
  const weekLinks = WEEK_PROVIDERS.map(
    (provider) => `- [Nieuw deze week op ${provider.name}](${absoluteUrl(`nieuw/${provider.id}.html`)})`,
  );
  return [
    "# KijkWaar",
    "",
    "> KijkWaar is een Vlaamse kijk-gids. De site toont waar je series, films, tv-programma's, YouTube-video's, Shorts en podcasts kan kijken in België. Het is geen streamingdienst: we spelen geen video af en we downloaden niets.",
    "",
    "## Pagina's",
    "",
    `- [Homepage](${absoluteUrl("/")})`,
    `- [Diensten](${absoluteUrl("diensten.html")})`,
    `- [Nieuw deze week](${absoluteUrl("nieuw.html")})`,
    ...weekLinks,
    "",
  ].join("\n");
}

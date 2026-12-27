import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildSections } from "./sections.js";
import { readJson } from "./lib/http.js";
import { brusselsDate, brusselsHour, daysAgo, escapeHtml, formatDate, formatWhen, slugify } from "./lib/text.js";
import { isInactiveShow } from "./lib/cadence.js";
import { formatDuration } from "./lib/timing.js";
import { GENRE_LABELS, catalogGenres } from "./lib/genres.js";

const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");
const RECENT_ADDED_DAYS = 30;
const RECENT_RELEASED_LIMIT = 50;
let recencyContext = { now: new Date(), start: null };
const recentlyReleasedSlugs = new Set();

const PROVIDER_LABELS = {
  vrtmax: "VRT MAX",
  vtmgo: "VTM GO",
  vtmgoplus: "VTM GO+",
  vtmcinema: "VTM Cinema",
  play: "Play",
  streamz: "Streamz",
  streamzplus: "Streamz Premium+",
  netflix: "Netflix",
  disneyplus: "Disney+",
  youtube: "YouTube",
  podcast: "Podcast",
  tv: "Tv",
  prime: "Prime Video",
  hbomax: "HBO Max",
  appletv: "Apple TV",
};

async function main() {
  const buildStarted = Date.now();
  const catalog = await readJson(resolve(root, "data/catalog.json"));
  if (!catalog) {
    throw new Error("Geen catalogus. Draai eerst npm run ingest.");
  }
  recencyContext = {
    now: new Date(),
    start: (catalog.titles || []).map((title) => title.firstSeenAt).filter(Boolean).sort()[0] || null,
  };
  rememberRecentlyReleased((catalog.titles || []).filter((title) => title.type === "series"));
  rememberRecentlyReleased((catalog.titles || []).filter((title) => title.type === "film"));
  const sectionDefs = await readJson(resolve(root, "config/sections.json"));
  const providers = await readJson(resolve(root, "config/providers.json"));
  const sources = await readJson(resolve(root, "config/sources.json"));
  const report = (await readJson(resolve(root, "data/ingest-report.json"), {})) || {};
  const sections = buildSections(catalog, sectionDefs);
  const statusById = Object.fromEntries((catalog.providers || []).map((item) => [item.id, item]));
  const youtubeIds = Object.fromEntries((sources.youtube || []).map((channel) => [channel.name, channel.id || slugify(channel.name)]));

  await mkdir(dist, { recursive: true });
  await mkdir(resolve(dist, "titel"), { recursive: true });
  await mkdir(resolve(dist, "sectie"), { recursive: true });
  await mkdir(resolve(dist, "podcast"), { recursive: true });
  await rm(resolve(dist, "kanaal"), { recursive: true, force: true });
  await mkdir(resolve(dist, "kanaal"), { recursive: true });
  await cp(resolve(root, "public"), dist, { recursive: true });
  await writeFile(resolve(dist, "catalog.json"), JSON.stringify({
    generatedAt: catalog.generatedAt,
    titles: catalog.titles,
    podcastShows: catalog.podcastShows || [],
    providers: catalog.providers,
  }));

  const homeSections = sections.filter((section) => section.home && (section.items.length || section.pool?.length));
  const hero = pickHero(catalog.titles, sections);

  await writeFile(
    resolve(dist, "index.html"),
    layout({
      title: "KijkWaar — Alles wat je kan kijken. Op één plek.",
      nav: "home",
      body: `
        ${heroHtml(hero, "")}
        <div id="zoekresultaten" class="grid grid-mixed" hidden></div>
        <div id="home-inhoud">
        ${homeSections.map((section) => (section.id === "vanavond" ? tonightRowHtml(section, "") : rowHtml(section, ""))).join("\n")}
        </div>
      `,
      providers,
      statusById,
    }),
  );

  const series = catalog.titles.filter((title) => title.type === "series");
  const films = catalog.titles.filter((title) => title.type === "film");
  const online = sortByDate(catalog.titles.filter((title) => title.type === "youtube"));
  const shorts = sortByDate(catalog.titles.filter((title) => title.type === "short"));

  await writeFile(
    resolve(dist, "series.html"),
    layout({
      title: "Series — KijkWaar",
      nav: "series",
      body: `${pageHead("Series", { search: { scope: "series", placeholder: "Zoek een serie" } })}
        ${genreFilterHtml(series)}
        ${gridHtml(series, "", "poster")}`,
      providers,
      statusById,
    }),
  );

  await writeFile(
    resolve(dist, "films.html"),
    layout({
      title: "Films — KijkWaar",
      nav: "films",
      body: `${pageHead("Films", { search: { scope: "film", placeholder: "Zoek een film" } })}
        ${genreFilterHtml(films)}
        ${gridHtml(films, "", "poster")}`,
      providers,
      statusById,
    }),
  );

  const onlineChannels = channelGroups(online, youtubeIds, "online");
  const shortChannels = channelGroups(shorts, youtubeIds, "short");

  await writeFile(
    resolve(dist, "online.html"),
    layout({
      title: "Online — KijkWaar",
      nav: "online",
      body: channelPageHtml({
        title: "Online",
        channels: onlineChannels,
        items: online,
        channelHeading: "Kanalen",
        itemsHeading: "Video's",
        itemsView: "videos",
        gridKind: "landscape",
        base: "",
        search: { scope: "youtube", placeholder: "Zoek een video of kanaal" },
      }),
      providers,
      statusById,
    }),
  );

  await writeFile(
    resolve(dist, "shorts.html"),
    layout({
      title: "Shorts — KijkWaar",
      nav: "shorts",
      body: channelPageHtml({
        title: "Shorts",
        channels: shortChannels,
        items: shorts,
        channelHeading: "Kanalen",
        itemsHeading: "Shorts",
        itemsView: "shorts",
        gridKind: "short",
        base: "",
        search: { scope: "short", placeholder: "Zoek een Short of kanaal" },
      }),
      providers,
      statusById,
    }),
  );

  await rm(resolve(dist, "nieuw.html"), { force: true });
  await rm(resolve(dist, "secties.html"), { force: true });

  await writeFile(
    resolve(dist, "podcasts.html"),
    layout({
      title: "Podcasts — KijkWaar",
      nav: "podcasts",
      body: podcastsHtml(catalog, ""),
      providers,
      statusById,
    }),
  );

  for (const channel of [...onlineChannels, ...shortChannels]) {
    const items = (channel.kind === "short" ? shorts : online).filter((title) => title.channel === channel.name);
    await writeFile(
      resolve(dist, "kanaal", `${channel.slug}.html`),
      layout({
        title: `${channel.name} — KijkWaar`,
        nav: channel.kind === "short" ? "shorts" : "online",
        body: `${pageHead(channel.name, { search: { scope: channel.kind === "short" ? "short" : "youtube", placeholder: "Zoek in dit kanaal" }, channel: channel.name })}
          ${gridHtml(items, "../", channel.kind === "short" ? "short" : "landscape")}`,
        providers,
        statusById,
        base: "../",
      }),
    );
  }

  for (const show of catalog.podcastShows || []) {
    const episodes = catalog.titles
      .filter((title) => title.type === "podcast" && title.showSlug === show.slug)
      .sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
    await writeFile(
      resolve(dist, "podcast", `${show.slug}.html`),
      layout({
        title: `${show.name} — KijkWaar`,
        nav: "podcasts",
        body: podcastShowHtml(show, episodes, "../"),
        providers,
        statusById,
        base: "../",
      }),
    );
  }

  await writeFile(
    resolve(dist, "zoeken.html"),
    layout({
      title: "Zoeken — KijkWaar",
      nav: "",
      body: `<section class="page-head"><h1>Zoeken</h1></section>
        <div id="zoekresultaten" class="grid grid-mixed" hidden></div>`,
      providers,
      statusById,
      searchOpen: true,
    }),
  );

  for (const section of sections) {
    const unsupported = (catalog.providers || []).filter((item) => item.status === "unsupported");
    const sectionItems = section.pool ? section.pool.flatMap((channel) => channel.programs) : section.items;
    const body =
      section.id === "niet-ondersteund"
        ? `<section class="page-head"><h1>${escapeHtml(section.title)}</h1><p>Deze diensten staan in de kiezer, maar we kunnen hun catalogus vandaag niet betrouwbaar lezen.</p></section>
           <ul class="section-index">${unsupported
             .map((item) => `<li><span>${escapeHtml(PROVIDER_LABELS[item.id] || item.id)}</span><span>${escapeHtml(item.errors?.[0] || "Niet ondersteund")}</span></li>`)
             .join("")}</ul>`
        : `${pageHead(section.title)}
          ${
            sectionItems.length
              ? gridHtml(sectionItems, "../", gridKindFor(sectionItems))
              : `<p class="empty">Voor deze sectie is er vandaag nog geen titel. Probeer een andere rij of pas je diensten aan.</p>`
          }`;
    await writeFile(
      resolve(dist, "sectie", `${section.id}.html`),
      layout({
        title: `${section.title} — KijkWaar`,
        nav: "",
        body,
        providers,
        statusById,
        base: "../",
      }),
    );
  }

  for (const title of catalog.titles) {
    await writeFile(
      resolve(dist, "titel", `${title.slug}.html`),
      layout({
        title: `${title.title} — KijkWaar`,
        nav: titleNav(title.type),
        body: titleHtml(title, "../"),
        providers,
        statusById,
        base: "../",
      }),
    );
  }

  await writeFile(
    resolve(dist, "diensten.html"),
    layout({
      title: "Mijn diensten — KijkWaar",
      nav: "diensten",
      body: servicesHtml(providers, statusById),
      providers,
      statusById,
    }),
  );

  const buildMs = Date.now() - buildStarted;
  await writeFile(
    resolve(dist, "admin.html"),
    layout({
      title: "Admin — KijkWaar",
      nav: "",
      body: adminHtml(catalog, buildMs, report, providers),
      providers,
      statusById,
    }),
  );

  console.log(`Tijd site bouwen: ${formatDuration(buildMs)}`);
  console.log(`Site gebouwd in dist/ (${catalog.titles.length} titels, ${sections.length} secties)`);
}

function pickHero(titles, sections) {
  const tonight = sections.find((section) => section.id === "vanavond")?.items || [];
  const candidates = tonight.filter((title) => {
    if (title.genres?.includes("nieuws") || /nieuws|journaal|weer/i.test(title.title)) return false;
    const airing = (title.airings || []).find((item) => ["VRT 1", "VTM", "Play4"].includes(item.channel));
    if (!airing) return false;
    const start = new Date(airing.airsAt);
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "2-digit", hourCycle: "h23" }).format(start));
    const duration = airing.endsAt ? (new Date(airing.endsAt) - start) / 60000 : 0;
    return hour >= 20 && duration >= 20;
  });
  const withImage = candidates.filter((title) => title.image);
  const pool = withImage.length ? withImage : candidates;
  const flagship = pool[Math.floor(Math.random() * pool.length)];
  return flagship || tonight.find((title) => title.image) || tonight[0] || sections.find((section) => section.id === "nieuw-24u")?.items[0] || titles[0];
}

function heroHtml(title, base) {
  if (!title) {
    return `<section class="hero"><div class="hero-copy"><p class="kicker">KijkWaar</p><h1>Vanavond begint hier.</h1></div></section>`;
  }
  return `<section class="hero" data-providers="${title.providers.join(",")}">
    <div class="hero-media">${poster(title, "hero")}</div>
    <div class="hero-copy">
      <p class="kicker">${heroKicker(title)}</p>
      <h1>${escapeHtml(title.title)}</h1>
      <p>${escapeHtml(title.synopsis || "Bekijk waar deze titel te zien is.")}</p>
      <div class="hero-actions">
        <a class="btn" href="${base}titel/${title.slug}.html">Waar kijken</a>
      </div>
    </div>
  </section>`;
}

function rowHtml(section, base) {
  return `<section class="row" data-section="${section.id}">
    <div class="row-head">
      <h2>${escapeHtml(section.title)}</h2>
      <a href="${base}sectie/${section.id}.html">Alles tonen</a>
    </div>
    <div class="rail">${section.items.map((item) => cardHtml(item, base)).join("")}</div>
  </section>`;
}

function tonightRowHtml(section, base) {
  const pool = (section.pool || []).map((channel) => ({
    name: channel.name,
    tier: channel.tier,
    weight: channel.weight,
    programs: channel.programs.map((title) => ({
      slug: title.slug,
      title: title.title,
      image: title.image,
      providers: title.providers,
      type: title.type,
      synopsis: title.synopsis || "",
      meta: metaLine(title),
    })),
  }));
  return `<section class="row" data-section="vanavond">
    <div class="row-head">
      <h2>${escapeHtml(section.title)}</h2>
      <a href="${base}sectie/${section.id}.html">Alles tonen</a>
    </div>
    <div class="rail" id="vanavond-rail">${section.items.map((item) => cardHtml(item, base)).join("")}</div>
    <script type="application/json" id="vanavond-pool">${JSON.stringify(pool).replace(/</g, "\\u003c")}</script>
  </section>`;
}

function genreLine(title) {
  const labels = catalogGenres(title.genres).map((genre) => GENRE_LABELS[genre]).filter(Boolean);
  if (!labels.length || (title.type !== "film" && title.type !== "series")) return "";
  return `<p class="genre-line">${escapeHtml(labels.join(" · "))}</p>`;
}

function isFirstCatalogBatch(title, start) {
  if (!title.firstSeenAt || !start) return false;
  return Math.abs(new Date(title.firstSeenAt) - new Date(start)) < 3 * 36e5;
}

function isRecentlyAdded(title, now = recencyContext.now, start = recencyContext.start) {
  if (!title.firstSeenAt || isFirstCatalogBatch(title, start)) return false;
  const age = daysAgo(title.firstSeenAt, now);
  return age >= 0 && age <= RECENT_ADDED_DAYS;
}

function releaseDate(title) {
  return /^\d{4}-\d{2}-\d{2}$/.test(title.publishedAt || "") ? title.publishedAt : "";
}

function rememberRecentlyReleased(titles) {
  const ranked = titles
    .filter((title) => releaseDate(title))
    .sort((a, b) => releaseDate(b).localeCompare(releaseDate(a)) || String(a.title).localeCompare(String(b.title), "nl"));
  for (const title of ranked.slice(0, RECENT_RELEASED_LIMIT)) {
    if (title.slug) recentlyReleasedSlugs.add(title.slug);
  }
}

function isRecentlyReleased(title) {
  return Boolean(title.slug) && recentlyReleasedSlugs.has(title.slug);
}

function recencyAttrs(title) {
  if (title.type !== "series" && title.type !== "film") return "";
  const released = releaseDate(title);
  return ` data-recent-added="${isRecentlyAdded(title) ? "1" : "0"}" data-recent-released="${isRecentlyReleased(title) ? "1" : "0"}"${released ? ` data-release-date="${released}"` : ""}`;
}

function genreFilterHtml(titles) {
  const present = new Set();
  for (const title of titles) {
    for (const genre of catalogGenres(title.genres)) present.add(genre);
  }
  const genres = [...present].sort((a, b) => GENRE_LABELS[a].localeCompare(GENRE_LABELS[b], "nl"));
  const recentAdded = titles.some((title) => isRecentlyAdded(title));
  const recentReleased = titles.some((title) => isRecentlyReleased(title));
  if (!genres.length && !recentAdded && !recentReleased) return "";
  const recentChips = [
    recentAdded ? `<button type="button" class="genre-filter" data-genre="recent-toegevoegd" aria-pressed="false">Recent toegevoegd</button>` : "",
    recentReleased ? `<button type="button" class="genre-filter" data-genre="recent-uitgebracht" aria-pressed="false">Recent uitgebracht</button>` : "",
  ].join("");
  return `<div class="genre-filters" role="group" aria-label="Categorie">
      <button type="button" class="genre-filter" data-genre="" aria-pressed="true">Alles</button>
      ${recentChips}
      ${genres
        .map((genre) => `<button type="button" class="genre-filter" data-genre="${escapeHtml(genre)}" aria-pressed="false">${escapeHtml(GENRE_LABELS[genre])}</button>`)
        .join("")}
    </div>`;
}

function pageHead(title, { search, channel, toggles, suggest } = {}) {
  return `<section class="page-head"><div class="page-head-row"><h1>${escapeHtml(title)}</h1>${toggles || ""}${suggest ? suggestHtml(suggest) : ""}${channel ? hideChannelHtml(channel) : ""}${search ? categorySearchHtml(search) : ""}</div></section>`;
}

function hideChannelHtml(channel) {
  return `<button type="button" class="kanaal-verberg" data-channel="${escapeHtml(channel)}">Verberg kanaal</button>`;
}

function suggestHtml(label) {
  return `<a class="suggest-link" href="https://forms.gle/SXZs9Y3co3t6tc2a7" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

function podcastTogglesHtml() {
  return viewTogglesHtml("Podcastweergave", [
    ["afleveringen", "Afleveringen", true],
    ["podcasts", "Podcasts", false],
  ]);
}

function viewTogglesHtml(label, views) {
  return `<div class="view-toggles" role="group" aria-label="${escapeHtml(label)}">
      ${views
        .map(
          ([id, text, pressed]) =>
            `<button type="button" class="view-toggle" data-view="${escapeHtml(id)}" aria-pressed="${pressed ? "true" : "false"}">${escapeHtml(text)}</button>`,
        )
        .join("")}
    </div>`;
}

function categorySearchHtml({ scope, placeholder }) {
  return `<div class="zoek-wrap categorie-zoek">
      <button type="button" class="zoek-knop" aria-label="${escapeHtml(placeholder)}" aria-expanded="false" aria-controls="paginazoek">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16.5 20.5 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
      <div class="zoek-paneel">
        <label class="skip" for="paginazoek">${escapeHtml(placeholder)}</label>
        <input id="paginazoek" class="search-input" type="search" autocomplete="off" placeholder="${escapeHtml(placeholder)}" data-scope="${escapeHtml(scope)}">
      </div>
    </div>`;
}

function channelPageHtml({ title, channels, items, channelHeading, itemsHeading, itemsView, gridKind, base, search }) {
  return `${pageHead(title, {
    search,
    suggest: "Kanaal suggereren",
    toggles: viewTogglesHtml(`${title}weergave`, [
      [itemsView, itemsHeading, true],
      ["kanalen", channelHeading, false],
    ]),
  })}
    <section class="view-panel" data-view-panel="kanalen" hidden>
      <div class="row-head view-panel-head"><h2>${escapeHtml(channelHeading)}</h2><span>${channels.length}</span></div>
      <div class="channel-rail">${channels.map((channel) => channelCard(channel, base)).join("")}</div>
    </section>
    <section class="view-panel content-block" data-view-panel="${escapeHtml(itemsView)}">
      <div class="row-head view-panel-head"><h2>${escapeHtml(itemsHeading)}</h2><span>${items.length}</span></div>
      ${items.length ? gridHtml(items, base, gridKind) : `<p class="empty">Vandaag zijn er geen items binnengehaald.</p>`}
    </section>`;
}

function gridHtml(items, base, kind = "poster") {
  return `<div class="grid grid-${kind}">${items.map((item) => cardHtml(item, base)).join("")}</div>`;
}

function gridKindFor(items) {
  const types = new Set(items.map((item) => item.type));
  if (types.size === 1 && types.has("youtube")) return "landscape";
  if (types.size === 1 && types.has("short")) return "short";
  if (types.size === 1 && types.has("podcast")) return "square";
  return "mixed";
}

function cardHtml(title, base) {
  return `<article class="card" data-providers="${title.providers.join(",")}" data-type="${title.type}" data-genres="${escapeHtml(catalogGenres(title.genres).join(","))}"${recencyAttrs(title)} data-channel="${escapeHtml(title.channel || title.showTitle || "")}" data-search="${escapeHtml(searchText(title))}">
    <a href="${base}titel/${title.slug}.html">
      ${poster(title)}
      <h3>${escapeHtml(title.title)}</h3>
      <p>${escapeHtml(metaLine(title))}</p>
    </a>
  </article>`;
}

function channelCard(channel, base) {
  const image = channel.image
    ? `<img src="${escapeHtml(channel.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(channel.name.slice(0, 42))}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`
    : `<div class="poster-fallback">${escapeHtml(channel.name.slice(0, 42))}</div>`;
  return `<article class="channel-card" data-providers="${escapeHtml(channel.providers)}" data-type="channel" data-channel="${escapeHtml(channel.name)}" data-search="${escapeHtml(`${channel.name} ${channel.meta || ""}`.toLowerCase())}">
    <a href="${base}${channel.href}">
      ${image}
      <h3>${escapeHtml(channel.name)}</h3>
      <p>${escapeHtml(channel.meta)}</p>
    </a>
  </article>`;
}

function poster(title, kind = "card") {
  if (title.image) {
    return `<img src="${escapeHtml(title.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(title.title.slice(0, 42))}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`;
  }
  return `<div class="poster-fallback ${kind}">${escapeHtml(title.title.slice(0, 42))}</div>`;
}

function tonightAiring(title) {
  const today = brusselsDate();
  return (title.airings || []).find((airing) => {
    const date = new Date(airing.airsAt);
    if (brusselsDate(date) !== today) return false;
    const hour = brusselsHour(date) + date.getMinutes() / 60;
    return hour >= 19 && hour <= 23.5;
  }) || null;
}

function relevantAiring(title) {
  const airings = title.airings || [];
  const now = Date.now();
  return tonightAiring(title) || airings.find((airing) => new Date(airing.endsAt || airing.airsAt).getTime() >= now - 30 * 60000) || airings.at(-1) || null;
}

function metaLine(title) {
  const air = relevantAiring(title);
  if (air) return `${air.channel} · ${formatWhen(air.airsAt)}`;
  if (title.type === "podcast") {
    const focus = title.guest || (title.topic && title.topic !== title.title ? title.topic : "");
    return [title.showTitle, focus, title.publishedAt ? formatDate(title.publishedAt) : title.cadenceLabel].filter(Boolean).join(" · ");
  }
  if (title.type === "youtube" || title.type === "short") {
    return [title.channel, title.publishedAt ? formatDate(title.publishedAt) : ""].filter(Boolean).join(" · ");
  }
  return (title.providers || []).map((id) => PROVIDER_LABELS[id] || id).join(" · ");
}

function searchText(title) {
  return [title.title, title.showTitle, title.guest, title.topic, title.channel, metaLine(title)].filter(Boolean).join(" ").toLowerCase();
}

function heroKicker(title) {
  const airing = (title.airings || []).find((item) => ["VRT 1", "VTM", "Play4"].includes(item.channel)) || relevantAiring(title);
  if (airing) return `Vanavond op ${escapeHtml(airing.channel)}`;
  return "Uitgelicht";
}

function airingGuide(airings) {
  if (!airings.length) return "";
  const items = airings.map((airing) => ({ ...airing, ...airingParts(airing.airsAt) }));
  const nextIndex = items.findIndex((item) => new Date(item.airsAt).getTime() >= Date.now());
  const days = groupAirings(items);
  return `<section class="air-guide">
    <h2>Op tv</h2>
    <ol class="air-grouped">${days.map((day) => {
      const next = day.items.some((_, index) => day.start + index === nextIndex);
      const past = day.items.every((item) => item.past) && !next;
      return `<li class="${past ? "is-past" : ""}">
      <div>
        <strong>${escapeHtml(`${day.weekday} ${day.day} ${day.month}`)}</strong>
        <span>${escapeHtml(day.channel)}</span>
      </div>
      <p>${day.items.map((item, index) => `<time datetime="${escapeHtml(item.airsAt)}" class="${day.start + index === nextIndex ? "is-next" : ""}">${escapeHtml(item.time)}</time>`).join("")}</p>
    </li>`;
    }).join("")}</ol>
  </section>`;
}

function groupAirings(items) {
  const days = [];
  for (const [index, item] of items.entries()) {
    const last = days[days.length - 1];
    if (last && last.dateKey === item.dateKey && last.channel === item.channel) {
      last.items.push(item);
    } else {
      days.push({
        dateKey: item.dateKey,
        weekday: item.weekday,
        day: item.day,
        month: item.month,
        channel: item.channel,
        start: index,
        items: [item],
      });
    }
  }
  return days;
}

function airingParts(iso) {
  const date = new Date(iso);
  const part = (options) => new Intl.DateTimeFormat("nl-BE", { timeZone: "Europe/Brussels", ...options }).format(date);
  return {
    weekday: part({ weekday: "short" }),
    day: part({ day: "numeric" }),
    month: part({ month: "short" }),
    time: part({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    dateKey: brusselsDate(date),
    past: date.getTime() < Date.now(),
  };
}

function titleHtml(title, base) {
  const externalIcon = `<svg class="watch-ext" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3h7v7M13 3 7 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 9v4H3V5h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const links = Object.entries(title.links || {})
    .map(([provider, url]) => {
      const label = PROVIDER_LABELS[provider] || provider;
      const action = provider === "vtmcinema" ? "Huren op" : title.type === "podcast" ? "Beluisteren op" : "Kijken op";
      return `<li data-providers="${provider}"><a class="btn watch-btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(`${action} ${label}, opent in een nieuw tabblad`)}">${escapeHtml(`${action} ${label}`)}${externalIcon}</a></li>`;
    })
    .join("");
  const extra = [];
  if (title.type === "podcast" && title.showTitle) extra.push(`<p>Show: ${title.showSlug ? `<a href="${base}podcast/${escapeHtml(title.showSlug)}.html">${escapeHtml(title.showTitle)}</a>` : escapeHtml(title.showTitle)}</p>`);
  if (title.type === "podcast" && title.guest) extra.push(`<p>Gast: ${escapeHtml(title.guest)}</p>`);
  if (title.type === "podcast" && title.topic && title.topic !== title.title) extra.push(`<p>Onderwerp: ${escapeHtml(title.topic)}</p>`);
  if (title.type === "podcast" && title.publishedAt) extra.push(`<p>Gepubliceerd: ${escapeHtml(formatDate(title.publishedAt))}</p>`);
  if (title.type === "podcast" && title.cadenceLabel) extra.push(`<p>${escapeHtml(title.cadenceLabel)}${title.nextAt ? ` · volgende verwacht ${escapeHtml(formatWhen(title.nextAt))}` : ""}</p>`);
  if ((title.type === "youtube" || title.type === "short") && title.channel) {
    extra.push(`<p>Kanaal: ${escapeHtml(title.channel)}</p>`);
    extra.push(hideChannelHtml(title.channel));
  }
  if ((title.type === "youtube" || title.type === "short") && title.publishedAt) extra.push(`<p>Geplaatst: ${escapeHtml(formatDate(title.publishedAt))}</p>`);
  return `<article class="title-page" data-providers="${title.providers.join(",")}" data-type="${escapeHtml(title.type)}">
    <div class="title-poster">${poster(title, "hero")}</div>
    <div>
      <p class="kicker">${escapeHtml(title.type)}</p>
      <h1>${escapeHtml(title.title)}</h1>
      ${genreLine(title)}
      <p>${escapeHtml(title.synopsis || "Geen beschrijving beschikbaar. Open de aanbieder voor details.")}</p>
      ${extra.join("")}
      <h2>${title.type === "podcast" ? "Beluisteren" : "Waar kijken"}</h2>
      ${links ? `<ul class="watch-list">${links}</ul>` : `<p>${title.type === "podcast" ? "Nog geen luisterlink voor deze aflevering." : "Nog geen kijk-link voor deze titel."}</p>`}
      ${airingGuide(title.airings || [])}
    </div>
  </article>`;
}

const CADENCE_GROUPS = [
  ["daily", "Dagelijks"],
  ["weekday", "Elke werkdag"],
  ["twice-weekly", "Twee keer per week"],
  ["weekly", "Wekelijks"],
  ["biweekly", "Om de twee weken"],
  ["monthly", "Maandelijks"],
  ["monthly-end", "Maandelijks, einde van de maand"],
  ["irregular", "Onregelmatig"],
  ["unknown", "Ritme nog onbekend"],
];

function podcastCadenceKind(show) {
  const kind = show.cadence?.kind || "unknown";
  return kind === "monthly-start" ? "monthly" : kind;
}

function podcastCadenceLabel(show) {
  if (show.cadence?.kind === "monthly-start" || /begin van de maand/i.test(show.cadence?.label || "")) {
    return "Maandelijks";
  }
  return show.cadence?.label || "";
}

function podcastIsInactive(show) {
  return Boolean(show.inactive) || isInactiveShow(show.latestAt);
}

function podcastsHtml(catalog, base) {
  const shows = catalog.podcastShows || [];
  const active = shows.filter((show) => !podcastIsInactive(show));
  const inactive = shows.filter((show) => podcastIsInactive(show));
  const activeSlugs = new Set(active.map((show) => show.slug));
  const episodes = sortByDate(
    catalog.titles.filter((title) => title.type === "podcast" && activeSlugs.has(title.showSlug)),
  );
  const groups = CADENCE_GROUPS.map(([kind, label]) => {
    const items = active.filter((show) => podcastCadenceKind(show) === kind);
    if (!items.length) return "";
    return `<section class="channel-group">
      <div class="row-head"><h3>${escapeHtml(label)}</h3><span>${items.length}</span></div>
      <div class="channel-grid">${items.map((show) => channelCard(podcastChannel(show), base)).join("")}</div>
    </section>`;
  }).join("");
  const inactiveGroup = inactive.length
    ? `<section class="channel-group is-inactive">
      <div class="row-head"><h3>Al even niet meer actief</h3><span>${inactive.length}</span></div>
      <div class="channel-grid">${inactive.map((show) => channelCard(podcastChannel(show), base)).join("")}</div>
    </section>`
    : "";
  return `${pageHead("Podcasts", { search: { scope: "podcast", placeholder: "Zoek een podcast, gast of onderwerp" }, toggles: podcastTogglesHtml(), suggest: "Kanaal suggereren" })}
    <section class="view-panel" data-view-panel="podcasts" hidden>
      <div class="row-head view-panel-head"><h2>Podcasts</h2><span>${shows.length}</span></div>
      ${groups || inactiveGroup ? `${groups}${inactiveGroup}` : `<p class="empty">Vandaag zijn er geen podcasts binnengehaald.</p>`}
    </section>
    <section class="view-panel content-block" id="afleveringen" data-view-panel="afleveringen">
      <div class="row-head view-panel-head"><h2>Afleveringen</h2><span>${episodes.length}</span></div>
      ${episodes.length ? gridHtml(episodes, base, "square") : `<p class="empty">Nog geen recente afleveringen.</p>`}
    </section>`;
}

function podcastChannel(show) {
  const latest = show.latestAt ? formatDate(show.latestAt) : "";
  const inactive = podcastIsInactive(show);
  const next = !inactive && show.cadence?.nextAt ? `Volgende: ${formatDate(show.cadence.nextAt)}` : "";
  const rhythm = inactive ? "Al even niet meer actief" : podcastCadenceLabel(show);
  return {
    name: show.name,
    href: `podcast/${show.slug}.html`,
    image: show.image,
    providers: "podcast",
    kindLabel: "Reeks",
    meta: [rhythm, latest ? `Laatste: ${latest}` : "", next].filter(Boolean).join(" · "),
  };
}

function podcastShowHtml(show, episodes, base) {
  const inactive = podcastIsInactive(show);
  const next = !inactive && show.cadence?.nextAt ? `Volgende aflevering verwacht rond ${formatWhen(show.cadence.nextAt)}.` : "";
  const rhythm = inactive ? "Al even niet meer actief" : podcastCadenceLabel(show);
  const listen = show.url
    ? `<p><a href="${escapeHtml(show.url)}" target="_blank" rel="noopener noreferrer">Beluister de reeks</a></p>`
    : "";
  return `<section class="page-head">
      <p class="kicker">Reeks</p>
      <div class="page-head-row"><h1>${escapeHtml(show.name)}</h1>${categorySearchHtml({ scope: "podcast", placeholder: "Zoek in deze reeks" })}</div>
      <p>${escapeHtml(rhythm)}${show.publisher ? ` · ${escapeHtml(show.publisher)}` : ""}${show.latestAt ? ` · Laatste: ${escapeHtml(formatDate(show.latestAt))}` : ""}</p>
      ${next ? `<p>${escapeHtml(next)}</p>` : ""}
      ${listen}
    </section>
    ${episodes.length ? gridHtml(episodes, base, "square") : `<p class="empty">Nog geen recente afleveringen.</p>`}`;
}

function channelGroups(items, youtubeIds, kind) {
  const groups = new Map();
  for (const item of items) {
    const name = item.channel || item.showTitle || "Onbekend kanaal";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  return [...groups.entries()]
    .map(([name, channelItems]) => {
      const latest = sortByDate(channelItems)[0];
      const id = youtubeIds[name] || slugify(name);
      return {
        name,
        slug: `${kind === "short" ? "short" : "online"}-${id}`,
        href: `kanaal/${kind === "short" ? "short" : "online"}-${id}.html`,
        image: latest?.image || null,
        providers: "youtube",
        kind,
        kindLabel: "Kanaal",
        meta: `${channelItems.length} ${kind === "short" ? (channelItems.length === 1 ? "Short" : "Shorts") : channelItems.length === 1 ? "video" : "video's"}${latest?.publishedAt ? ` · ${formatDate(latest.publishedAt)}` : ""}`,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "nl"));
}

function sortByDate(items) {
  return [...items].sort((a, b) => String(b.publishedAt || b.firstSeenAt || "").localeCompare(String(a.publishedAt || a.firstSeenAt || "")));
}

const SERVICE_SUPPORT = {
  vrtmax: "Publieke VRT MAX-pagina's",
  vtmgo: "Gratis titels van de publieke storefront",
  vtmgoplus: "Exclusieve titels, en ook de gratis VTM GO-titels",
  vtmcinema: "Films om te huren of te kopen",
  play: "Titels van de publieke homepage",
  streamz: "Publieke selectie voor Basic en Premium",
  streamzplus: "Recente blockbusters, en ook de Streamz-titels",
  netflix: "Populaire titels voor België",
  disneyplus: "Populaire titels voor België",
  youtube: "Gevolgde kanalen, video's en Shorts",
  podcast: "Gevolgde podcasts en recente afleveringen",
  tv: "Primetime en de tv-gids",
  hbomax: "Populaire titels voor België",
  prime: "Populaire titels voor België",
  appletv: "Populaire titels voor België",
};

const SCOPE_LABELS = {
  full: "Volledige catalogus",
  selection: "Deel van het aanbod",
  recent: "Recente items",
  guide: "Tv-gids",
};

function serviceSupport(provider, status) {
  if (status === "limited" && (provider.id === "netflix" || provider.id === "disneyplus")) {
    return "Selectie van de publieke startpagina";
  }
  return SERVICE_SUPPORT[provider.id] || "Beschikbaar";
}

const SERVICE_GUIDE = {
  vrtmax: {
    summary: "Series, films en programma's van VRT MAX.",
    scope: "full",
    admin: [
      ["Catalogus", "Publieke VRT MAX-catalogus, zonder login. Eerst de lijsten per zender, type en genre, daarna elke programmapagina."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Poster van de programmapagina of van de cataloguskaart."],
      ["Omschrijvingen", "Tekst van de programmapagina."],
      ["Genres", "Uit de VRT MAX-genrelijsten. Zonder genrelijst blijft het genre leeg."],
      ["Link", "Rechtstreekse programmalink op vrt.be/vrtmax."],
      ["Andere data", "Type, jaar als VRT MAX dat toont, zender, en of de titel gratis is."],
    ],
  },
  vtmgo: {
    summary: "Gratis series, films en programma's van VTM GO.",
    scope: "full",
    admin: [
      ["Catalogus", "Publieke VTM GO-sitemap, daarna elke titelpagina. Geen login en geen streams."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Poster van de titelpagina."],
      ["Omschrijvingen", "Beschrijving van de titelpagina."],
      ["Genres", "Genrevelden van de titelpagina."],
      ["Link", "Rechtstreekse titelpagina op vtmgo.be."],
      ["Andere data", "Type, productiejaar, en of de titel ook op VTM GO+ of Cinema staat."],
    ],
  },
  vtmgoplus: {
    summary: "Exclusieve titels en titels met extra afleveringen op VTM GO+.",
    scope: "selection",
    admin: [
      ["Catalogus", "Zelfde VTM GO-sitemap en titelpagina's. De toegangstekst bepaalt VTM GO+."],
      ["Afbeeldingen", "Zelfde poster als de VTM GO-titelpagina."],
      ["Omschrijvingen", "Zelfde beschrijving als de VTM GO-titelpagina."],
      ["Genres", "Zelfde genres als de VTM GO-titelpagina."],
      ["Link", "Rechtstreekse titelpagina op vtmgo.be."],
      ["Andere data", "Exclusieve titels horen alleen bij VTM GO+. Titels met extra GO+-afleveringen blijven ook bij VTM GO."],
    ],
  },
  vtmcinema: {
    summary: "Films om te huren of te kopen bij VTM Cinema.",
    scope: "full",
    admin: [
      ["Catalogus", "Zelfde VTM GO-sitemap. De tekst Kijk exclusief met Cinema zet de film bij Cinema."],
      ["Afbeeldingen", "Zelfde poster als de VTM GO-titelpagina."],
      ["Omschrijvingen", "Zelfde beschrijving als de VTM GO-titelpagina."],
      ["Genres", "Zelfde genres als de VTM GO-titelpagina."],
      ["Link", "Rechtstreekse titelpagina op vtmgo.be."],
      ["Andere data", "Huren of kopen per film."],
    ],
  },
  play: {
    summary: "Series, films en programma's van Play.",
    scope: "full",
    admin: [
      ["Catalogus", "Publieke Play-programmalijst, aangevuld met de sitemap, daarna elke titelpagina."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Poster van de programmalijst of van de titelpagina."],
      ["Omschrijvingen", "Beschrijving van de titelpagina."],
      ["Genres", "Categorie, merk en tags van Play."],
      ["Link", "Rechtstreekse titelpagina op play.tv."],
      ["Andere data", "Type film of serie. Productiejaar alleen als het in de bestandsnaam van de afbeelding staat."],
    ],
  },
  streamz: {
    summary: "Series en films van Streamz Basic en Premium.",
    scope: "full",
    admin: [
      ["Catalogus", "Publieke Streamz-sitemap, genrecollecties en storefronts, daarna elke titelpagina."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Poster van de titelpagina of van de cataloguskaart."],
      ["Omschrijvingen", "Beschrijving van de titelpagina."],
      ["Genres", "Streamz-genrevelden, omgezet naar onze genrelijst."],
      ["Link", "Rechtstreekse titelpagina op streamz.be."],
      ["Andere data", "Login-only rijen blijven buiten. Komende titels blijven in de catalogus."],
    ],
  },
  streamzplus: {
    summary: "Premium+-titels, plus de gewone Streamz-catalogus.",
    scope: "full",
    admin: [
      ["Catalogus", "Zelfde Streamz-catalogus. De Premium+-lijst en de titelpagina bepalen exclusieve titels."],
      ["Afbeeldingen", "Poster van de Streamz-titelpagina of van de cataloguskaart."],
      ["Omschrijvingen", "Beschrijving van de titelpagina."],
      ["Genres", "Streamz-genrevelden, omgezet naar onze genrelijst."],
      ["Link", "Rechtstreekse titelpagina op streamz.be."],
      ["Andere data", "Betalend. Wie Premium+ aanvinkt, ziet ook de gewone Streamz-titels."],
    ],
  },
  netflix: {
    summary: "Series en films die Netflix in België laat zien.",
    scope: "selection",
    admin: [
      ["Catalogus", "Publieke Belgische Netflix-genrepagina's, daarna elke titelpagina. Geen login en geen streams."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Artwork van de publieke titelpagina."],
      ["Omschrijvingen", "Synopsis van de publieke titelpagina."],
      ["Genres", "Netflix-genrevelden, omgezet naar onze genrelijst."],
      ["Link", "Rechtstreekse titelpagina op netflix.com/be."],
      ["Andere data", "Publieke subset. Zoeken, de ledenbibliotheek en genrepagina's achter login blijven buiten."],
    ],
  },
  disneyplus: {
    summary: "Series en films van Disney+ in België.",
    scope: "full",
    admin: [
      ["Catalogus", "Publieke Disney+-sitemap, alleen nl-be-titels, daarna elke titelpagina."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Poster van de publieke titelpagina."],
      ["Omschrijvingen", "Beschrijving van de publieke titelpagina."],
      ["Genres", "Disney+-genrevelden, omgezet naar onze genrelijst."],
      ["Link", "Rechtstreekse titelpagina op disneyplus.com/nl-be."],
      ["Andere data", "De sitemaplijst leest wereldwijde deelsitemaps en houdt alleen Belgische titels over."],
    ],
  },
  prime: {
    summary: "Series en films die bij het Prime-abonnement inbegrepen zijn.",
    scope: "selection",
    admin: [
      ["Catalogus", "Publieke Prime Video-storefront voor België, daarna elke titelpagina. Alleen titels bij Prime inbegrepen."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Poster van de publieke titelpagina."],
      ["Omschrijvingen", "Synopsis van de storefront of titelpagina."],
      ["Genres", "Prime-genrevelden, omgezet naar onze genrelijst."],
      ["Link", "Rechtstreekse titelpagina op primevideo.com."],
      ["Andere data", "Huur- of kooptitels en extra zenderabonnementen blijven buiten."],
    ],
  },
  hbomax: {
    summary: "Series en films van HBO Max in België.",
    scope: "full",
    admin: [
      ["Catalogus", "Publieke HBO Max-sitemaps voor films en series in België, daarna elke titelpagina."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Poster van de publieke titelpagina."],
      ["Omschrijvingen", "Beschrijving van de publieke titelpagina."],
      ["Genres", "HBO Max-genrevelden, omgezet naar onze genrelijst."],
      ["Link", "Rechtstreekse titelpagina op hbomax.com/be/nl."],
      ["Andere data", "Sport- en live-titels vallen buiten de film- en seriesitemaps."],
    ],
  },
  appletv: {
    summary: "Apple Originals en titels op het Apple TV-abonnement.",
    scope: "full",
    admin: [
      ["Catalogus", "Publieke Apple TV-sitemaps en cataloguspagina's voor België, daarna elke titelpagina."],
      ["Bijwerken", "Volledige opbouw op de laptop, daarna incrementeel vanuit de bewaarde snapshot."],
      ["Afbeeldingen", "Artwork van de publieke titelpagina."],
      ["Omschrijvingen", "Beschrijving van de publieke titelpagina."],
      ["Genres", "Apple TV-genrevelden, omgezet naar onze genrelijst."],
      ["Link", "Rechtstreekse titelpagina op tv.apple.com/be."],
      ["Andere data", "Apple Originals en titels op het Apple TV-abonnement."],
    ],
  },
  youtube: {
    summary: "Recente video's en Shorts van de gevolgde kanalen.",
    scope: "recent",
    admin: [
      ["Catalogus", "Publieke RSS per gevolgd kanaal. Shorts komen van de Shorts-pagina, van #shorts, of van een korte speelduur."],
      ["Afbeeldingen", "YouTube-thumbnail uit de RSS."],
      ["Omschrijvingen", "Beschrijving uit de RSS."],
      ["Genres", "Online of Short."],
      ["Link", "YouTube-video of Short."],
      ["Andere data", "Kanaalnaam, videoid en publicatiedatum. Recentste items per kanaal."],
    ],
  },
  podcast: {
    summary: "Gevolgde podcasts en hun recente afleveringen.",
    scope: "recent",
    admin: [
      ["Catalogus", "Publieke RSS per reeks. Extra Vlaamse reeksen komen uit de Apple-charts, zonder sleutel."],
      ["Afbeeldingen", "Artwork uit de RSS."],
      ["Omschrijvingen", "Afleveringsbeschrijving uit de RSS."],
      ["Genres", "Geen film- of seriegenres. Wel gast of onderwerp uit de afleveringstitel."],
      ["Link", "Afleveringslink of de reekspagina."],
      ["Andere data", "Uitgever, publicatiedatum, ritme, en of de reeks nog actief is."],
    ],
  },
  tv: {
    summary: "Vanavond en de tv-gids van de gevolgde Vlaamse zenders.",
    scope: "guide",
    admin: [
      ["Catalogus", "Publieke XMLTV-feed van FreeEPG voor de gevolgde Vlaamse zenders."],
      ["Afbeeldingen", "EPG-icoon als dat er is. Anders dezelfde aanvulling als bij films en series."],
      ["Omschrijvingen", "Korte EPG-beschrijving. Ontbreekt die, dan de gewone aanvulling."],
      ["Genres", "Uit de EPG-categorie, de titel en de zender."],
      ["Link", "Geen eigen kijk-link."],
      ["Andere data", "Zender, start, einde en afleveringstitel. Vanavond gebruikt de primetime van deze gids."],
    ],
  },
};

function serviceGuide(provider) {
  return (
    SERVICE_GUIDE[provider.id] || {
      summary: "Beschikbaar in KijkWaar.",
      scope: "selection",
      admin: [],
    }
  );
}

function servicesHtml(providers, statusById) {
  return `<section class="page-head"><h1>Mijn diensten</h1><p>Vink aan wat je hebt. Titels van andere diensten verdwijnen uit de rijen. Wie VTM GO+ aanvinkt, ziet ook de gratis VTM GO-titels. VTM Cinema zijn films om te huren of te kopen.</p></section>
    <form class="services" id="diensten-form">
      ${providers
        .map((provider) => {
          const status = statusById[provider.id]?.status || (provider.kind === "paid" ? "unsupported" : "ok");
          const disabled = status === "unsupported";
          return `<label class="service ${disabled ? "is-off" : ""}">
            <input type="checkbox" name="dienst" value="${provider.id}" ${provider.defaultOn ? "checked" : ""} ${disabled ? "disabled" : ""}>
            <span>${escapeHtml(provider.name)}</span>
            <small>${disabled ? "Niet ondersteund" : escapeHtml(serviceSupport(provider, status))}</small>
          </label>`;
        })
        .join("")}
    </form>`;
}

const NAV_ITEMS = [
  ["home", "index.html", "Home"],
  ["series", "series.html", "Series"],
  ["films", "films.html", "Films"],
  ["online", "online.html", "Online"],
  ["podcasts", "podcasts.html", "Podcasts"],
  ["shorts", "shorts.html", "Shorts"],
];

function titleNav(type) {
  if (type === "series") return "series";
  if (type === "film") return "films";
  if (type === "youtube") return "online";
  if (type === "short") return "shorts";
  if (type === "podcast") return "podcasts";
  return "";
}

function adminHtml(catalog, buildMs, report = {}, providers = []) {
  const phases = catalog.timings?.phases || [];
  const ingestMs = catalog.timings?.totalMs;
  const problems = (catalog.providers || []).filter(
    (item) => item.status !== "ok" || (item.errors || []).length,
  );
  const missingImages = (catalog.titles || []).filter((title) => !title.image);
  const missingSynopses = (catalog.titles || []).filter(
    (title) => ["series", "film"].includes(title.type) && !usableAdminSynopsis(title.synopsis),
  );
  const generated = catalog.generatedAt ? formatWhen(catalog.generatedAt) : "onbekend";
  const titles = catalog.titles || [];
  const withImage = titles.filter((title) => title.image).length;
  const filmsAndSeries = titles.filter((title) => ["series", "film"].includes(title.type));
  const withSynopsis = filmsAndSeries.filter((title) => usableAdminSynopsis(title.synopsis)).length;

  return `<section class="page-head"><h1>Admin</h1><p>Publieke status van de catalogus. Hier zie je per dienst welke gegevens we ophalen, hoe volledig de bron is, en waar nog gaten zitten.</p></section>
    <section class="admin">
      <div class="admin-stats">
        ${adminStat("Catalogus", generated)}
        ${adminStat("Titels", String(titles.length))}
        ${adminStat("Met afbeelding", `${withImage}/${titles.length}`)}
        ${adminStat("Met omschrijving", `${withSynopsis}/${filmsAndSeries.length}`)}
        ${adminStat("Ingest", formatDuration(ingestMs))}
        ${adminStat("Site bouwen", formatDuration(buildMs))}
      </div>
      ${sourceNotesHtml(catalog, providers)}
      <h2>Tijden</h2>
      ${
        phases.length
          ? `<ol class="admin-times">
                ${phases
                  .map(
                    (phase) =>
                      `<li><span>${escapeHtml(phase.label || phase.id)}</span><strong>${escapeHtml(formatDuration(phase.ms))}</strong></li>`,
                  )
                  .join("")}
                <li><span>Ingest totaal</span><strong>${escapeHtml(formatDuration(ingestMs))}</strong></li>
                <li><span>Site bouwen</span><strong>${escapeHtml(formatDuration(buildMs))}</strong></li>
            </ol>`
          : `<p class="empty">Nog geen tijden. Draai eerst een ingest.</p>`
      }
      <h2>Aandachtspunten</h2>
      ${
        problems.length
          ? `<ul class="admin-problems">${problems
              .map((item) => {
                const label = PROVIDER_LABELS[item.id] || item.id;
                const detail = (item.errors || []).join(" ") || statusLabel(item.status);
                return `<li><strong>${escapeHtml(label)}</strong><span class="status-pill is-${escapeHtml(item.status || "error")}">${escapeHtml(statusLabel(item.status))}</span><p>${escapeHtml(detail)}</p></li>`;
              })
              .join("")}</ul>`
          : `<p class="empty">Geen bronfouten in de laatste catalogus.</p>`
      }
      <h2>Zonder afbeelding <span>${missingImages.length}</span></h2>
      ${adminTitleList(missingImages, "Elke titel heeft een afbeelding.")}
      <h2>Zonder omschrijving <span>${missingSynopses.length}</span></h2>
      ${adminTitleList(missingSynopses, "Elke serie en film heeft een omschrijving.")}
    </section>`;
}

function adminStat(label, value) {
  return `<div class="admin-stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value || "—")}</strong></div>`;
}

function statusLabel(status) {
  if (status === "ok") return "In orde";
  if (status === "limited") return "Beperkt";
  if (status === "unsupported") return "Niet beschikbaar";
  if (status === "error") return "Fout";
  return status || "Onbekend";
}

function sourceNotesHtml(catalog, providers = []) {
  const statusById = Object.fromEntries((catalog.providers || []).map((item) => [item.id, item]));
  const ids = (providers.length ? providers.map((item) => item.id) : Object.keys(PROVIDER_LABELS));
  return `<h2>Diensten</h2>
      <p class="admin-lead">Elke dienst levert eerst haar eigen catalogus. Daarna vullen we ontbrekende beelden, genres en omschrijvingen aan. Titels met dezelfde naam worden samengevoegd. Voor titels op VRT MAX blijven beeld, tekst, genres en releasedatum van VRT MAX leidend. Daarna gaan VTM GO-gegevens voor, daarna Play.</p>
      <div class="admin-sources">
        ${ids.map((id) => sourceNoteHtml(id, statusById[id], catalog, providers)).join("")}
      </div>`;
}

function sourceNoteHtml(id, status, catalog, providers = []) {
  const label = providers.find((item) => item.id === id)?.name || PROVIDER_LABELS[id] || id;
  const guide = serviceGuide({ id });
  const coverage = providerCoverage(catalog, id);
  const fetched = status?.itemCount;
  return `<article class="admin-source">
          <header>
            <h3>${escapeHtml(label)}</h3>
            <span class="status-pill is-${escapeHtml(status?.status || "unsupported")}">${escapeHtml(statusLabel(status?.status))}</span>
          </header>
          <p class="admin-source-meta">${escapeHtml(SCOPE_LABELS[guide.scope] || SCOPE_LABELS.selection)} · ${coverage.count} titels in de catalogus${fetched != null ? ` · ${fetched} opgehaald` : ""}</p>
          <p class="admin-source-summary">${escapeHtml(guide.summary)}</p>
          <ul class="admin-coverage">
            ${coverageMeter("Afbeeldingen", coverage.images, coverage.count)}
            ${coverageMeter("Omschrijvingen", coverage.synopses, coverage.count)}
            ${coverageMeter("Genres", coverage.genres, coverage.count)}
            ${coverageMeter("Links", coverage.links, coverage.count)}
          </ul>
          <details>
            <summary>Bron en velden</summary>
            <dl>
              ${(guide.admin || [])
                .map(([term, detail]) => `<div><dt>${escapeHtml(term)}</dt><dd>${escapeHtml(detail)}</dd></div>`)
                .join("")}
            </dl>
          </details>
        </article>`;
}

function coverageMeter(label, value, total) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return `<li><span>${escapeHtml(label)}</span><strong>${value}/${total}</strong><i style="--p:${pct}%"></i></li>`;
}

function providerCoverage(catalog, id) {
  const items = (catalog.titles || []).filter((title) => (title.providers || []).includes(id));
  return {
    count: items.length,
    images: items.filter((title) => title.image).length,
    synopses: items.filter((title) => usableAdminSynopsis(title.synopsis) || String(title.synopsis || "").trim().length >= 24).length,
    genres: items.filter((title) => (title.genres || []).length).length,
    links: items.filter((title) => Boolean(title.links?.[id])).length,
  };
}

function usableAdminSynopsis(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length < 24) return false;
  return !/geen uitzending|wordt aangekondigd|geen beschrijving/i.test(text);
}

function adminTitleList(titles, emptyText) {
  if (!titles.length) return `<p class="empty">${escapeHtml(emptyText)}</p>`;
  const shown = titles.slice(0, 40);
  const extra = titles.length - shown.length;
  return `<ul class="admin-list">${shown
    .map((title) => {
      const providers = (title.providers || []).map((id) => PROVIDER_LABELS[id] || id).join(" · ");
      return `<li><a href="titel/${escapeHtml(title.slug)}.html">${escapeHtml(title.title)}</a> <span>${escapeHtml(title.type || "")}${providers ? ` · ${escapeHtml(providers)}` : ""}</span></li>`;
    })
    .join("")}</ul>${extra ? `<p class="admin-more">En nog ${extra} titels.</p>` : ""}`;
}

function navHtml(base, current) {
  return NAV_ITEMS.map(([id, href, label]) => {
    const active = id === current ? ` class="is-active" aria-current="page"` : "";
    return `<a href="${base}${href}"${active}>${label}</a>`;
  }).join("\n      ");
}

function layout({
  title,
  body,
  providers,
  statusById,
  base = "",
  searchOpen = false,
  nav = "",
}) {
  const searchPlaceholder = "Zoeken";
  return `<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b0b0d">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="KijkWaar">
  <title>${escapeHtml(title)}</title>
  <link rel="icon" href="${base}assets/favicon.svg">
  <link rel="apple-touch-icon" href="${base}assets/apple-touch-icon.png">
  <link rel="manifest" href="${base}manifest.webmanifest">
  <link rel="stylesheet" href="${base}css/site.css">
</head>
<body>
  <a class="skip" href="#inhoud">Naar inhoud</a>
  <header class="top">
    <a class="brand" href="${base}index.html"><img src="${base}assets/logo.svg" alt="KijkWaar"></a>
    <nav>
      ${navHtml(base, nav)}
    </nav>
    <div class="zoek-wrap${searchOpen ? " is-open" : ""}">
      <button type="button" class="zoek-knop" aria-label="Zoeken" aria-expanded="${searchOpen ? "true" : "false"}" aria-controls="zoekveld">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16.5 20.5 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
      <div class="zoek-paneel">
        <label class="skip" for="zoekveld">${escapeHtml(searchPlaceholder)}</label>
        <input id="zoekveld" class="search-input" type="search" autocomplete="off" placeholder="${escapeHtml(searchPlaceholder)}" data-scope="all">
      </div>
    </div>
    <a class="dienst-knop${nav === "diensten" ? " is-active" : ""}" href="${base}diensten.html"${nav === "diensten" ? ` aria-current="page"` : ""}>Mijn diensten</a>
  </header>
  <main id="inhoud">${body}</main>
  <footer>
    <p>KijkWaar is geen streamingdienst, maar een gids. <a href="https://forms.gle/SXZs9Y3co3t6tc2a7" target="_blank" rel="noopener noreferrer">Feedback</a> · <a href="https://github.com/ferdau/kijkwaar" target="_blank" rel="noopener noreferrer">GitHub</a></p>
    <p>Open source. Catalogus, posters en beschikbaarheid komen van de publieke pagina's van elke dienst.</p>
  </footer>
  <script>window.KIJKWAAR_BASE=${JSON.stringify(base)};window.KIJKWAAR_PROVIDERS=${JSON.stringify(providers)};window.KIJKWAAR_STATUS=${JSON.stringify(statusById)};</script>
  <script src="${base}js/site.js"></script>
</body>
</html>`;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

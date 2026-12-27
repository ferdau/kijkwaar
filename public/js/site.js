const STORAGE_KEY = "kijkwaar.diensten";
const KNOWN_KEY = "kijkwaar.diensten.bekend";
const PROVIDER_NAMES = new Map((window.KIJKWAAR_PROVIDERS || []).map(({ id, name }) => [id, name]));

window.kijkwaarFallback = function kijkwaarFallback(img) {
  const fallback = document.createElement("div");
  fallback.className = "poster-fallback";
  fallback.textContent = img.getAttribute("data-fallback") || "";
  img.replaceWith(fallback);
  const page = fallback.closest(".title-page");
  if (page) delete page.dataset.imageFormat;
};

function imageFormat(width, height) {
  if (!width || !height) return "";
  const ratio = width / height;
  if (ratio >= 1.15) return "landscape";
  if (ratio <= 0.87) return "portrait";
  return "square";
}

function applyTitlePosterFormat(page, img) {
  const format = imageFormat(img.naturalWidth, img.naturalHeight);
  if (!format) return;
  page.dataset.imageFormat = format;
  img.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
}

function setupTitlePoster() {
  const page = document.querySelector(".title-page");
  const img = page?.querySelector(".title-poster img");
  if (!page || !img) return;
  const apply = () => applyTitlePosterFormat(page, img);
  if (img.complete && img.naturalWidth) apply();
  else img.addEventListener("load", apply, { once: true });
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDate(iso) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("nl-BE", {
    timeZone: "Europe/Brussels",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

function loadServices() {
  const providers = window.KIJKWAAR_PROVIDERS || [];
  const fallback = providers.filter((item) => item.defaultOn).map((item) => item.id);
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!Array.isArray(stored)) return fallback;
    let known = null;
    try {
      known = JSON.parse(localStorage.getItem(KNOWN_KEY) || "null");
    } catch {
      known = null;
    }
    // Older preferences without a known list still represent the user's choices.
    const knownSet = new Set(Array.isArray(known) ? known : providers.map((provider) => provider.id));
    const merged = [...stored];
    const newProviders = providers.filter((provider) => !knownSet.has(provider.id));
    for (const provider of newProviders) {
      if (provider.defaultOn && !merged.includes(provider.id)) merged.push(provider.id);
    }
    if (!Array.isArray(known) || newProviders.length) saveServices(merged);
    return merged;
  } catch {
    return fallback;
  }
}

function saveServices(ids) {
  const providers = window.KIJKWAAR_PROVIDERS || [];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  localStorage.setItem(KNOWN_KEY, JSON.stringify(providers.map((provider) => provider.id)));
}

function selectedProvider(id, selected) {
  if (selected.has(id)) return id;
  if (id === "streamz" && selected.has("streamzplus")) return "streamzplus";
  return null;
}

function matchesFilter(ids, selected) {
  return !ids.length || ids.some((id) => selectedProvider(id, selected));
}

function providerLabels(ids, selected) {
  const visible = new Set(ids.map((id) => selectedProvider(id, selected)).filter(Boolean));
  return [...visible].map((id) => PROVIDER_NAMES.get(id) || id).join(" · ");
}

function setupTonight() {
  const rail = document.getElementById("vanavond-rail");
  const poolNode = document.getElementById("vanavond-pool");
  if (!rail || !poolNode) return;
  let pool = [];
  try {
    pool = JSON.parse(poolNode.textContent || "[]");
  } catch {
    return;
  }
  const picked = [];
  for (const channel of pool) {
    if (!channel.programs?.length) continue;
    for (const program of channel.programs) picked.push({ ...program, channel: channel.name });
  }
  if (!picked.length) return;
  const base = window.KIJKWAAR_BASE || "";
  rail.innerHTML = picked
    .map((title) => {
      const image = title.image
        ? `<img src="${escapeHtml(title.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(title.title)}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`
        : `<div class="poster-fallback">${escapeHtml(title.title)}</div>`;
      return `<article class="card" data-providers="${escapeHtml((title.providers || []).join(","))}" data-type="${escapeHtml(title.type || "series")}">
        <a href="${base}titel/${escapeHtml(title.slug)}.html">
          ${image}
          <h3>${escapeHtml(title.title)}</h3>
          <p data-provider-labels data-tv-meta="${escapeHtml(title.meta || title.channel)}">${escapeHtml(title.meta || title.channel)}</p>
        </a>
      </article>`;
    })
    .join("");

  const hero = document.querySelector(".hero");
  const primeHeroes = picked.filter((title) => title.image && ["VRT 1", "VTM", "Play4"].includes(title.channel));
  const heroPick = primeHeroes[Math.floor(Math.random() * primeHeroes.length)] || picked.find((title) => title.image);
  if (hero && heroPick) {
    const media = hero.querySelector(".hero-media");
    const kicker = hero.querySelector(".kicker");
    const heading = hero.querySelector("h1");
    const copy = hero.querySelector(".hero-copy p:not(.kicker)");
    const watch = hero.querySelector(".hero-actions .btn");
    if (media) {
      media.innerHTML = `<img src="${escapeHtml(heroPick.image)}" alt="" referrerpolicy="no-referrer" data-fallback="${escapeHtml(heroPick.title)}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`;
    }
    if (kicker) kicker.textContent = `Vanavond op ${heroPick.channel}`;
    if (heading) heading.textContent = heroPick.title;
    if (copy) copy.textContent = heroPick.synopsis || "Bekijk waar deze titel te zien is.";
    if (watch) watch.setAttribute("href", `${base}titel/${heroPick.slug}.html`);
    hero.setAttribute("data-providers", (heroPick.providers || []).join(","));
  }
}

const HIDDEN_CHANNELS_KEY = "kijkwaar.kanalen.verborgen";

function hiddenChannels() {
  try {
    const stored = JSON.parse(localStorage.getItem(HIDDEN_CHANNELS_KEY) || "[]");
    return new Set(Array.isArray(stored) ? stored : []);
  } catch {
    return new Set();
  }
}

function saveHiddenChannels(channels) {
  localStorage.setItem(HIDDEN_CHANNELS_KEY, JSON.stringify([...channels]));
}

function cardShown(card) {
  return !card.classList.contains("is-hidden") && !card.classList.contains("is-filtered") && !card.classList.contains("is-channel-hidden") && !card.classList.contains("is-genre-hidden");
}

function applyHiddenChannels() {
  const hidden = hiddenChannels();
  const onChannelPage = location.pathname.includes("/kanaal/");
  document.querySelectorAll("article.card[data-channel]").forEach((card) => {
    const type = card.getAttribute("data-type") || "";
    const channel = card.getAttribute("data-channel") || "";
    const hideable = type === "youtube" || type === "short";
    card.classList.toggle("is-channel-hidden", hideable && !onChannelPage && hidden.has(channel));
  });
  document.querySelectorAll(".channel-rail").forEach((rail) => {
    const cards = [...rail.querySelectorAll(".channel-card")];
    cards.sort((a, b) => Number(hidden.has(a.getAttribute("data-channel") || "")) - Number(hidden.has(b.getAttribute("data-channel") || "")));
    cards.forEach((card) => {
      card.classList.toggle("is-channel-muted", hidden.has(card.getAttribute("data-channel") || ""));
      rail.append(card);
    });
  });
  document.querySelectorAll(".kanaal-verberg").forEach((button) => {
    const channel = button.getAttribute("data-channel") || "";
    const isHidden = hidden.has(channel);
    button.textContent = isHidden ? "Toon kanaal" : "Verberg kanaal";
    button.setAttribute("aria-pressed", String(isHidden));
  });
}

function setupHiddenChannels() {
  document.querySelectorAll(".kanaal-verberg").forEach((button) => {
    button.addEventListener("click", () => {
      const channel = button.getAttribute("data-channel") || "";
      if (!channel) return;
      const hidden = hiddenChannels();
      if (hidden.has(channel)) hidden.delete(channel);
      else hidden.add(channel);
      saveHiddenChannels(hidden);
      applyHiddenChannels();
      applyFilter();
    });
  });
  applyHiddenChannels();
}

function currentView() {
  return document.querySelector('.view-toggle[aria-pressed="true"]')?.dataset.view || "";
}

function applyView(view = currentView()) {
  const toggles = [...document.querySelectorAll(".view-toggle")];
  if (!toggles.length) return;
  document.getElementById("inhoud")?.classList.remove("is-view-search");
  toggles.forEach((toggle) => toggle.setAttribute("aria-pressed", String(toggle.dataset.view === view)));
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.getAttribute("data-view-panel") !== view;
  });
}

function showSearchPanels() {
  document.getElementById("inhoud")?.classList.add("is-view-search");
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = false;
  });
}

function setupViewToggles() {
  const toggles = [...document.querySelectorAll(".view-toggle")];
  if (!toggles.length || toggles[0].dataset.bound === "true") {
    applyView();
    return;
  }
  toggles.forEach((toggle) => {
    toggle.dataset.bound = "true";
    toggle.addEventListener("click", () => applyView(toggle.dataset.view));
  });
  const pageSearch = document.getElementById("paginazoek");
  pageSearch?.addEventListener("input", () => {
    if (!pageSearch.value.trim()) {
      applyView();
      return;
    }
    showSearchPanels();
  });
  applyView();
}

function searchWords(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function matchesSearch(haystack, query) {
  const needles = searchWords(query);
  if (!needles.length) return true;
  const words = searchWords(haystack);
  return needles.every((needle) =>
    words.some((word) => word === needle || word.startsWith(needle)),
  );
}

function applyFilter() {
  const selected = new Set(loadServices());
  document.querySelectorAll("[data-providers]").forEach((node) => {
    if (node.classList.contains("title-page")) return;
    const ids = (node.getAttribute("data-providers") || "").split(",").filter(Boolean);
    const visible = matchesFilter(ids, selected);
    node.classList.toggle("is-hidden", !visible);
    if (!visible || !node.classList.contains("card")) return;
    const meta = node.querySelector("[data-provider-labels]");
    if (meta) {
      const label = (selected.has("tv") && meta.dataset.tvMeta) || providerLabels(ids, selected);
      if (meta.textContent !== label) meta.textContent = label;
    }
  });
  document.querySelectorAll(".row, .channel-block, .content-block, .channel-group, .view-panel").forEach((row) => {
    const cards = [...row.querySelectorAll("article.card, .channel-card")];
    const any = cards.some(cardShown);
    row.classList.toggle("is-hidden", cards.length > 0 && !any);
    const count = row.querySelector(":scope > .row-head span");
    if (count && cards.length) count.textContent = String(cards.filter(cardShown).length);
  });
  const main = document.getElementById("inhoud");
  if (!main) return;
  const cards = [...main.querySelectorAll("article.card, .channel-card")];
  const blocked = cards.length > 0 && !cards.some(cardShown);
  let note = document.getElementById("filter-leeg");
  if (blocked) {
    if (!note) {
      note = document.createElement("p");
      note.id = "filter-leeg";
      note.className = "empty";
      main.append(note);
    }
    const base = window.KIJKWAAR_BASE || "";
    note.hidden = false;
    const genre = document.querySelector('.genre-filter[aria-pressed="true"]')?.dataset.genre || "";
    const timeCategory = genre === "recent-toegevoegd" || genre === "recent-uitgebracht";
    note.innerHTML = genre
      ? timeCategory
        ? `Geen titels in deze categorie met je huidige diensten. Kies Alles of pas <a href="${base}diensten.html">Mijn diensten</a> aan.`
        : `Geen titels in dit genre met je huidige diensten. Kies een ander genre of pas <a href="${base}diensten.html">Mijn diensten</a> aan.`
      : `Niets zichtbaar met je huidige diensten. Pas ze aan bij <a href="${base}diensten.html">Mijn diensten</a>.`;
  } else if (note) {
    note.hidden = true;
  }
  const titlePage = main.querySelector(".title-page");
  if (!titlePage) return;
  const watchItems = [...titlePage.querySelectorAll(".watch-list li")];
  const streamz = watchItems.find((item) => item.dataset.providers === "streamz");
  const streamzButton = streamz?.querySelector(".watch-btn");
  const streamzLabel = streamzButton?.querySelector("span");
  if (streamzLabel) {
    const id = selectedProvider("streamz", selected);
    const inherited = id === "streamzplus";
    if (inherited && watchItems.some((item) => item.dataset.providers === id)) streamz.classList.add("is-hidden");
    const label = `Kijken op ${PROVIDER_NAMES.get(inherited ? id : "streamz") || "Streamz"}`;
    streamzLabel.textContent = label;
    streamzButton.setAttribute("aria-label", `${label}, opent in een nieuw tabblad`);
  }
  const watchVisible = watchItems.some((item) => !item.classList.contains("is-hidden"));
  let titleNote = document.getElementById("titel-filter");
  if (watchItems.length && !watchVisible) {
    if (!titleNote) {
      titleNote = document.createElement("p");
      titleNote.id = "titel-filter";
      titleNote.className = "title-filter";
      titlePage.querySelector(".watch-list")?.after(titleNote);
    }
    const base = window.KIJKWAAR_BASE || "";
    titleNote.hidden = false;
    titleNote.innerHTML = `Geen kijk- of luisterlink bij je gekozen diensten. Pas je keuzes aan bij <a href="${base}diensten.html">Mijn diensten</a>.`;
  } else if (titleNote) {
    titleNote.hidden = true;
  }
}

function setupServicesForm() {
  const form = document.getElementById("diensten-form");
  if (!form) return;
  const selected = new Set(loadServices());
  form.querySelectorAll('input[name="dienst"]').forEach((input) => {
    if (!input.disabled) input.checked = selected.has(input.value);
    input.addEventListener("change", () => {
      const ids = [...form.querySelectorAll('input[name="dienst"]:checked')].map((item) => item.value);
      saveServices(ids);
      applyFilter();
    });
  });
}

function resultMeta(title, selected) {
  if (title.type === "youtube" || title.type === "short") {
    return [title.channel, formatDate(title.publishedAt)].filter(Boolean).join(" · ");
  }
  if (title.type === "podcast") {
    const focus = title.guest || (title.topic && title.topic !== title.title ? title.topic : "");
    return [title.showTitle, focus, formatDate(title.publishedAt)].filter(Boolean).join(" · ");
  }
  return providerLabels(title.providers || [], selected);
}

function resultCard(title, base, selected) {
  const providers = (title.providers || []).join(",");
  const image = title.image
    ? `<img src="${escapeHtml(title.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(title.title)}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`
    : `<div class="poster-fallback">${escapeHtml(title.title)}</div>`;
  const price = homePriceBadge(title);
  const media = price ? `<span class="poster-wrap">${image}${price}</span>` : image;
  return `<article class="card" data-providers="${escapeHtml(providers)}" data-type="${escapeHtml(title.type || "")}">
    <a href="${base}titel/${escapeHtml(title.slug)}.html">
      ${media}
      <h3>${escapeHtml(title.title)}</h3>
      <p${title.type === "film" || title.type === "series" ? " data-provider-labels" : ""}>${escapeHtml(resultMeta(title, selected))}</p>
    </a>
  </article>`;
}

function homePriceBadge(title) {
  const filmsPage = /(?:^|\/)films\.html$/.test(location.pathname);
  if (!document.getElementById("home-inhoud") && !filmsPage) return "";
  return priceBadgeHtml(title);
}

function priceBadgeHtml(title) {
  if (title.isFree || !Number.isFinite(Number(title.price)) || Number(title.price) <= 0) return "";
  const label = new Intl.NumberFormat("nl-BE", { style: "currency", currency: "EUR" }).format(Number(title.price));
  return `<span class="price-badge">${escapeHtml(label)}</span>`;
}

function catalogCardHtml(title, base, showPrice) {
  const providers = (title.providers || []).join(",");
  const image = title.image
    ? `<img src="${escapeHtml(title.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(String(title.title || "").slice(0, 42))}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`
    : `<div class="poster-fallback">${escapeHtml(String(title.title || "").slice(0, 42))}</div>`;
  const price = showPrice ? priceBadgeHtml(title) : "";
  const media = price ? `<span class="poster-wrap">${image}${price}</span>` : image;
  const showProviders = title.type === "film" || title.type === "series";
  const released = title.releaseDate ? ` data-release-date="${escapeHtml(title.releaseDate)}"` : "";
  const added = title.addedAt ? ` data-added-at="${escapeHtml(title.addedAt)}"` : "";
  return `<article class="card" data-providers="${escapeHtml(providers)}" data-type="${escapeHtml(title.type || "")}" data-genres="${escapeHtml((title.genres || []).join(","))}"${added}${released} data-channel="${escapeHtml(title.channel || "")}" data-search="${escapeHtml(title.search || "")}">
    <a href="${base}titel/${escapeHtml(title.slug)}.html">
      ${media}
      <h3>${escapeHtml(title.title)}</h3>
      <p${showProviders ? " data-provider-labels" : ""}${title.tvMeta ? ` data-tv-meta="${escapeHtml(title.tvMeta)}"` : ""}>${escapeHtml(title.meta || "")}</p>
    </a>
  </article>`;
}

async function setupCatalogPages() {
  const grid = document.querySelector("[data-catalog]");
  if (!grid) return;
  const laden = document.getElementById("catalog-laden");
  const base = window.KIJKWAAR_BASE || "";
  const name = grid.getAttribute("data-catalog") || "";
  const showPrice = grid.getAttribute("data-show-price") === "1";
  try {
    const response = await fetch(`${base}${name}.json`);
    if (!response.ok) throw new Error("catalogus ontbreekt");
    const items = await response.json();
    const selected = new Set(loadServices());
    const visible = (Array.isArray(items) ? items : []).filter((title) => matchesFilter(title.providers || [], selected));
    grid.innerHTML = visible.map((title) => catalogCardHtml(title, base, showPrice)).join("");
    grid.hidden = false;
    if (laden) laden.dataset.ready = "1";
  } catch {
    grid.innerHTML = "";
    grid.hidden = true;
    if (laden) {
      laden.hidden = false;
      laden.dataset.ready = "0";
      laden.textContent = "De lijst kon niet geladen worden. Probeer de pagina opnieuw.";
    }
  }
}

function revealCatalogPage() {
  document.documentElement.classList.add("filter-klaar");
  const laden = document.getElementById("catalog-laden");
  if (laden?.dataset.ready === "1") laden.hidden = true;
}

function setupSearchToggle() {
  const wraps = [...document.querySelectorAll(".zoek-wrap")];
  if (!wraps.length) return;
  const setOpen = (wrap, open) => {
    const button = wrap.querySelector(".zoek-knop");
    const field = wrap.querySelector(".search-input");
    wrap.classList.toggle("is-open", open);
    button?.setAttribute("aria-expanded", String(open));
    if (field) field.tabIndex = open ? 0 : -1;
    if (open) {
      wraps.filter((other) => other !== wrap).forEach((other) => setOpen(other, false));
      field?.focus();
    }
  };
  for (const wrap of wraps) {
    const button = wrap.querySelector(".zoek-knop");
    setOpen(wrap, wrap.classList.contains("is-open"));
    button?.addEventListener("click", () => setOpen(wrap, !wrap.classList.contains("is-open")));
  }
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const open = wraps.find((wrap) => wrap.classList.contains("is-open"));
    if (!open) return;
    setOpen(open, false);
    open.querySelector(".zoek-knop")?.focus();
  });
}

async function setupSearch() {
  const header = document.getElementById("zoekveld");
  if (header) await setupCatalogSearch(header);
  const page = document.getElementById("paginazoek");
  if (!page) return;
  const render = () => {
    const q = page.value.trim().toLowerCase();
    const nodes = document.querySelectorAll("#inhoud article.card, #inhoud .channel-card, #inhoud .section-index li");
    nodes.forEach((node) => {
      const hay = node.getAttribute("data-search") || node.textContent || "";
      node.classList.toggle("is-filtered", Boolean(q) && !matchesSearch(hay, q));
    });
    applyFilter();
  };
  page.addEventListener("input", render);
  page.addEventListener("search", render);
}

async function setupCatalogSearch(field) {
  let target = document.getElementById("zoekresultaten");
  const main = document.getElementById("inhoud");
  if (!target && main) {
    target = document.createElement("div");
    target.id = "zoekresultaten";
    target.className = "grid grid-mixed";
    target.hidden = true;
    main.prepend(target);
  }
  if (!target) return;
  const home = document.getElementById("home-inhoud");
  const hero = document.querySelector(".hero");
  const base = window.KIJKWAAR_BASE || "";
  let catalogPromise = null;
  const loadCatalog = () => {
    if (!catalogPromise) catalogPromise = fetch(`${base}catalog.json`).then((response) => response.json());
    return catalogPromise;
  };
  const render = async () => {
    const q = field.value.trim().toLowerCase();
    const selected = new Set(loadServices());
    if (home) home.hidden = Boolean(q);
    if (hero) hero.hidden = Boolean(q);
    if (main) {
      [...main.children].forEach((node) => {
        if (node.id === "zoekresultaten" || node === home) return;
        if (!q && node.id === "catalog-laden") {
          node.hidden = node.dataset.ready === "1";
          return;
        }
        node.hidden = Boolean(q);
      });
    }
    if (!q) applyView();
    if (!q) {
      target.hidden = true;
      target.innerHTML = "";
      return;
    }
    target.hidden = false;
    target.innerHTML = `<p class="empty">Zoeken…</p>`;
    const data = await loadCatalog();
    if (field.value.trim().toLowerCase() !== q) return;
    const hits = (data.titles || [])
      .filter((title) => matchesSearch([title.title, title.showTitle, title.guest, title.topic, title.channel].filter(Boolean).join(" "), q))
      .filter((title) => matchesFilter(title.providers || [], selected));
    const showHits = selected.has("podcast") ? (data.podcastShows || []).filter((show) =>
      matchesSearch(`${show.name} ${show.publisher || ""} ${show.latestTitle || ""}`, q),
    ) : [];
    const cards = [
      ...showHits.map((show) => {
        const image = show.image
          ? `<img src="${escapeHtml(show.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(show.name)}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`
          : `<div class="poster-fallback">${escapeHtml(show.name)}</div>`;
        return `<article class="channel-card" data-providers="podcast" data-type="channel">
          <a href="${base}podcast/${escapeHtml(show.slug)}.html">${image}<h3>${escapeHtml(show.name)}</h3><p>${escapeHtml(show.cadence?.label || "Podcast")}</p></a>
        </article>`;
      }),
      ...hits.map((title) => resultCard(title, base, selected)),
    ];
    target.className = "grid grid-mixed";
    target.innerHTML = cards.join("") || `<p class="empty">Geen titel gevonden. Probeer een andere zoekterm of zet extra diensten aan.</p>`;
  };
  field.addEventListener("input", render);
  render();
}

async function startSite() {
  setupTonight();
  setupTitlePoster();
  setupServicesForm();
  setupHiddenChannels();
  setupViewToggles();
  await setupCatalogPages();
  setupGenreFilter();
  applyFilter();
  revealCatalogPage();
  setupSearchToggle();
  setupSearch();
  setupInstall();
}

startSite();

window.addEventListener("pageshow", async (event) => {
  if (!event.persisted) return;
  await setupCatalogPages();
  rememberCatalogOrder();
  applyGenreFilter(document.querySelector('.genre-filter[aria-pressed="true"]')?.dataset.genre || "");
  applyFilter();
  revealCatalogPage();
  const selected = new Set(loadServices());
  document.querySelectorAll('#diensten-form input[name="dienst"]:enabled').forEach((input) => {
    input.checked = selected.has(input.value);
  });
  const search = document.getElementById("zoekveld");
  if (search?.value.trim()) search.dispatchEvent(new Event("input"));
});

function catalogGrids() {
  return [...document.querySelectorAll("#inhoud .grid")].filter((grid) => grid.querySelector("article.card[data-genres]"));
}

function catalogCards(grid) {
  return [...grid.children].filter((node) => node.matches("article.card[data-genres]"));
}

function rememberCatalogOrder() {
  for (const grid of catalogGrids()) {
    catalogCards(grid).forEach((card, index) => {
      if (!card.dataset.catalogOrder) card.dataset.catalogOrder = String(index);
    });
  }
}

const RECENT_LIMIT = 50;

function cardTitle(card) {
  return card.querySelector("h3")?.textContent || "";
}

function recentCatalogCards(cards, genre) {
  const attr = genre === "recent-toegevoegd" ? "data-added-at" : "data-release-date";
  return cards
    .filter((card) => card.getAttribute(attr))
    .sort((a, b) => {
      const byDate = String(b.getAttribute(attr) || "").localeCompare(String(a.getAttribute(attr) || ""));
      if (byDate) return byDate;
      return cardTitle(a).localeCompare(cardTitle(b), "nl");
    })
    .slice(0, RECENT_LIMIT);
}

function orderCatalogGrid(genre) {
  for (const grid of catalogGrids()) {
    const cards = catalogCards(grid);
    cards.sort((a, b) => {
      if (genre === "recent-toegevoegd" || genre === "recent-uitgebracht") {
        const attr = genre === "recent-toegevoegd" ? "data-added-at" : "data-release-date";
        const byDate = String(b.getAttribute(attr) || "").localeCompare(String(a.getAttribute(attr) || ""));
        if (byDate) return byDate;
        const byTitle = cardTitle(a).localeCompare(cardTitle(b), "nl");
        if (byTitle) return byTitle;
      }
      return Number(a.dataset.catalogOrder || 0) - Number(b.dataset.catalogOrder || 0);
    });
    cards.forEach((card) => grid.append(card));
  }
}

function applyGenreFilter(genre) {
  const buttons = [...document.querySelectorAll(".genre-filter")];
  buttons.forEach((button) => button.setAttribute("aria-pressed", String((button.dataset.genre || "") === genre)));
  const cards = [...document.querySelectorAll("article.card[data-genres]")];
  const recent = genre === "recent-toegevoegd" || genre === "recent-uitgebracht" ? new Set(recentCatalogCards(cards, genre)) : null;
  cards.forEach((card) => {
    const genres = (card.getAttribute("data-genres") || "").split(",").filter(Boolean);
    const matches = !genre || (recent ? recent.has(card) : genres.includes(genre));
    card.classList.toggle("is-genre-hidden", !matches);
  });
  orderCatalogGrid(genre);
  const url = new URL(location.href);
  if (genre) url.searchParams.set("genre", genre);
  else url.searchParams.delete("genre");
  history.replaceState(null, "", url);
  buttons.find((button) => (button.dataset.genre || "") === genre)?.scrollIntoView({ inline: "nearest", block: "nearest" });
  applyFilter();
}

function setupGenreFilter() {
  const buttons = [...document.querySelectorAll(".genre-filter")];
  if (!buttons.length) return;
  rememberCatalogOrder();
  const requested = new URLSearchParams(location.search).get("genre") || "";
  const start = buttons.some((button) => button.dataset.genre === requested) ? requested : "";
  if (buttons[0].dataset.bound !== "true") {
    buttons.forEach((button) => {
      button.dataset.bound = "true";
      button.addEventListener("click", () => applyGenreFilter(button.dataset.genre || ""));
    });
  }
  applyGenreFilter(start);
}

function setupInstall() {
  if (!("serviceWorker" in navigator)) return;
  const base = window.KIJKWAAR_BASE || "";
  navigator.serviceWorker.register(`${base}sw.js`).catch(() => {});
}

const STORAGE_KEY = "kijkwaar.diensten";
const KNOWN_KEY = "kijkwaar.diensten.bekend";

window.kijkwaarFallback = function kijkwaarFallback(img) {
  const fallback = document.createElement("div");
  fallback.className = "poster-fallback";
  fallback.textContent = img.getAttribute("data-fallback") || "";
  img.replaceWith(fallback);
};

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
    const knownSet = new Set(Array.isArray(known) ? known : []);
    const firstMigration = !Array.isArray(known);
    const merged = [...stored];
    let changed = firstMigration;
    for (const provider of providers) {
      const unseen = firstMigration || !knownSet.has(provider.id);
      if (unseen && provider.defaultOn && !merged.includes(provider.id)) {
        merged.push(provider.id);
        changed = true;
      }
    }
    if (changed || providers.some((provider) => !knownSet.has(provider.id))) saveServices(merged);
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

function matchesFilter(ids, selected) {
  if (!ids.length) return true;
  return ids.some((id) => selected.has(id));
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
    if (channel.tier !== "prime" && Math.random() > (channel.weight || 0)) continue;
    const program = channel.programs[Math.floor(Math.random() * channel.programs.length)];
    picked.push({ ...program, channel: channel.name });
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
          <p>${escapeHtml(title.meta || title.channel)}</p>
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

function cardShown(card) {
  return !card.classList.contains("is-hidden") && !card.classList.contains("is-filtered");
}

function applyFilter() {
  const selected = new Set(loadServices());
  document.querySelectorAll("[data-providers]").forEach((node) => {
    if (node.classList.contains("title-page")) return;
    const ids = (node.getAttribute("data-providers") || "").split(",").filter(Boolean);
    node.classList.toggle("is-hidden", !matchesFilter(ids, selected));
  });
  document.querySelectorAll(".row, .channel-block, .content-block, .channel-group").forEach((row) => {
    const cards = [...row.querySelectorAll(".card, .channel-card")];
    const any = cards.some(cardShown);
    row.classList.toggle("is-hidden", cards.length > 0 && !any);
    const count = row.querySelector(":scope > .row-head span");
    if (count && cards.length) count.textContent = String(cards.filter(cardShown).length);
  });
  const main = document.getElementById("inhoud");
  if (!main) return;
  const cards = [...main.querySelectorAll(".card, .channel-card")];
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
    note.innerHTML = `Niets zichtbaar met je huidige diensten. Pas ze aan bij <a href="${base}diensten.html">Mijn diensten</a>.`;
  } else if (note) {
    note.hidden = true;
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

function resultMeta(title) {
  if (title.type === "youtube" || title.type === "short") {
    return [title.channel, formatDate(title.publishedAt)].filter(Boolean).join(" · ");
  }
  if (title.type === "podcast") {
    const focus = title.guest || (title.topic && title.topic !== title.title ? title.topic : "");
    return [title.showTitle, focus, formatDate(title.publishedAt)].filter(Boolean).join(" · ");
  }
  return (title.providers || []).join(" · ");
}

function resultCard(title, base) {
  const providers = (title.providers || []).join(",");
  const image = title.image
    ? `<img src="${escapeHtml(title.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(title.title)}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`
    : `<div class="poster-fallback">${escapeHtml(title.title)}</div>`;
  return `<article class="card" data-providers="${escapeHtml(providers)}" data-type="${escapeHtml(title.type || "")}">
    <a href="${base}titel/${escapeHtml(title.slug)}.html">
      ${image}
      <h3>${escapeHtml(title.title)}</h3>
      <p>${escapeHtml(resultMeta(title))}</p>
    </a>
  </article>`;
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
    const nodes = document.querySelectorAll("#inhoud .card, #inhoud .channel-card, #inhoud .section-index li");
    nodes.forEach((node) => {
      const hay = (node.getAttribute("data-search") || node.textContent || "").toLowerCase();
      node.classList.toggle("is-filtered", Boolean(q) && !hay.includes(q));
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
  const response = await fetch(`${base}catalog.json`);
  const data = await response.json();
  const render = () => {
    const q = field.value.trim().toLowerCase();
    const selected = new Set(loadServices());
    if (home) home.hidden = Boolean(q);
    if (hero) hero.hidden = Boolean(q);
    if (main) {
      [...main.children].forEach((node) => {
        if (node.id !== "zoekresultaten" && node !== home) node.hidden = Boolean(q);
      });
    }
    if (!q) {
      target.hidden = true;
      target.innerHTML = "";
      return;
    }
    target.hidden = false;
    const hits = (data.titles || [])
      .filter((title) => [title.title, title.showTitle, title.guest, title.topic, title.channel].some((value) => String(value || "").toLowerCase().includes(q)))
      .filter((title) => matchesFilter(title.providers || [], selected));
    const showHits = (data.podcastShows || []).filter((show) =>
      `${show.name} ${show.publisher || ""} ${show.latestTitle || ""}`.toLowerCase().includes(q),
    );
    const cards = [
      ...showHits.map((show) => {
        const image = show.image
          ? `<img src="${escapeHtml(show.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${escapeHtml(show.name)}" onerror="window.kijkwaarFallback&&window.kijkwaarFallback(this)">`
          : `<div class="poster-fallback">${escapeHtml(show.name)}</div>`;
        return `<article class="channel-card" data-providers="podcast" data-type="channel">
          <a href="${base}podcast/${escapeHtml(show.slug)}.html">${image}<h3>${escapeHtml(show.name)}</h3><p>${escapeHtml(show.cadence?.label || "Podcast")}</p></a>
        </article>`;
      }),
      ...hits.map((title) => resultCard(title, base)),
    ];
    target.className = "grid grid-mixed";
    target.innerHTML = cards.join("") || `<p class="empty">Geen titel gevonden. Probeer een andere zoekterm of zet extra diensten aan.</p>`;
  };
  field.addEventListener("input", render);
  render();
}

setupTonight();
setupServicesForm();
applyFilter();
setupSearchToggle();
setupSearch();

const FILM_HINTS = [
  "film",
  "movie",
  "cinema",
  "bioscoop",
];

const DOCU_HINTS = ["docu", "documentaire", "documentary"];
const KIDS_HINTS = ["ketnet", "kids", "plop", "k3", "bumba", "samson", "nijntje", "paw patrol"];
const REALITY_HINTS = ["reality", "love island", "temptation", "expeditie", "boer zkt", "blind getrouwd"];
const CRIME_HINTS = ["true crime", "moord", "crime", "vermist"];
const SPORT_HINTS = ["sport", "voetbal", "wieler", "darts", "formule 1", "sporza"];
const NEWS_HINTS = ["nieuws", "journaal", "terzake", "duiding", "nieuwsuitzending", "telefacts"];

export function guessType(title, hints = []) {
  const hay = `${title} ${hints.join(" ")}`.toLowerCase();
  if (hints.includes("film") || hints.includes("films")) return "film";
  if (FILM_HINTS.some((hint) => hay.includes(hint)) && !hay.includes("film club")) return "film";
  return "series";
}

export function guessGenres(title, extra = []) {
  const hay = `${title} ${extra.join(" ")}`.toLowerCase();
  const genres = new Set(extra.map((item) => item.toLowerCase()));
  if (DOCU_HINTS.some((hint) => hay.includes(hint))) genres.add("documentaire");
  if (KIDS_HINTS.some((hint) => hay.includes(hint))) genres.add("kinderen");
  if (REALITY_HINTS.some((hint) => hay.includes(hint))) genres.add("reality");
  if (CRIME_HINTS.some((hint) => hay.includes(hint))) genres.add("true-crime");
  if (SPORT_HINTS.some((hint) => hay.includes(hint))) genres.add("sport");
  if (NEWS_HINTS.some((hint) => hay.includes(hint))) genres.add("nieuws");
  if (hay.includes("comedy") || hay.includes("komedie")) genres.add("komedie");
  return [...genres];
}

export function episodeNumberFromTitle(title = "") {
  const match = String(title).match(/(?:aflevering|aflevering|episode|ep\.?|s\d+e|#)\s*(\d{1,4})/i);
  return match ? Number(match[1]) : null;
}

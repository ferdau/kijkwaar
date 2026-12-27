import { guessGenres } from "./classify.js";

export const GENRE_LABELS = {
  actie: "Actie",
  avontuur: "Avontuur",
  animatie: "Animatie",
  komedie: "Komedie",
  misdaad: "Misdaad",
  documentaire: "Documentaire",
  drama: "Drama",
  familie: "Familie",
  fantasie: "Fantasie",
  geschiedenis: "Geschiedenis",
  horror: "Horror",
  muziek: "Muziek",
  mysterie: "Mysterie",
  romantiek: "Romantiek",
  sciencefiction: "Sciencefiction",
  thriller: "Thriller",
  oorlog: "Oorlog",
  western: "Western",
  kinderen: "Kinderen",
  reality: "Reality",
  nieuws: "Nieuws",
  soap: "Soap",
  talkshow: "Talkshow",
  sport: "Sport",
};

const HINT_GENRES = new Set(["kinderen", "documentaire", "reality", "soap", "talkshow", "sport", "muziek"]);

const LOCAL_GENRES = {
  avontuur: "avontuur",
  docu: "documentaire",
  documentaire: "documentaire",
  drama: "drama",
  dramaserie: "drama",
  entertainment: "",
  humor: "komedie",
  "kinderen en jongeren": "kinderen",
  "nieuws en actua": "nieuws",
  "voor-kinderen": "kinderen",
  "nieuws-en-actua": "nieuws",
  "wetenschap-en-natuur": "documentaire",
  talkshow: "talkshow",
  talkshows: "talkshow",
  kinderen: "kinderen",
  kids: "kinderen",
  ketnet: "kinderen",
  koken: "",
  komedie: "komedie",
  misdaad: "misdaad",
  misdaaddrama: "misdaad",
  muziek: "muziek",
  nieuws: "nieuws",
  reality: "reality",
  soap: "soap",
  spelprogramma: "",
  sport: "sport",
  "true-crime": "misdaad",
};

export function catalogGenres(genres = []) {
  return unique(
    genres
      .map((genre) => {
        const key = String(genre || "").toLowerCase();
        if (GENRE_LABELS[key]) return key;
        return LOCAL_GENRES[key] || "";
      })
      .filter(Boolean),
  );
}

export async function enrichGenres(titles) {
  for (const title of titles) {
    if (title.type !== "film" && title.type !== "series") continue;
    title.genres = catalogGenres(unique([...(title.genres || []), ...localGenres(title)]));
  }
  return titles;
}

function localGenres(title) {
  const guessed = catalogGenres(guessGenres(title.title, title.channel ? [title.channel] : []));
  const hinted = catalogGenres(title.genres).filter((genre) => HINT_GENRES.has(genre));
  return unique([...guessed, ...hinted]);
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

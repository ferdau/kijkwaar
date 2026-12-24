# Meewerken aan KijkWaar

Fijn dat je wil helpen. KijkWaar is een gids: we tonen waar iets te kijken is, we hosten geen video.

Lees eerst de [README](README.md) voor installatie, bronnen en grenzen. Merkregels staan in [BRAND.md](BRAND.md).

## Snel starten

```bash
git clone https://github.com/ferdau/kijkwaar.git kijkwaar
cd kijkwaar
cp .env.example .env
npm run daily
npm run serve
```

Node.js 20+ is verplicht. Chrome is nodig voor VRT MAX, VTM GO en Streamz.

Zet nooit een TMDB-sleutel, `.env` of andere geheimen in een commit, issue of screenshot.

## Wat we graag binnenkrijgen

- Een ontbrekende afbeelding, verkeerde dienst of kapotte link
- Een YouTube-kanaal of podcast die in Vlaanderen ontbreekt
- Betere matching van titels, bijvoorbeeld `F.C.` tegenover `FC`
- Duidelijkere teksten op de site
- Een bron die stabieler wordt zonder login of interne API

## Wat we niet aanvaarden

- Inloggen op Netflix, Streamz, VRT MAX of een andere dienst om meer titels te krijgen
- Interne of niet-publieke API's, tokens uit apps, of omzeilen van een betaalmuur
- Video downloaden, streamen of proxy'en
- Scrapers die een site zo hard raken dat het misbruik wordt
- Sleutels, cookies of persoonlijke paden in de repo

VRT vraagt schriftelijke toestemming voor hun interne API's. Voor VRT MAX blijven we bij de publieke pagina's.

## Een YouTube-kanaal toevoegen

1. Open het kanaal op YouTube. De handle staat in de URL, bijvoorbeeld `@stubru`.
2. Voeg in `config/sources.json` onder `youtube` één regel toe:

```json
{ "name": "Studio Brussel", "handle": "stubru" }
```

3. Open een pull request met alleen die wijziging.

De ingest zoekt het channel-id zelf op via de publieke kanaalpagina en leest daarna de RSS-feed. Er is geen YouTube API-sleutel nodig. `id` en `channelId` mogen, maar zijn niet verplicht. Lokaal controleren kan met `npm run daily`, daarna `/online.html` en `/shorts.html`.

## Een podcast toevoegen

1. Zoek de publieke RSS-feed.
2. Zet id, naam, publisher en feed in `config/sources.json` onder `podcasts`.
3. Draai `npm run daily` en controleer `/podcasts.html`. Kijk of het ritme klopt, bijvoorbeeld wekelijks of maandelijks. Een reeks zonder nieuwe aflevering in ongeveer drie maanden hoort bij “Al even niet meer actief”.

De Apple-charts voor België, inclusief comedy, vullen extra Vlaamse reeksen aan. Onafhankelijke makers zonder zendernaam horen in de vaste lijst, of komen binnen via `nl-be` of een Vlaamse plaats in de RSS. Een vaste feed in de config blijft de betrouwbare basis.

## Een sectie of zender

- Rijen staan in `config/sections.json`. Een nieuwe rij heeft ook een tak nodig in `src/sections.js`.
- Tv-zenders staan in `primetimeChannels` in `config/sources.json`. Het `id` moet overeenkomen met de XMLTV-feed.
- Vanavond gebruikt primetime-zenders VRT 1, VTM en Play4. Canvas, Play5 en VTM 2 zijn secundair. Wijzig die groepen in `src/sections.js` als de focus verschuift.

## Code

- ES modules, geen extra npm-packages tenzij het echt nodig is
- Eén collector per bron in `src/collectors/`
- Publieke fetch of RSS eerst; Chrome alleen als de pagina anders leeg blijft
- Geen geheimen in code of docs
- Nederlands in de UI, helder en zonder techtaal

Handige commando's:

```bash
npm run ingest    # alleen catalogus
npm run build     # alleen HTML, catalogus moet al bestaan
npm run daily     # beide
```

Gegenereerde bestanden (`data/catalog.json`, `data/cache/`, `dist/`) blijven lokaal.

## Een wijziging voorstellen

1. Maak een branch.
2. Hou de wijziging klein: één bron, één bug of één sectie.
3. Draai `npm run daily` als je data of HTML raakt.
4. Controleer minstens de homepage, één titelpagina en de pagina die je wijzigde.
5. Beschrijf in de pull request wat er verandert, welke bron je raakt, en hoe je het getest hebt.

In een bugrapport zetten we graag:

- de URL of titel
- welke dienst of zender
- wat je zag en wat je verwachtte
- of Chrome en een TMDB-sleutel aanwezig waren

## TMDB

Als je TMDB gebruikt, vermeld in de UI dat de data van TMDB komt en niet door TMDB goedgekeurd is. Beschikbaarheid kan JustWatch vermelden. Die attributie staat al in de footer; haal ze niet weg zolang TMDB in de ingest zit.

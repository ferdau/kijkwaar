# Meewerken aan KijkWaar

Fijn dat je wil helpen. KijkWaar is een gids: we tonen waar iets te kijken is, we hosten geen video.

Lees eerst de [README](README.md) voor installatie, bronnen en grenzen. Merkregels staan in [BRAND.md](BRAND.md). Bijdragen vallen onder de [AGPL-3.0-or-later](LICENSE). Een [commerciële licentie](COMMERCIAL.md) kan alleen voor code waarvan de auteursrechthebbende de rechten heeft.

## Snel starten

```bash
git clone https://github.com/ferdau/kijkwaar.git kijkwaar
cd kijkwaar
npm run daily
npm run serve
```

Node.js 20+ is verplicht. Chrome is alleen nodig voor ontbrekende VRT-posters. De streamingcatalogi lezen de publieke pagina's van elke dienst, zonder sleutel.

Zet nooit geheimen in een commit, issue of screenshot.

## Wat we graag binnenkrijgen

- Een ontbrekende afbeelding, verkeerde dienst of kapotte link
- Een YouTube-kanaal of podcast die in Vlaanderen ontbreekt
- Betere matching van titels, bijvoorbeeld `F.C.` tegenover `FC`
- Duidelijkere teksten op de site
- Een bron die stabieler wordt zonder login of interne API

## Wat we niet aanvaarden

- Inloggen op Netflix, Streamz, VRT MAX of een andere dienst om meer titels te krijgen
- Tokens uit apps, of omzeilen van een betaalmuur
- Video downloaden, streamen of proxy'en
- Scrapers die een site zo hard raken dat het misbruik wordt
- Sleutels, cookies of persoonlijke paden in de repo

Voor VRT MAX gebruiken we de catalogus-API die de publieke site zelf aanroept, zonder login en zonder streams. Voor VTM GO gebruiken we de publieke sitemap en de titelpagina's, eveneens zonder login en zonder streams. Voor Play gebruiken we de publieke programmalijst, de sitemap en de titelpagina's, zonder login en zonder streams. Streamz, Netflix, Disney+, Prime Video, HBO Max en Apple TV komen eveneens uit hun eigen publieke catalogus. TMDB en JustWatch gebruiken we niet.

## Een YouTube-kanaal toevoegen

1. Open het kanaal op YouTube. De handle staat in de URL, bijvoorbeeld `@stubru`.
2. Voeg in `config/sources.json` onder `youtube` één regel toe:

```json
{ "name": "Studio Brussel", "handle": "stubru" }
```

3. Open een pull request met alleen die wijziging.

De ingest zoekt het channel-id zelf op via de publieke kanaalpagina en leest daarna de RSS-feed. Er is geen YouTube API-sleutel nodig. `id` en `channelId` mogen, maar zijn niet verplicht. Lokaal controleren kan met `npm run daily`, daarna `/online.html` en `/shorts.html`.

## Een podcast toevoegen

1. Zoek de reeks. Voor Vlaanderen is de vaste lijst in `config/sources.json` de betrouwbare basis, ook voor onafhankelijke makers zoals Palaver of FOKCAST.
2. Zoek de publieke RSS-feed. Die staat soms op de site van de reeks. Anders zoek je de Apple-id en vraag je de feed op zonder sleutel:

```bash
curl "https://itunes.apple.com/search?term=Palaver&country=be&media=podcast&entity=podcast"
```

Kopieer `feedUrl` uit het resultaat. Controleer daarna of de feed publiek opent en afleveringen bevat:

```bash
curl -I "https://feed.podbean.com/palaver/feed.xml"
```

3. Voeg in `config/sources.json` onder `podcasts` één regel toe:

```json
{ "id": "palaver", "name": "Palaver", "publisher": "Edouard De Prez", "feed": "https://feed.podbean.com/palaver/feed.xml" }
```

- `id`: korte unieke slug, alleen kleine letters, cijfers en streepjes. Die slug wordt de URL, bijvoorbeeld `/podcast/palaver.html`.
- `name`: de naam zoals luisteraars die kennen.
- `publisher`: maker, zender of netwerk.
- `feed`: de publieke RSS-URL. Gebruik geen privéfeed, login of app-token.

4. Open een pull request met alleen die wijziging. Als je lokaal kan controleren: `npm run daily`, daarna `/podcasts.html` en de reekspagina. Het ritme, bijvoorbeeld wekelijks of maandelijks, leidt de ingest af uit de publicatiedata. Een reeks zonder nieuwe aflevering in ongeveer drie maanden hoort bij “Al even niet meer actief”.

De Apple-charts voor België, inclusief comedy, vullen extra Vlaamse reeksen aan. Een chartreeks komt binnen als de uitgever Vlaams of lokaal is, of als de RSS `nl-be` of een Vlaamse plaats noemt. Een vaste feed in de config blijft de betrouwbare basis.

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
npm run ingest         # alleen catalogus, streamingbronnen incrementeel als er een snapshot is
npm run catalog:full   # volledige opbouw van de streamingcatalogi plus de rest van de catalogus
npm run catalog:check  # maandelijkse controle: hoeveel streamingtitels out-of-sync zijn
npm run build          # alleen HTML, catalogus moet al bestaan
npm run daily          # ingest + build
```

`dist/` blijft lokaal. `data/catalog.json` en `data/cache/` mag je committen als je een lokaal geteste sync live wil zetten. Een push die `data/catalog.json` wijzigt, laat GitHub de site bouwen zonder de catalogus opnieuw op te halen. De nachtelijke Actions-refresh blijft de dagelijkse sync doen.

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
- of Chrome aanwezig was voor ontbrekende VRT-posters

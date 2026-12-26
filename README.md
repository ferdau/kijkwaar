# KijkWaar

KijkWaar is een Vlaamse kijk-gids. De site toont waar je series, films, tv-programma's, YouTube-video's, Shorts en podcasts kan kijken. Het is geen streamingdienst: we spelen geen video af en we downloaden niets.

- Tagline: **Alles wat je kan kijken. Op één plek.**
- Merkregels: [BRAND.md](BRAND.md)
- Licentie: [MIT](LICENSE)
- Meewerken: [CONTRIBUTING.md](CONTRIBUTING.md)

De site staat op [ferdau.github.io/kijkwaar](https://ferdau.github.io/kijkwaar/). Broncode: [github.com/ferdau/kijkwaar](https://github.com/ferdau/kijkwaar).

## Wat de site doet

- Dagelijkse catalogus van Vlaamse tv, streaming, YouTube en podcasts
- Per titel: waar je kan kijken, met link naar de aanbieder
- Filter op jouw diensten; standaard staan de gratis diensten aan
- Homepage zonder de rijen Nieuw in de laatste 24 uur, Nieuw deze week, Podcasts, Vanavond om 20 uur, Gratis kijken en Online. Die blijven bereikbaar via hun eigen pagina
- Vanavond op tv toont de volledige strook: per zender de bewaarde primetimeprogramma's, inclusief Canvas, Play5, VTM 2 en de andere gevolgde zenders
- Aparte pagina's voor series, films, online, podcasts en Shorts. Die types blijven gescheiden
- Films en series kan je filteren op genre. De genres komen van TMDB, aangevuld met wat we al uit de titel of de tv-gids halen. Als de catalogus de data heeft, staan er ook chips voor Recent toegevoegd (nieuw in de catalogus in de laatste 30 dagen, zonder de eerste catalogusbatch) en Recent uitgebracht (de 50 meest recent uitgebrachte titels met een releasedatum of eerste uitzenddatum, nieuwste eerst)
- Online opent op de video's, Shorts op de Shorts. Met de toggles wissel je naar de kanalen. Online-video's staan in landscape, met kanaal en publicatiedatum. Op een kanaal- of videopagina kan je een kanaal verbergen; dat kanaal schuift dan naar het einde van de kanalenlijst
- Podcasts opent op de recente afleveringen. Met de toggles Afleveringen en Podcasts wissel je van lijst
- Podcasts zonder nieuwe aflevering in ongeveer drie maanden staan in een aparte groep. Maandelijkse reeksen, ook die rond het begin van de maand verschijnen, staan samen bij Maandelijks
- Zoeken in de header is altijd site-breed. Series, films, online, podcasts en Shorts hebben daarnaast een zoekknop naast de paginatitel, voor zoeken binnen die pagina
- Statische HTML, elke nacht opnieuw gebouwd. Zoeken en het dienstenfilter gebeuren in de browser. Een zoekterm matcht een heel woord of het begin van een woord, ook bij één of twee letters. Letters midden in een woord tellen niet mee, zodat AA niet in waarheid of gaan voorkomt
- De site is installeerbaar als app. Op de live HTTPS-site of op localhost kies je in de browser Installeren of Zet op beginscherm. Er is geen aparte app-storeversie

## Hoe het in elkaar zit

```
bronnen  →  npm run ingest  →  data/catalog.json  →  npm run build  →  dist/
                                                                      ↓
                                                              npm run serve
```

1. **Ingest** (`src/ingest.js`) leest elke bron, voegt titels samen en vult ontbrekende posters en omschrijvingen aan.
2. **Catalogus** (`data/catalog.json`) is de enige databron voor de site. Tijdens ontwikkeling kan je die catalogus en `data/cache/` committen, zodat de live site jouw lokale sync gebruikt.
3. **Build** (`src/generate.js`) schrijft statische HTML naar `dist/`: homepage, titelpagina's, secties, podcasts, zoeken.
4. **Serve** (`src/serve.js`) zet `dist/` lokaal klaar op poort 4173.

Er zijn geen npm-dependencies. Node 20 of nieuwer volstaat.

## Vereisten

- macOS (Linux werkt als je het Chrome-pad in `config/sources.json` aanpast)
- Node.js 20 of nieuwer
- Google Chrome, voor catalogi die pas na JavaScript zichtbaar zijn: VRT MAX, VTM GO, Streamz, en Netflix/Disney+ wanneer er geen TMDB-sleutel is
- Optioneel: een TMDB-sleutel in `.env`

Kopieer het voorbeeldbestand en vul je eigen sleutel in. `.env` blijft lokaal en hoort niet in git, in de README of in de gegenereerde site.

```bash
cp .env.example .env
```

```
TMDB_API_KEY=jouw-sleutel
TMDB_READ_TOKEN=jouw-leestoken
```

Een sleutel maak je op [themoviedb.org](https://www.themoviedb.org/settings/api). Met die sleutel:

- worden Netflix, Disney+, Prime Video, HBO Max en Apple TV vollediger
- vullen we ontbrekende posters, genres en omschrijvingen aan via TMDB
- vermeldt de site TMDB en JustWatch, omdat beschikbaarheidsdata van TMDB daarvandaan komt

Zonder sleutel blijven Prime Video, HBO Max en Apple TV **niet ondersteund**. Netflix en Disney+ vallen terug op een kleine publieke selectie.

## Lokaal draaien

```bash
git clone https://github.com/ferdau/kijkwaar.git kijkwaar
cd kijkwaar
cp .env.example .env   # optioneel, zie hierboven
npm run daily
npm run serve
```

Open [http://localhost:4173](http://localhost:4173). De publieke statuspagina staat op [http://localhost:4173/admin.html](http://localhost:4173/admin.html).

| Commando | Wat het doet |
| --- | --- |
| `npm run ingest` | Haalt de catalogus op en schrijft `data/catalog.json` |
| `npm run build` | Bouwt de statische site in `dist/` |
| `npm run daily` | Ingest + build |
| `npm run serve` | Lokale server op `dist/` |
| `npm start` | Daily + serve |

De eerste ingest duurt enkele minuten: Chrome leest JavaScript-catalogi, ontbrekende VRT-posters worden per programmapagina opgezocht, genres van films en series komen van TMDB, en VTM GO+- en VTM Cinema-titels worden op de publieke titelpagina gecontroleerd. Resultaten komen in `data/cache/` en versnellen de volgende run. De ingest logt de duur van elke fase. Die tijden, bronfouten en titels zonder afbeelding of omschrijving staan op `admin.html`.

## Elke nacht om 00:00

De tv-gids en nieuwe afleveringen veranderen per dag. Daarom bouwen we de HTML opnieuw.

Op macOS, met launchd:

```bash
chmod +x scripts/daily.sh
# Pas in scripts/be.kijkwaar.daily.plist beide paden aan naar jouw projectmap.
cp scripts/be.kijkwaar.daily.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/be.kijkwaar.daily.plist
```

`scripts/daily.sh` leest `.env` als dat bestand bestaat, en draait daarna `npm run daily`. Logs staan in `/tmp/kijkwaar-daily.log`.

Op een andere machine volstaat cron:

```cron
0 0 * * * cd /ABSOLUTE/PATH/TO/kijkwaar && ./scripts/daily.sh
```

## Hosting

De live site is [https://ferdau.github.io/kijkwaar/](https://ferdau.github.io/kijkwaar/). GitHub Pages toont de gegenereerde HTML. Er is geen applicatieserver.

`kijkwaar.github.io` vraagt een GitHub-organisatie of -account met de naam `kijkwaar`. Tot die bestaat, hosten we de site als projectpagina van deze repo.

De workflow in `.github/workflows/pages.yml` publiceert `dist/` naar GitHub Pages. GitHub bewaart `data/catalog.json` en `data/cache/` in de Actions-cache. Die bestanden mogen ook in git, als je een lokale sync live wil zetten.

Een volledige refresh (`npm run daily`) draait:

- elke nacht om 00:00 Belgische tijd
- bij een handmatige start: Actions → Pages → Run workflow
- bij een push naar `main` die bronnen raakt: `config/sources.json`, `config/providers.json`, `src/ingest.js`, `src/collectors/`, `src/lib/`, `package.json` of de Pages-workflow zelf, en die push geen nieuwe `data/catalog.json` meebrengt
- als er nog geen bewaarde catalogus is

Een push naar `main` met alleen sitebestanden, zoals `public/`, `src/generate.js`, `src/sections.js` of `config/sections.json`, zet de bewaarde catalogus terug en draait alleen `npm run build`. De live site krijgt dan de nieuwe vormgeving met de catalogus van de laatste refresh.

Tijdens ontwikkeling kan je de sync op je laptop draaien en die data naar GitHub pushen. Draai `npm run daily`, controleer de site, en commit `data/catalog.json`, `data/ingest-report.json` en `data/cache/`. Als die push `data/catalog.json` wijzigt, slaat Actions de fetch over en bouwt de site met jouw catalogus. De cache gaat mee, zodat de volgende nachtelijke run incrementeel blijft. Zet `.env` of TMDB-sleutels niet in die commit. De nachtelijke Actions-refresh blijft daarna gewoon lopen.

Op de GitHub-runner staat Chrome op `/usr/bin/google-chrome`. De workflow zet daarom `CHROME_PATH`. TMDB-sleutels horen in Actions secrets `TMDB_API_KEY` en `TMDB_READ_TOKEN`, niet in de repo.

Lokaal blijft launchd of cron een optie, bijvoorbeeld om de catalogus op deze Mac te vernieuwen.

## Bronnen per dienst en zender

We gebruiken publieke pagina's, publieke feeds en gedocumenteerde API's. We loggen niet in, we omzeilen geen betaalmuren en we halen geen video binnen.

VRT vraagt schriftelijke toestemming voor hergebruik van hun interne API's. Daarom scrapen we geen interne GraphQL van VRT MAX. We lezen alleen wat een bezoeker op de publieke site ziet.

### Tv-zenders (lineaire gids)

De avondprogrammering komt uit de publieke XMLTV-feed van FreeEPG. Dat is een API, geen HTML-scrape.

- Endpoint: `https://www.free-epg.de/api/epg/be.xml.gz`
- Collector: `src/collectors/epg.js`
- Config: `primetimeChannels` in `config/sources.json`

| Zender | XMLTV-id | Vanavond | Streamingkoppeling |
| --- | --- | --- | --- |
| VRT 1 | `VRT1.be` | Primetime, altijd kandidaat | VRT MAX |
| VTM | `vtm.be` | Primetime, altijd kandidaat | VTM GO |
| Play4 | `Play4.be` | Primetime, altijd kandidaat | Play |
| VRT Canvas | `VRTCANVAS.be` | Secundair, lagere kans | VRT MAX |
| Play5 | `Play5.be` | Secundair, lagere kans | Play |
| VTM 2 | `VTM2.be` | Secundair, lagere kans | VTM GO |
| Ketnet | `Ketnet.be` | Tertiair, lage kans | VRT MAX |
| VTM 3 | `VTM3.be` | Tertiair, lage kans | VTM GO |
| Play6 | `Play6.be` | Tertiair, lage kans | Play |
| Play7 | `Play7.be` | Tertiair, lage kans | Play |

Per programma lezen we titel, start, einde, beschrijving en, als die er is, de EPG-afbeelding. Nieuws, weer en te korte fillers komen niet in de Vanavond-rij.

### Streamingdiensten

| Dienst | Methode | Wat we ophalen | Grenzen |
| --- | --- | --- | --- |
| **VRT MAX** | Headless Chrome op publieke pagina's: `/vrtmax/`, series, films, docu, kijk, Ketnet, zoeken. Titel en link komen van dezelfde kaart. Extra titels via TMDB discover, provider-id `312`, regio BE | Titel, VRT MAX-link, afbeelding van `images.vrt.be` | Geen interne GraphQL. Zonder Chrome valt deze bron uit |
| **VTM GO** | Headless Chrome op `vtmgo.be`: home, series, films, kids | Titel, link, afbeelding | Publieke storefront, geen login. Gratis VTM GO. Cinema-huurfilms horen niet bij VTM GO |
| **VTM GO+** | VTM GO+-banner op de publieke kaarten, daarna de tekst op de publieke titelpagina | Exclusieve titels alleen bij VTM GO+. Titels met extra GO+-afleveringen blijven ook bij VTM GO | Betalend. Wie VTM GO+ aanvinkt, ziet ook de gratis VTM GO-titels. De toegangscontrole staat een week in `data/cache/vtmgo-access.json` |
| **VTM Cinema** | Cinema-banner of de publieke Cinema-storefront, daarna de tekst `Kijk exclusief met Cinema` op de titelpagina | Films om te huren of te kopen | Betalend per film. Staat los van VTM GO en VTM GO+. Standaard uit in de dienstenkiezer |
| **Play** | Gewone HTTP-fetch van `https://www.play.tv/`; poster van dezelfde kaart als de titel. Ontbrekende posters van de publieke titelpagina of, voor kookprogramma's, van njam | Titels, links en afbeeldingen van de publieke homepage | Geen API; de homepage is een selectie, geen volledige catalogus |
| **Streamz** | Eerst TMDB provider-id `1814`. In België geeft die nu 0 titels, daarna Chrome op `streamz.be` | Publieke selectie op de homepage | Basic en Premium delen dezelfde catalogus. Volledige catalogus vraagt login; status blijft beperkt |
| **Streamz Premium+** | Publieke pagina [Niet te missen op Streamz Premium+](https://www.streamz.be/streamz/storefront/main/detail/f339e1b3-0a2e-4660-9592-b7e185621ff7) | Recente blockbusters die niet in Basic of Premium zitten | Betalend. Wie Streamz Premium+ aanvinkt, ziet ook de gewone Streamz-titels |
| **Netflix BE** | Met TMDB-sleutel: API discover, provider-id `8`, `watch_region=BE`. Zonder sleutel: Chrome op `netflix.com/be` | Met TMDB: populaire titels + poster. Zonder: kleine landingsselectie | Geen officiële Netflix-catalogus-API |
| **Disney+ BE** | Met TMDB-sleutel: provider-id `337`. Zonder sleutel: Chrome op `disneyplus.com/nl-be` | Met TMDB: catalogusselectie + poster. Zonder: top 10 van de landingspagina | Zonder sleutel beperkt |
| **Prime Video** | Alleen TMDB, provider-id `119` | Discover per regio BE | Zonder sleutel niet ondersteund |
| **HBO Max** | Alleen TMDB, provider-id `1899` | Discover per regio BE | Zonder sleutel niet ondersteund. Id `384` is een andere dienst en wordt niet gebruikt |
| **Apple TV** | Alleen TMDB, provider-id `350` | Discover per regio BE | Zonder sleutel niet ondersteund |

TMDB-aanroepen staan in `src/collectors/tmdb.js`. Discover gebruikt `language=nl-BE` en `watch_region=BE`.

### YouTube

Publieke RSS per kanaal, geen YouTube Data API en geen API-sleutel.

- Feed: `https://www.youtube.com/feeds/videos.xml?channel_id=…`
- Shorts: video-id's van de publieke Shorts-pagina van het kanaal, `#shorts` in titel of beschrijving, of een korte speelduur
- Collector: `src/collectors/youtube.js`
- Config: `youtube` in `config/sources.json`

De kanalenlijst staat alleen in `config/sources.json`. Een nieuw kanaal voeg je toe met een pull request: zet de naam en de YouTube-handle in die lijst. De ingest zoekt het channel-id zelf op via de publieke kanaalpagina. Een `channelId` mag, maar is niet nodig.

```json
{ "name": "Studio Brussel", "handle": "stubru" }
```

Per kanaal nemen we de recentste items uit de RSS. Shorts staan op een eigen pagina en niet tussen de gewone online video's.

### Podcasts

Publieke RSS per reeks. Discovery gebruikt twee Apple-API's, zonder sleutel:

1. Charts: `https://rss.marketingtools.apple.com/api/v2/be/podcasts/top/50/podcasts.json` en de Apple-comedylijsten `genre=1303` en `genre=1496`
2. Lookup: `https://itunes.apple.com/lookup?id=…&country=be&entity=podcast` voor de `feedUrl`

Een chartreeks komt erbij als de uitgever Vlaams of lokaal is, of als de publieke RSS `nl-be` of een Vlaamse plaats noemt. Zo blijven onafhankelijke makers zoals Palaver en FOKCAST vindbaar, ook wanneer hun naam geen zender of krant bevat. Collector: `src/collectors/podcasts.js`. De vaste lijst staat in `config/sources.json` onder `podcasts`. Een ontbrekende reeks voeg je toe met een pull request: zet id, naam, publisher en de publieke RSS-feed in die lijst. De stappen staan in [CONTRIBUTING.md](CONTRIBUTING.md). Die lijst volgt onder meer de Oorkondes, de Belgian Podcast Awards, de Apple-top in België, populaire Vlaamse comedyreeksen en reeksen op VRT MAX. Voorbeelden zijn Nerdland, Kop of munt, De vierkante paal, De Kroongetuigen, Weetikveel, Universiteit van Vlaanderen, VRT-reeksen en Play-reeksen.

Per reeks lezen we de recentste afleveringen, artwork, gast of onderwerp uit de titel, en het publicatieritme uit de publicatiedata: dagelijks, wekelijks, maandelijks, enzovoort. Een reeks zonder nieuwe aflevering in ongeveer 90 dagen komt bij “Al even niet meer actief”. Recente afleveringen tonen alleen reeksen die nog actief zijn.

### Posters

1. Afbeelding uit de bron zelf (EPG-icoon, VRT MAX, YouTube-thumbnail, podcast-artwork, TMDB-poster)
2. Hergebruik van een zuster-titel in de catalogus, bijvoorbeeld `Het weer (laat)` bij `Het weer`, of `F.C.` bij `FC`
3. TMDB-zoekopdracht als er een sleutel is
4. Publieke Play-titelpagina, ook via de programmanaam als de catalogus nog geen Play-link heeft
5. Publieke njam-programmapagina voor kookprogramma's die op Play te zien zijn
6. Publieke VRT MAX-programmapagina via Chrome, voor titels van VRT 1, Canvas en Ketnet
7. Wikipedia-samenvatting als die een bruikbare afbeelding heeft

### Omschrijvingen

Series en films zonder bruikbare tekst krijgen een omschrijving uit publieke bronnen. De catalogus-URL van de aanbieder is leidend: een afleveringspagina of een paginatitel die afwijkt van de catalogustitel mag de tekst niet blokkeren.

1. De publieke titelpagina van Play, VRT MAX, VTM GO of Streamz. De tekst komt uit JSON-LD, meta-tags of het zichtbare beschrijvingsblok
2. TMDB, eerst in het Nederlands en anders in het Engels. Bij gelijke titels gaat een Belgische productie voor. Zoektermen zonder afleveringscode worden ook geprobeerd
3. De Nederlandstalige Wikipedia-samenvatting
4. Een omschrijving van een zuster-titel in dezelfde catalogus, bijvoorbeeld de reeks bij een aflevering

Lege cache-resultaten worden bij een volgende run opnieuw geprobeerd.

Genres van films en series komen uit TMDB-zoekresultaten en, voor Netflix en de andere TMDB-catalogi, uit de discover-lijst. Die genres blijven in `data/cache/tmdb-genres.json`. Zonder TMDB-sleutel blijven alleen de genres over die we zelf uit de titel of de tv-gids halen.

Caches staan in `data/cache/`. Commit ze samen met de catalogus als je een lokale sync live zet. Anders bewaart de Pages-workflow die cache en de catalogus tussen runs.

## Projectstructuur

```
config/sources.json      zenders, YouTube-kanalen, podcastfeeds, EPG-url, Chrome-pad
config/providers.json    diensten in de kiezer
config/sections.json     homepage- en sectierijen
src/ingest.js            catalogus ophalen en samenvoegen
src/generate.js          statische HTML
src/serve.js             lokale server
src/collectors/          één bestand per bron
src/lib/                 HTTP, Chrome, posters, omschrijvingen, tekst, podcast-ritme, fasetiming
src/sections.js          welke titels in welke rij komen
public/                  CSS, JS, logo, manifest en service worker
scripts/daily.sh         nachtelijke run
scripts/pages-mode.js    kiest op GitHub tussen refresh en alleen bouwen
data/                    catalogus en cache; committen als je een lokale sync live zet
dist/                    gegenereerde site, lokaal
```

## Grenzen

- VTM GO+ volgt de publieke banner en titelpagina, niet de volledige betaalde catalogus
- VTM Cinema volgt de publieke Cinema-kaarten en titelpagina. Een film met `Kijk exclusief met Cinema` telt niet als gratis VTM GO
- Play toont de homepage, niet de volledige catalogus
- Streamz blijft beperkt zonder login. Basic en Premium hebben dezelfde titels; Premium+ voegt de publieke blockbusterlijst toe
- Internationale beschikbaarheid kan per dag wijzigen; TMDB/JustWatch is een momentopname voor België
- Een titel zonder afbeelding krijgt een tekstvlak, geen verzonnen poster
- Diensten die we niet betrouwbaar kunnen lezen, staan in de kiezer als niet ondersteund
- Mijn diensten vermeldt per dienst wat we volgen. VTM GO+ toont ook de gratis VTM GO-titels. VTM Cinema staat apart, voor films om te huren of te kopen

## Licentie en attributie

De code valt onder de [MIT-licentie](LICENSE).

Catalogusdata blijft eigendom van de respectieve aanbieders. KijkWaar linkt ernaar.

This product uses the TMDB API but is not endorsed or certified by TMDB. Beschikbaarheid van internationale catalogi kan JustWatch vermelden wanneer TMDB gebruikt wordt.

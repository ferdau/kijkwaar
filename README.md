# KijkWaar

KijkWaar is een Vlaamse kijk-gids. De site toont waar je series, films, tv-programma's, YouTube-video's, Shorts en podcasts kan kijken. Het is geen streamingdienst: we spelen geen video af en we downloaden niets.

- Tagline: **Alles wat je kan kijken. Op één plek.**
- Merkregels: [BRAND.md](BRAND.md)
- Licentie: [AGPL-3.0-or-later](LICENSE), met een [commerciële licentie](COMMERCIAL.md) voor wie de AGPL-plichten niet wil
- Meewerken: [CONTRIBUTING.md](CONTRIBUTING.md)

De site staat op [kijkwaar.be](https://kijkwaar.be/). Broncode: [github.com/ferdau/kijkwaar](https://github.com/ferdau/kijkwaar).

## Wat de site doet

- Dagelijkse catalogus van Vlaamse tv, streaming, YouTube en podcasts
- Per titel: waar je kan kijken, met link naar de aanbieder. Op een film- of seriepagina staan jouw diensten eerst. Diensten die de titel aanbieden maar die je niet aan hebt staan, verschijnen daaronder apart
- Elke film en serie heeft een indexeerbare pagina met de titel “Waar kijk je [titel] in België?” en de diensten, een beschrijving, een HTML-antwoord dat crawlers en AI kunnen lezen, canonical-URL en structured data. De homepage heeft structured data van het type `WebSite`. YouTube-video’s, Shorts en podcastafleveringen krijgen een paginatitel met de titel en het kanaal of de reeks. De sitemap staat op `/sitemap.xml`, robots.txt verwijst ernaar. `llms.txt` staat op de siteroot
- Filter op jouw diensten: bij je eerste bezoek staan alle beschikbare diensten aan. Je keuzes blijven bewaard in je browser
- Homepage zonder de rijen Nieuw in de laatste 24 uur, Nieuw deze week, Podcasts, Vanavond om 20 uur, Gratis kijken en Online. Die blijven bereikbaar via hun eigen pagina
- Vanavond op tv toont de volledige strook: per zender de bewaarde primetimeprogramma's, inclusief Canvas, Play5, VTM 2 en de andere gevolgde zenders
- De uitlichting bovenaan, “Vanavond op …”, gebruikt een landscapebeeld als dat voor die titel bestaat
- Aparte pagina's voor series, films, online, podcasts en Shorts. Die types blijven gescheiden
- Film- en serieposters staan in 5:7. Bij films en series krijgt een portraitbeeld voorrang op landscape of andere formaten. Disney+ en Apple TV zijn fallbackbronnen: een beeld van een andere dienst gaat voor
- Op een detailpagina blijft een portraitbeeld in 5:7. Als het beeld landscape is, toont de pagina het in 16:9
- Per dienst een pagina “Nieuw deze week op …”, onder meer Netflix, Streamz en Disney+. Die pagina toont de titels van die dienst, ook als de dienst uit staat bij Mijn diensten. Het overzicht staat op `nieuw.html`. Onderaan de homepage staan de links naar die weekpagina’s
- Films en series laden een compacte lijst en tonen pas titels nadat het filter op jouw diensten is toegepast. Tijdens het laden zie je geen ongefilterde catalogus
- Films en series kan je filteren op genre. Elke dienst levert genres uit haar eigen publieke catalogus, aangevuld met wat we al uit de titel of de tv-gids halen. Als de catalogus de data heeft, staan er ook chips voor Recent toegevoegd en Recent uitgebracht. Die tonen telkens de 50 meest recente titels binnen jouw diensten, nieuwste eerst
- Online opent op de video's, Shorts op de Shorts. Met de toggles wissel je naar de kanalen. Online-video's staan in landscape, met kanaal en publicatiedatum. Op een kanaal- of videopagina kan je een kanaal verbergen; dat kanaal schuift dan naar het einde van de kanalenlijst
- Podcasts opent op de recente afleveringen. Met de toggles Afleveringen en Podcasts wissel je van lijst
- Podcasts zonder nieuwe aflevering in ongeveer drie maanden staan in een aparte groep. Maandelijkse reeksen, ook die rond het begin van de maand verschijnen, staan samen bij Maandelijks
- Zoeken in de header is altijd site-breed. Titels van jouw diensten staan bovenaan. Titels van diensten die je niet aan hebt staan, verschijnen daaronder in een aparte sectie, met de dienst die je nodig hebt. Series, films, online, podcasts en Shorts hebben daarnaast een zoekknop naast de paginatitel, voor zoeken binnen die pagina
- Statische HTML, elke nacht opnieuw gebouwd. Zoeken en het dienstenfilter gebeuren in de browser. Films en series komen uit `films.json` en `series.json`, zodat de pagina eerst kan filteren en daarna pas kaarten tekent. Een zoekterm matcht een heel woord of het begin van een woord, ook bij één of twee letters. Letters midden in een woord tellen niet mee, zodat AA niet in waarheid of gaan voorkomt
- De site is installeerbaar als app. Op de live HTTPS-site of op localhost kies je in de browser Installeren of Zet op beginscherm. Er is geen aparte app-storeversie

## Hoe het in elkaar zit

```
bronnen  →  npm run ingest  →  data/catalog.json  →  npm run build  →  dist/
                                                                      ↓
                                                              npm run serve
```

1. **Ingest** (`src/ingest.js`) leest elke bron, voegt titels samen en vult ontbrekende posters en omschrijvingen aan. Voor films en series kiest die samenvoeging een portraitbeeld als een van de bronnen dat heeft.
2. **Catalogus** (`data/catalog.json`) is de enige databron voor de site. Tijdens ontwikkeling kan je die catalogus en `data/cache/` committen, zodat de live site jouw lokale sync gebruikt.
3. **Build** (`src/generate.js`) schrijft statische HTML naar `dist/`: homepage, titelpagina's, secties, podcasts, zoeken, weekpagina's per dienst, `sitemap.xml`, `robots.txt`, `llms.txt`, plus `films.json` en `series.json` voor de film- en seriepagina's.
4. **Serve** (`src/serve.js`) zet `dist/` lokaal klaar op poort 4173.

Er zijn geen npm-dependencies. Node 20 of nieuwer volstaat.

## Vereisten

- macOS (Linux werkt als je het Chrome-pad in `config/sources.json` aanpast)
- Node.js 20 of nieuwer
- Google Chrome, alleen nog voor ontbrekende VRT-posters op programmapagina's

De catalogus heeft geen TMDB- of JustWatch-sleutel nodig. Elke dienst komt uit haar eigen publieke pagina's.

## Lokaal draaien

```bash
git clone https://github.com/ferdau/kijkwaar.git kijkwaar
cd kijkwaar
npm run daily
npm run serve
```

Open [http://localhost:4173](http://localhost:4173). De publieke statuspagina staat op [http://localhost:4173/admin.html](http://localhost:4173/admin.html). Die pagina toont per dienst de status, het aantal titels en de laatste update. De sitemap staat op [http://localhost:4173/sitemap.xml](http://localhost:4173/sitemap.xml). `llms.txt` staat op [http://localhost:4173/llms.txt](http://localhost:4173/llms.txt). Canonical-URL's, de sitemap, robots.txt en llms.txt gebruiken `https://kijkwaar.be`, tenzij je `KIJKWAAR_SITE_URL` zet.

| Commando | Wat het doet |
| --- | --- |
| `npm run ingest` | Haalt de catalogus op en schrijft `data/catalog.json` |
| `npm run build` | Bouwt de statische site in `dist/` |
| `npm run daily` | Ingest + build. Catalogusbronnen blijven incrementeel als er al een snapshot is |
| `npm run catalog:full` | Bouwt de catalogus opnieuw, met een volledige scrape van de streamingcatalogi |
| `npm run catalog:check` | Scrapet de streamingcatalogi volledig en telt hoeveel titels out-of-sync zijn met de snapshot |
| `npm run serve` | Lokale server op `dist/` |
| `npm start` | Daily + serve |

De catalogus heeft twee flows. Op deze laptop mag `npm run catalog:full` de streamingcatalogi volledig opbouwen. Daarna houdt `npm run daily`, ook in de nachtelijke Actions-job, die bronnen incrementeel bij: alleen nieuwe of gewijzigde titels worden opnieuw gelezen. Eén keer per maand kan je `npm run catalog:check` draaien. Die scrape wijzigt de snapshots niet, maar schrijft per dienst een sync-rapport in `data/` met het aantal ontbrekende, extra en gewijzigde titels.

De eerste ingest duurt langer: elke dienst leest haar publieke catalogus, ontbrekende VRT-posters worden per programmapagina opgezocht, en posterformaten worden gemeten zodat films en series een portraitbeeld kunnen kiezen. Resultaten komen in `data/cache/` en versnellen de volgende run. De ingest haalt de bronnen parallel op en logt de duur van elke fase.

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

De live site is [https://kijkwaar.be/](https://kijkwaar.be/). GitHub Pages toont de gegenereerde HTML. Er is geen applicatieserver.

`public/CNAME` zet het custom domain `kijkwaar.be`. Canonical-URL's, Open Graph, JSON-LD, `sitemap.xml`, `robots.txt` en `llms.txt` komen uit `SITE_URL` in `src/seo.js`. `robots.txt` laat OAI-SearchBot, PerplexityBot en Claude-SearchBot toe. GPTBot blijft geblokkeerd.

De workflow in `.github/workflows/pages.yml` publiceert `dist/` naar GitHub Pages. GitHub bewaart `data/catalog.json` en `data/cache/` in de Actions-cache. Die bestanden mogen ook in git, als je een lokale sync live wil zetten.

De nachtelijke Actions-job draait `npm run daily`. Voor VRT MAX, VTM GO en Play is dat een incrementele update van de bewaarde snapshot. Een volledige opbouw doe je op de laptop met `npm run catalog:full`. Die nachtelijke refresh draait:

- elke nacht om 00:00 Belgische tijd
- bij een handmatige start: Actions → Pages → Run workflow
- bij een push naar `main` die bronnen raakt: `config/sources.json`, `config/providers.json`, `src/ingest.js`, `src/collectors/`, `src/lib/`, `package.json` of de Pages-workflow zelf, en die push geen nieuwe `data/catalog.json` meebrengt
- als er nog geen bewaarde catalogus is

Een push naar `main` met alleen sitebestanden, zoals `public/`, `src/generate.js`, `src/sections.js` of `config/sections.json`, zet de bewaarde catalogus terug en draait alleen `npm run build`. De live site krijgt dan de nieuwe vormgeving met de catalogus van de laatste refresh.

Tijdens ontwikkeling kan je de sync op je laptop draaien en die data naar GitHub pushen. Draai `npm run daily`, controleer de site, en commit `data/catalog.json`, `data/ingest-report.json` en `data/cache/`. Als die push `data/catalog.json` wijzigt, slaat Actions de fetch over en bouwt de site met jouw catalogus. De cache gaat mee, zodat de volgende nachtelijke run incrementeel blijft. De nachtelijke Actions-refresh blijft daarna gewoon lopen.

Op de GitHub-runner staat Chrome op `/usr/bin/google-chrome`. De workflow zet daarom `CHROME_PATH`.

Lokaal blijft launchd of cron een optie, bijvoorbeeld om de catalogus op deze Mac te vernieuwen.

## Bronnen per dienst en zender

We gebruiken publieke pagina's, publieke feeds en de catalogusbronnen die elke dienst zelf zonder login toont. We loggen niet in, we omzeilen geen betaalmuren en we halen geen video of streams binnen. TMDB en JustWatch gebruiken we niet.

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
| **VRT MAX** | Publieke catalogus-API van de VRT MAX-site, zonder login. Eerst de lijsten per zender, type en genre, daarna titel, tekst, jaar en afbeelding per programmapagina. Portraitposters komen uit die lijsten | Volledige programmacatalogus, VRT MAX-link, synopsis, genres en portraitafbeelding als die er is | Geen TMDB. Geen streams. Chrome is voor deze bron niet nodig |
| **VTM GO** | Publieke sitemap van `vtmgo.be`, daarna titel, tekst, jaar, genres, afbeelding en toegang per titelpagina. Portraitposters komen uit de publieke storefronts, zoekpagina en genrecollecties | Volledige catalogus, VTM GO-link, synopsis, genres en portraitafbeelding als die er is | Geen TMDB. Geen streams. Chrome is voor deze bron niet nodig. Cinema-huurfilms en titels met `Kijk exclusief met Streamz` horen niet bij VTM GO |
| **VTM GO+** | Zelfde VTM GO-sitemap. De tekst op de publieke titelpagina | Exclusieve titels alleen bij VTM GO+. Titels met extra GO+-afleveringen blijven ook bij VTM GO | Betalend. Wie VTM GO+ aanvinkt, ziet ook de gratis VTM GO-titels |
| **VTM Cinema** | Zelfde VTM GO-sitemap, daarna de tekst `Kijk exclusief met Cinema` op de titelpagina | Films om te huren of te kopen | Betalend per film. Staat los van VTM GO en VTM GO+. Standaard uit in de dienstenkiezer |
| **Play** | Publieke programmalijst van `play.tv/programmas`, aangevuld met de sitemap, daarna titel, tekst, genres en afbeelding per titelpagina | Volledige catalogus, Play-link, synopsis, genres en afbeelding | Geen TMDB. Geen streams. Chrome is voor deze bron niet nodig. Play Kinepolis-films horen bij een aparte dienst |
| **Play Kinepolis** | Zelfde Play-lijst en sitemap. Pad `kp-`, merk Play Kinepolis en de titelpagina. Huurprijs uit de publieke JSON-LD | Films om te huren of te kopen, Play Kinepolis-link, synopsis, genres, afbeelding en prijs | Betalend per film. Staat los van Play. Films met `noindex` of die niet langer beschikbaar zijn, vallen weg |
| **Streamz** | Publieke sitemap, genrecollecties en storefronts van `streamz.be`, daarna titel, tekst, genres en afbeelding per titelpagina. Portraitposters komen uit die lijsten | Publieke Streamz-catalogus, Streamz-link, synopsis, genres en portraitafbeelding als die er is | Geen TMDB. Geen streams. Basic en Premium delen dezelfde catalogus. Login-only rijen blijven buiten |
| **Streamz Premium+** | Zelfde Streamz-catalogus. De Premium+-lijst en de titelpagina bepalen exclusieve titels | Publieke Premium+-titels | Betalend. Wie Streamz Premium+ aanvinkt, ziet ook de gewone Streamz-titels |
| **Netflix BE** | Publieke Belgische genrepagina's van `netflix.com/be`, daarna titel, tekst, genres en afbeelding per titelpagina | Publieke Netflix-subset, Netflix-link, synopsis, genres en afbeelding | Geen TMDB. Geen streams. Zoeken, de ledenbibliotheek en genrepagina's achter login blijven buiten |
| **Disney+ BE** | Publieke sitemap van `disneyplus.com`, alleen `nl-be`-titels, daarna elke titelpagina | Volledige publieke Disney+-catalogus, Disney+-link, synopsis, genres en afbeelding | Geen TMDB. Geen streams. De lijst leest wereldwijde deelsitemaps |
| **Prime Video** | Publieke storefront van `primevideo.com/-/nl` met `tr=be`, daarna elke titelpagina | Titels inbegrepen bij Prime in België, Prime-link, synopsis, genres en afbeelding | Geen TMDB. Geen streams. Huur- of kooptitels en extra zenderabonnementen blijven buiten. `tr=be` vraagt de Belgische catalogus, ook als de server in een ander land staat. Als de storefront geen Belgische catalogus teruggeeft, blijft de vorige Belgische snapshot staan |
| **HBO Max** | Publieke sitemaps van `hbomax.com/be/nl` voor films en series, daarna elke titelpagina | Volledige publieke HBO Max-catalogus, HBO Max-link, synopsis, genres en afbeelding | Geen TMDB. Geen streams. Sport- en live-titels vallen buiten |
| **Apple TV** | Publieke sitemaps en cataloguspagina's van `tv.apple.com/be`, daarna elke titelpagina | Apple Originals en titels op het Apple TV-abonnement, Apple TV-link, synopsis, genres en afbeelding | Geen TMDB. Geen streams. Huur- of kooptitels uit de iTunes-winkel blijven buiten |

### YouTube

Publieke RSS per kanaal, geen YouTube Data API en geen API-sleutel.

- Feed: `https://www.youtube.com/feeds/videos.xml?channel_id=…`
- Shorts: video-id's van de publieke Shorts-pagina van het kanaal, `#shorts` in titel of beschrijving, of een korte speelduur
- Collector: `src/collectors/youtube.js`
- Config: `youtube` in `config/sources.json`
- Als een feed tijdelijk 503 geeft, blijven de laatst bekende video's van dat kanaal in de catalogus. De YouTube-status is dan beperkt, niet in orde
- Verwijderde of anderszins onbeschikbare video's komen niet in de catalogus. De ingest controleert dat via de publieke oEmbed-gegevens van YouTube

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

1. Afbeelding uit de bron zelf (EPG-icoon, VRT MAX, VTM GO, Play, Streamz, Netflix, Disney+, Prime Video, HBO Max, Apple TV, YouTube-thumbnail, podcast-artwork). Bij VRT MAX, VTM GO en Streamz krijgt een portraitbeeld uit de publieke lijsten voorrang op het landscapebeeld van de titelpagina. Disney+ levert het originele landscapebeeld van de titelpagina, zonder geforceerde 0.71-uitsnede. Disney+ en Apple TV blijven fallback: als een andere dienst een beeld heeft, krijgt dat voorrang. Apple TV-beelden kunnen het Apple TV-logo tonen
2. Hergebruik van een zuster-titel in de catalogus, bijvoorbeeld `Het weer (laat)` bij `Het weer`, of `F.C.` bij `FC`
3. Publieke Play-titelpagina, ook via de programmanaam als de catalogus nog geen Play-link heeft
4. Publieke njam-programmapagina voor kookprogramma's die op Play te zien zijn
5. Publieke VRT MAX-programmapagina via Chrome, voor titels van VRT 1, Canvas en Ketnet
6. Wikipedia-samenvatting als die een bruikbare afbeelding heeft
7. Voor films en series: een portraitbeeld van Wikipedia als het huidige beeld landscape is

### Omschrijvingen

Series en films zonder bruikbare tekst krijgen een omschrijving uit publieke bronnen. De catalogus-URL van de aanbieder is leidend: een afleveringspagina of een paginatitel die afwijkt van de catalogustitel mag de tekst niet blokkeren.

1. De publieke titelpagina van Play, VRT MAX, VTM GO of Streamz. De tekst komt uit JSON-LD, meta-tags of het zichtbare beschrijvingsblok
2. De Nederlandstalige Wikipedia-samenvatting
3. Een omschrijving van een zuster-titel in dezelfde catalogus, bijvoorbeeld de reeks bij een aflevering

Lege cache-resultaten worden bij een volgende run opnieuw geprobeerd.

Genres komen uit de eigen catalogus van elke dienst. Ontbreekt een genre, dan vullen we aan met wat we uit de titel of de tv-gids halen.

Caches staan in `data/cache/`. Commit ze samen met de catalogus als je een lokale sync live zet. Anders bewaart de Pages-workflow die cache en de catalogus tussen runs.

## Projectstructuur

```
config/sources.json      zenders, YouTube-kanalen, podcastfeeds, EPG-url, Chrome-pad
config/providers.json    diensten in de kiezer
config/sections.json     homepage- en sectierijen
src/ingest.js            catalogus ophalen en samenvoegen
src/generate.js          statische HTML, films.json en series.json
src/serve.js             lokale server
src/collectors/          één bestand per bron
src/lib/                 HTTP, Chrome, posters, omschrijvingen, tekst, podcast-ritme, fasetiming
src/sections.js          welke titels in welke rij komen
public/                  CSS, JS, logo, manifest, service worker en CNAME
scripts/daily.sh         nachtelijke run
scripts/pages-mode.js    kiest op GitHub tussen refresh en alleen bouwen
data/                    catalogus en cache; committen als je een lokale sync live zet
dist/                    gegenereerde site, lokaal
```

## Grenzen

- VTM GO+ volgt de publieke banner en titelpagina, niet de volledige betaalde catalogus
- VTM Cinema volgt de publieke Cinema-kaarten en titelpagina. Een film met `Kijk exclusief met Cinema` telt niet als gratis VTM GO
- Een VTM GO-titelpagina met `Kijk exclusief met Streamz` telt niet als VTM GO. Die titel blijft bij Streamz
- Play Kinepolis volgt de publieke Play-titelpagina. Een film met merk Play Kinepolis telt niet als gratis Play. Niet langer beschikbare films blijven soms op Play staan, maar komen niet in de catalogus
- Op de homepage, de Films-pagina en de titelpagina staat de huurprijs als klein label rechtsonder op de poster, als er geen gratis stream is
- Streamz toont de publieke catalogus zonder login. Basic en Premium hebben dezelfde titels; Premium+ heeft daarnaast exclusieve titels
- Netflix toont de publieke Belgische subset, niet de ledenbibliotheek
- Prime Video toont titels die bij het abonnement inbegrepen zijn, geen huur- of koopcatalogus
- Internationale beschikbaarheid kan per dag wijzigen; elke dienst is een momentopname van haar publieke Belgische catalogus
- Een titel zonder afbeelding krijgt een tekstvlak, geen verzonnen poster
- Diensten die we niet betrouwbaar kunnen lezen, staan in de kiezer als niet ondersteund
- Mijn diensten toont een badge wanneer we een deel van het aanbod of enkel recente items volgen. VTM GO, VTM GO+ en VTM Cinema zijn afzonderlijk te kiezen. Play en Play Kinepolis ook

## Licentie en attributie

De code valt onder de [GNU Affero General Public License v3.0 of later](LICENSE). Wie de code gebruikt, aanpast of als publieke website aanbiedt, moet de bijbehorende broncode beschikbaar maken.

Wie KijkWaar of een afgeleide versie wil gebruiken zonder die AGPL-plichten, kan een [commerciële licentie](COMMERCIAL.md) aanvragen. Dat kan zolang de auteursrechten bij de huidige rechthebbende blijven.

De naam KijkWaar, het logo en kijkwaar.be vallen buiten de AGPL.

Catalogusdata blijft eigendom van de respectieve aanbieders. KijkWaar linkt ernaar.

Catalogusdata komt van de publieke pagina's van elke dienst. Als een titel geen bruikbare poster of omschrijving heeft, of als een film of serie alleen een landscapebeeld heeft, kunnen we de Nederlandstalige Wikipedia gebruiken. Afbeeldingen komen dan van Wikimedia Commons. Wikipedia-tekst valt onder CC BY-SA. Wikimedia-bestanden hebben elk hun eigen licentie.

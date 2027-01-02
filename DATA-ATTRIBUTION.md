# Data Attribution & Licensing

ShadowBroker aggregates publicly available data from many third-party sources.
This file documents each source and its license so operators and users can
comply with the terms under which we access that data.

ShadowBroker itself is licensed under AGPL-3.0 (see `LICENSE`). **This file
concerns the *data* rendered by the dashboard, not the source code.**

---

## ODbL-licensed sources (Open Database License v1.0)

Data from these sources is licensed under the
[Open Database License v1.0](https://opendatacommons.org/licenses/odbl/1-0/).
If you redistribute a derivative database built from these sources, the
derivative must also be offered under ODbL and must preserve attribution.

| Source | URL | What we use it for |
|---|---|---|
| adsb.lol | https://adsb.lol | Military aircraft positions, regional commercial gap-fill, route enrichment |
| mledoze/countries | https://github.com/mledoze/countries | Country centre points for the Live TV layer (`backend/data/country_centers.json`) |
| OpenStreetMap contributors | https://www.openstreetmap.org/copyright | Nominatim geocoding (LOCATE bar), OpenFreeMap/CARTO basemap data (OSM-derived) |

**Attribution requirement:** the ShadowBroker map UI displays
"© OpenStreetMap contributors", "adsb.lol (ODbL)", and
"Data: AvioADSB (CC BY-NC 4.0)" in the map attribution control.
Do not remove these attributions if you fork or redistribute the app.

---

## Other third-party data sources

These sources have their own terms; consult each link before redistributing.

| Source | URL | License / Terms | Notes |
|---|---|---|---|
| OpenSky Network | https://opensky-network.org | OpenSky API terms | Commercial and private aircraft tracking |
| AvioADSB | https://avioadsb.org | CC BY-NC 4.0 (non-commercial; required attribution: `Data: AvioADSB (CC BY-NC 4.0)` with link) | Oceanic & remote ADS-C aircraft position reports (polled <=80 req/day anonymous or <=10k/mo keyed) |
| adsb.fi | https://adsb.fi | Community open data (non-commercial) | Supplemental remote-region (Africa, Eurasia) and oceanic-island 250 NM ADS-B gap-fill |
| Airplanes.live | https://airplanes.live | Operator-supplied API key, Airplanes.live API terms | Optional supplemental military & remote blind-spot ADS-B (disabled unless `AIRPLANES_LIVE_API_KEY` is set) |
| Airframes.io | https://airframes.io | Airframes API terms | Optional ACARS/VDL/HFDL/SATCOM datalink messages in aircraft dossiers and oceanic/remote position enrichment (450 req/day safe-zone budget) |
| FAA SWIM (SCDS / TFMS) | https://portal.swim.faa.gov | US Federal public release (NDRB); strictly non-operational use | Optional real-time Atlantic, Pacific, Arctic/Alaska & US oceanic flight tracks via Solace TLS (`SWIM_*` credentials) |
| CelesTrak | https://celestrak.org | Public domain / no restrictions | Satellite TLE data |
| USGS Earthquake Hazards | https://earthquake.usgs.gov | Public domain (US Federal) | Seismic events |
| NASA FIRMS | https://firms.modaps.eosdis.nasa.gov | NASA Open Data | Fire/thermal anomalies (VIIRS) |
| NASA GIBS | https://gibs.earthdata.nasa.gov | NASA Open Data | MODIS imagery tiles |
| NOAA SWPC | https://services.swpc.noaa.gov | Public domain (US Federal) | Space weather, Kp index |
| GDELT Project | https://www.gdeltproject.org | CC BY (non-commercial friendly) | Global conflict events |
| DeepState Map | https://deepstatemap.live | Per-site terms | Ukraine frontline GeoJSON |
| aisstream.io | https://aisstream.io | Free-tier API terms (attribution required) | AIS vessel positions |
| Global Fishing Watch | https://globalfishingwatch.org | CC BY 4.0 (for public data) | Fishing activity events |
| Microsoft Planetary Computer | https://planetarycomputer.microsoft.com | Copernicus Sentinel-2, USGS/NASA Landsat C2 L2 (1982–present), USDA NAIP | Right-click multi-decade satellite Time Machine imagery (keyless TiTiler Data API) |
| Esri World Imagery Wayback | https://livingatlas.arcgis.com/wayback/ | Esri Living Atlas terms | Right-click historical sub-meter satellite imagery snapshots (2014–present) |
| Photon (komoot) | https://photon.komoot.io | OpenStreetMap ODbL / Photon open geocoder | Address, city, landmark, and country geocoding in the public viewer and backend fallback |
| Copernicus CDSE (Sentinel Hub) | https://dataspace.copernicus.eu | ESA Copernicus open data terms | SAR + optical imagery, optional road-corridor truck trends |
| DrishX / Fisser et al. 2022 | https://github.com/sparkyniner/DRISH-X-Satellite-powered-freight-intelligence- | MIT (engine); research methodology attribution | Sentinel-2 motion-smear truck detection on major roads (opt-in) |
| Shodan | https://www.shodan.io | Operator-supplied API key, Shodan ToS | Internet device search |
| Smithsonian GVP | https://volcano.si.edu | Attribution required | Volcanoes |
| OpenAQ | https://openaq.org | CC BY 4.0 | Air quality stations |
| NOAA NWS | https://www.weather.gov | Public domain (US Federal) | Severe weather alerts |
| RainViewer | https://www.rainviewer.com | Free API for personal and educational use; credit "Weather data by RainViewer" with a link to rainviewer.com | Weather radar overlay tiles |
| WRI Global Power Plant DB | https://datasets.wri.org | CC BY 4.0 | Power plants |
| Wikidata | https://www.wikidata.org | CC0 | Head-of-state lookup |
| Wikipedia | https://en.wikipedia.org | CC BY-SA 4.0 | Region summaries |
| KiwiSDR (via dyatlov mirror) | http://rx.linkfanel.net | Per-site terms (community mirror by Pierre Ynard) | SDR receiver list — pulled from rx.linkfanel.net to keep load off jks-prv's bandwidth at kiwisdr.com |
| OpenMHZ | https://openmhz.com | Per-site terms | Police/fire scanner feeds |
| Meshtastic | https://meshtastic.org | Open Source | Mesh radio nodes (protocol) |
| Meshtastic Map (Liam Cottle) | https://meshtastic.liamcottle.net | Community project (per-site terms) | Global Meshtastic node positions — polled once per day with on-disk cache trust to minimize load on this volunteer-run HTTP API |
| APRS-IS | https://www.aprs-is.net | Open / attribution-based | Amateur radio positions |
| iptv-org | https://github.com/iptv-org/iptv | Unlicense / CC0 (channel database) | Live TV news channel and stream list; streams belong to the broadcasters and play directly in the viewer's browser |
| Radio Browser | https://www.radio-browser.info | Public domain / open community data | Radio station directory; streams play directly in the viewer's browser |
| OpenFreeMap / OpenMapTiles | https://openfreemap.org | OSM/OpenMapTiles attribution | Default dark/light vector basemap |\n| CARTO basemaps | https://carto.com | CARTO attribution required | Optional keyed raster basemap override |
| Esri World Imagery | https://www.arcgis.com | Esri terms | High-res satellite basemap |
| IODA (Georgia Tech) | https://ioda.inetintel.cc.gatech.edu | Research/academic terms | Internet outage data |
| IP2Location LITE DB11 and ASN LITE | https://www.ip2location.com | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), attribution required | Opt-in offline IP geolocation for recon (`SB_GEOIP_PROVIDER=ip2location`). Credit shown in the IP dossier SOURCE row: "ShadowBroker uses the IP2Location LITE database for IP geolocation" and "the IP2Location ASN LITE database for autonomous system lookup", linked to https://www.ip2location.com |

---

## Public camera images (CCTV layer, `backend/services/cctv_sources_more.py`)

Each of these cameras is published for the public by the agency named. Images
and streams stay the owner's; ShadowBroker shows the current frame through its
media proxy and keeps no archive.

| Source | URL | License / Terms | Notes |
|---|---|---|---|
| NYSDOT 511NY | https://511ny.org | Agency terms | New York State cameras (NYC DOT cameras come from the existing NYC source) |
| MassDOT Mass511 | https://mass511.com | Agency terms | Massachusetts; some cameras show an "unavailable" card when offline |
| ODOT OHGO | https://ohgo.com | Agency terms | Ohio; the website's public map data (the documented OHGO API needs a free key) |
| MoDOT Traveler Information | https://traveler.modot.org | Agency terms | Missouri live streams |
| NDDOT Travel Information | https://travel.dot.nd.gov | Agency terms | North Dakota |
| ALDOT ALGO Traffic | https://algotraffic.com | Agency terms | Alabama, public cameras only; the website's public map data |
| ODOT OKTraffic | https://oktraffic.org | Agency terms | Oklahoma live streams |
| KYTC / TRIMARC | https://www.trimarc.org | Agency terms | Kentucky (Louisville and Northern Kentucky) |
| SDDOT SD511 | https://sd511.org | Agency terms | South Dakota |
| Seattle DOT | https://web.seattle.gov/travelers | City terms | Seattle city cameras |
| City of Salem | https://www.cityofsalem.net | City terms | Salem, Oregon |
| City of Loveland | https://www.lovgov.org | City terms | Loveland, Colorado |
| Puerto Rico ACT | https://its.act.pr.gov | Agency terms | Puerto Rico |
| USGS volcano webcams | https://avo-volcview.wr.usgs.gov | Public domain (US Federal) | Alaska, Cascades and Hawaii volcano cameras run by USGS |
| City of Surrey | https://www.surrey.ca | City open data terms | Surrey, British Columbia |
| York Region | https://www.york.ca | Open Government Licence - York Region | York Region, Ontario |
| TII Traffic | https://traffic.tii.ie | Agency terms | Ireland national roads |
| Statens vegvesen | https://www.vegvesen.no | NLOD | Norway road cameras |
| BayernInfo | https://www.bayerninfo.de | Agency terms | Bavaria road cameras |
| CITA | https://www.cita.lu | CC0 | Luxembourg motorways |
| Bison Futé | https://www.bison-fute.gouv.fr | Etalab / agency terms | French national road cameras not already carried |
| Open Data Hub South Tyrol | https://opendatahub.com | CC0 (per item) | South Tyrol webcams marked CC0 only |
| SANRAL i-traffic | https://www.i-traffic.co.za | Agency terms | South Africa national roads |
| Horizons Regional Council | https://www.horizons.govt.nz | Council terms | Manawatu-Whanganui river and coast cameras |
| GeoNet | https://www.geonet.org.nz | CC BY 4.0 | New Zealand volcano cameras |
| Ho Chi Minh City DOT | https://giaothong.hochiminhcity.gov.vn | Agency terms | Ho Chi Minh City traffic cameras |
| Ishikawa Prefecture | https://douro.pref.ishikawa.lg.jp | Prefecture terms | Road cameras |
| Toyama Prefecture | https://toyama-douro.toyama.toyama.jp | Prefecture terms | Road cameras |
| Fukui Prefecture | https://www.hozen.pref.fukui.lg.jp/hozen/yuki/ | Prefecture terms | Road cameras; NEXCO-provided frames are credited on the image |
| Hiroshima DoboX | https://hiroshima-dobox.jp | CC BY 4.0 (camera register); images the prefecture's | Hiroshima road and town cameras |
| Gresik Regency | https://cctvkanjeng.gresikkab.go.id | Regency terms | Gresik, Indonesia, live streams |
| Busan ITS | https://its.busan.go.kr | City terms | Busan live streams |
| Ulsan ITS | https://www.its.ulsan.kr | City terms | Ulsan live streams |
| Japan Meteorological Agency | https://www.data.jma.go.jp/vois/data/obs/volcam/volcam.php | Public Data License 1.0 (出典：気象庁ホームページ) | Volcano cameras; current frame looked up when a camera is opened (`cctv_live_lookup.py`) |
| Seoul TOPIS | https://topis.seoul.go.kr | City terms | Seoul live streams; looked up when a camera is opened |
| Gyeonggi-do GITS | https://gits.gg.go.kr | Province terms | Gyeonggi live streams; looked up when a camera is opened |

---

## Contact

If you represent a data provider and have concerns about how ShadowBroker
uses your data, please open an issue or contact the maintainer at
`bigbodycobain@gmail.com`. We will respond promptly and, if needed, adjust
usage or remove the source.

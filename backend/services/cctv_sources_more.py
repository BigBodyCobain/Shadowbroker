"""More public camera feeds: US states and cities, and other countries.

Every source here is a camera list its owner publishes for the public map on
its own website or open-data portal. Each was checked in Dec 2026 from outside
its home region with ShadowBroker's normal fetcher: the list answered, the
cameras carry coordinates, and sample pictures or streams played.

Media is only kept when it sits on a host listed in ``MORE_CCTV_MEDIA_HOSTS``
(the router adds those to its proxy allow-list), so a change to an upstream
list cannot widen what the media proxy will fetch.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, Iterable, List
from urllib.parse import urlparse, urlunparse

from services import cctv_pipeline as _cp

logger = logging.getLogger(__name__)

# Hosts the cameras below are served from. Exact hosts, or a parent domain
# where an agency spreads cameras over numbered subdomains of its own.
MO_STREAM_HOSTS = (
    "6b0f0009ce3a0.streamlock.net",
    "6b0f035796885.streamlock.net",
    "6ae605e8ad364.streamlock.net",
    "6af82f7536985.streamlock.net",
    "6aff3e934733d.streamlock.net",
    "6af22169071b1.streamlock.net",
    "6ae15a015eed4.streamlock.net",
    "6b0f0398b91a8.streamlock.net",
    "6b0f02fe7c5be.streamlock.net",
    "6b0f00545f2b1.streamlock.net",
)
# Image hosts of the CC0 webcams in South Tyrol's Open Data Hub catalogue.
SOUTH_TYROL_MEDIA_HOSTS = (
    "www.autobrennero.it",
    "wtvthmb.feratel.com",
    "live-image.panomax.com",
    "panodata.panomax.com",
    "vrealcam.com",
    "webcams.kronplatz.com",
)
BUSAN_STREAM_HOSTS = tuple(f"its-stream{n}.busan.go.kr" for n in range(1, 10))

MORE_CCTV_MEDIA_HOSTS = (
    "nysdot.skyvdn.com",              # New York State (HLS)
    "www.trimarc.org",                # Kentucky / Louisville TRIMARC
    *MO_STREAM_HOSTS,                 # Missouri MoDOT (HLS)
    "stream.oktraffic.org",           # Oklahoma (HLS)
    "sd.cdn.iteris-atis.com",         # South Dakota
    "api.algotraffic.com",            # Alabama
    "itscameras.dot.state.oh.us",     # Ohio
    "www.dot.nd.gov",                 # North Dakota
    "egov.cityofsalem.net",           # Salem OR
    "maps.cityofloveland.org",        # Loveland CO
    "irecam.carsprogram.org",         # Ireland TII
    "kamera.atlas.vegvesen.no",       # Norway Statens vegvesen
    "www.bayerninfo.de",              # Bavaria BayernInfo
    "www.cita.lu",                    # Luxembourg CITA
    "www.bison-fute.gouv.fr",         # France Bison Futé
    *SOUTH_TYROL_MEDIA_HOSTS,         # South Tyrol / Dolomites (Open Data Hub, CC0)
    "www.i-traffic.co.za",            # South Africa SANRAL
    "its.act.pr.gov",                 # Puerto Rico
    "stcameleonprod.blob.core.windows.net",  # City of Surrey BC (its own storage account)
    "cosmos.surrey.ca",               # City of Surrey BC
    "ww5.yorkmaps.ca",                # York Region ON
    "images.geonet.org.nz",           # GeoNet volcano cameras
    "www.horizons.govt.nz",           # Horizons Regional Council NZ
    "avo-volcview.wr.usgs.gov",       # USGS volcano webcams
    "giaothong.hochiminhcity.gov.vn", # Ho Chi Minh City
    "douro.pref.ishikawa.lg.jp",      # Ishikawa
    "toyama-douro.toyama.toyama.jp",  # Toyama
    "www.hozen.pref.fukui.lg.jp",     # Fukui
    "www.roadnavi.pref.hiroshima.lg.jp",
    "www.town.kitahiroshima.lg.jp",   # Hiroshima
    "cctvkanjeng.gresikkab.go.id",    # Gresik (HLS)
    *BUSAN_STREAM_HOSTS,              # Busan (HLS)
    "webcctv.its.ulsan.kr",           # Ulsan (HLS)
)
MORE_CCTV_HLS_HOSTS = ("nysdot.skyvdn.com", *MO_STREAM_HOSTS, "stream.oktraffic.org",
                       "cctvkanjeng.gresikkab.go.id", *BUSAN_STREAM_HOSTS,
                       "webcctv.its.ulsan.kr")


def _host_in(host: str, allowed: Iterable[str]) -> bool:
    host = str(host or "").strip().lower()
    return bool(host) and any(host == a or host.endswith(f".{a}") for a in allowed)


def _media_on(raw: Any, hosts: Iterable[str], *, upgrade_http: bool = False, port: int | None = None) -> str:
    """The URL as https if its host is one of `hosts`, else ''.

    Only the standard port is accepted, unless the source serves all its
    streams on one fixed port, given as `port`.
    """
    parsed = urlparse(str(raw or "").strip())
    scheme = parsed.scheme.lower()
    if scheme == "http" and upgrade_http:
        scheme = "https"
    if scheme != "https" or parsed.username or parsed.password:
        return ""
    host = str(parsed.hostname or "").lower()
    if not _host_in(host, hosts):
        return ""
    if parsed.port not in (None, 443, port):
        return ""
    netloc = f"{host}:{port}" if port and parsed.port == port else host
    return urlunparse(parsed._replace(scheme="https", netloc=netloc))


def _camera(cam_id: str, agency: str, coords, label: str, url: str, media_type: str) -> Dict[str, Any]:
    return {
        "id": cam_id,
        "source_agency": agency,
        "lat": coords[0],
        "lon": coords[1],
        "direction_facing": (label.strip() or f"{agency} camera")[:120],
        "media_url": url,
        "media_type": media_type,
        "refresh_rate_seconds": 60,
    }


def _point(geometry: Any, bounds):
    coords_raw = (geometry or {}).get("coordinates") if isinstance(geometry, dict) else None
    if not isinstance(coords_raw, list) or len(coords_raw) < 2:
        return None
    return _cp._lat_lon_in(coords_raw[1], coords_raw[0], bounds)


def _features(data: Any) -> list:
    features = data.get("features") if isinstance(data, dict) else None
    return features if isinstance(features, list) else []


class CARS511xIngestor(_cp.BaseCCTVIngestor):
    """State 511 maps on the newer CARS "511x" camera API (New York; Minnesota has its own).

    Uses each camera's still preview, so the picture also loads on the public
    map; falls back to the HLS stream. Cameras owned by someone already carried
    by another source are skipped.
    """

    def __init__(self, api_url: str, id_prefix: str, agency: str, bounds, still_prefix: str,
                 hls_hosts: Iterable[str], skip_owners: Iterable[str] = ()):
        self.api_url = api_url
        self.id_prefix = id_prefix
        self.agency = agency
        self.bounds = bounds
        self.still_prefix = still_prefix
        self.hls_hosts = tuple(hls_hosts)
        self.skip_owners = {o.lower() for o in skip_owners}

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.api_url, timeout=40, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[int] = set()
        for feat in _features(data):
            props = (feat.get("properties") if isinstance(feat, dict) else None) or {}
            cam_id = props.get("id")
            if not isinstance(cam_id, int) or isinstance(cam_id, bool) or cam_id in seen:
                continue
            if props.get("public") is False or str(props.get("cameraOwner") or "").lower() in self.skip_owners:
                continue
            coords = _point(feat.get("geometry"), self.bounds)
            if not coords:
                continue
            media = None
            for view in props.get("views") or []:
                if not isinstance(view, dict) or view.get("broken"):
                    continue
                for candidate in (view.get("videoPreviewUrl"), view.get("url")):
                    url = str(candidate or "").strip()
                    if url.startswith(self.still_prefix) and re.fullmatch(r"[\w./:-]+", url):
                        media = (url, "image")
                        break
                if media:
                    break
                hls = _media_on(view.get("url"), self.hls_hosts)
                if view.get("type") == "WMP" and hls.endswith("/playlist.m3u8"):
                    media = (hls, "hls")
                    break
            if not media:
                continue
            seen.add(cam_id)
            cameras.append(_camera(f"{self.id_prefix}-{cam_id}", self.agency, coords,
                                   str(props.get("name") or ""), *media))
        logger.info("CARS511xIngestor[%s]: parsed %s cameras", self.id_prefix, len(cameras))
        return cameras


class KentuckyKYTCIngestor(_cp.BaseCCTVIngestor):
    """Kentucky KYTC (GoKY) traffic cameras from its public ArcGIS layer (~250 TRIMARC stills)."""

    URL = ("https://services2.arcgis.com/CcI36Pduqd0OR4W9/ArcGIS/rest/services/"
           "trafficCamerasCur_Prd/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson")
    BOUNDS = (36.4, 39.2, -89.6, -81.9)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=40, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for feat in _features(data):
            props = (feat.get("properties") if isinstance(feat, dict) else None) or {}
            # TRIMARC serves the picture over https too; the feed spells http.
            url = _media_on(props.get("snapshot"), ("www.trimarc.org",), upgrade_http=True)
            match = re.fullmatch(r"https://www\.trimarc\.org/images/milestone/([\w-]+)\.jpg", url)
            if not match or match.group(1) in seen:
                continue
            coords = _cp._lat_lon_in(props.get("latitude"), props.get("longitude"), self.BOUNDS)
            if not coords:
                continue
            seen.add(match.group(1))
            cameras.append(_camera(f"KYTC-{match.group(1)}", "Kentucky KYTC", coords,
                                   str(props.get("description") or ""), url, "image"))
        logger.info("KentuckyKYTCIngestor: parsed %s cameras", len(cameras))
        return cameras


class MissouriMoDOTIngestor(_cp.BaseCCTVIngestor):
    """Missouri MoDOT Traveler Information live streams (~800 HLS)."""

    URL = "https://traveler.modot.org/timconfig/feed/desktop/StreamingCams2.json"
    BOUNDS = (35.9, 40.7, -95.8, -89.0)

    def fetch_data(self) -> List[Dict[str, Any]]:
        rows = _cp._get_feed_json(self.URL, timeout=40, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict) or row.get("err"):
                continue
            url = _media_on(row.get("html"), MO_STREAM_HOSTS)
            match = re.fullmatch(r"https://[\w.]+/live/([^/?#]+)\.stream/playlist\.m3u8", url)
            if not match or match.group(1) in seen:
                continue
            coords = _cp._lat_lon_in(row.get("y"), row.get("x"), self.BOUNDS)
            if not coords:
                continue
            seen.add(match.group(1))
            label = str(row.get("location") or match.group(1)).replace("_", " ")
            cam_id = re.sub(r"[^\w.-]", "_", match.group(1))
            cameras.append(_camera(f"MODOT-{cam_id}", "Missouri MoDOT", coords, label,
                                   url.replace("@", "%40"), "hls"))
        logger.info("MissouriMoDOTIngestor: parsed %s cameras", len(cameras))
        return cameras


class OklahomaOKTrafficIngestor(_cp.BaseCCTVIngestor):
    """Oklahoma ODOT OKTraffic web cameras (~480 HLS), same query the public map makes."""

    URL = ("https://oktraffic.org/api/CameraPoles?filter=%7B%22include%22%3A%5B%7B%22relation%22%3A"
           "%22mapCameras%22%2C%22scope%22%3A%7B%22include%22%3A%22streamDictionary%22%2C%22where%22"
           "%3A%7B%22status%22%3A%7B%22neq%22%3A%22Out%20Of%20Service%22%7D%2C%22type%22%3A%22Web%22"
           "%2C%22blockAtis%22%3A%7B%22neq%22%3A%221%22%7D%7D%7D%7D%5D%7D")
    BOUNDS = (33.6, 37.1, -103.1, -94.4)

    def fetch_data(self) -> List[Dict[str, Any]]:
        poles = _cp._get_feed_json(self.URL, timeout=40, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for pole in poles if isinstance(poles, list) else []:
            for cam in (pole.get("mapCameras") if isinstance(pole, dict) else None) or []:
                if not isinstance(cam, dict) or str(cam.get("blockAtis") or "0") != "0":
                    continue
                stream = cam.get("streamDictionary") or {}
                url = _media_on(stream.get("streamSrc"), ("stream.oktraffic.org",))
                match = re.fullmatch(r"https://stream\.oktraffic\.org/[\w-]+/([0-9a-f]+)\.stream/playlist\.m3u8", url)
                if not match or match.group(1) in seen:
                    continue
                coords = _cp._lat_lon_in(cam.get("latitude"), cam.get("longitude"), self.BOUNDS)
                if not coords:
                    continue
                seen.add(match.group(1))
                cameras.append(_camera(f"OKDOT-{match.group(1)}", "Oklahoma ODOT", coords,
                                       str(cam.get("location") or ""), url, "hls"))
        logger.info("OklahomaOKTrafficIngestor: parsed %s cameras", len(cameras))
        return cameras


class IterisSiteViewsIngestor(_cp.BaseCCTVIngestor):
    """Iteris 511 maps whose camera layer lists several views per site (South Dakota)."""

    def __init__(self, url: str, id_prefix: str, agency: str, media_host: str, bounds):
        self.url = url
        self.id_prefix = id_prefix
        self.agency = agency
        self.media_host = media_host
        self.bounds = bounds

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.url, timeout=40)
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for feat in _features(data):
            if not isinstance(feat, dict):
                continue
            site = str(feat.get("id") or "")
            props = feat.get("properties") or {}
            coords = _point(feat.get("geometry"), self.bounds)
            if not re.fullmatch(r"\w+", site) or not coords:
                continue
            for view in props.get("cameras") or []:
                if not isinstance(view, dict):
                    continue
                url = _media_on(view.get("image"), (self.media_host,))
                if not re.search(r"/camera_images/\w+/\w+/latest\.jpg$", url) or "unavail" in url:
                    continue
                cam_id = f"{site}_{view.get('id')}"
                if not re.fullmatch(r"\w+", cam_id) or cam_id in seen:
                    continue
                seen.add(cam_id)
                label = str(view.get("description") or props.get("name") or "")
                cameras.append(_camera(f"{self.id_prefix}-{cam_id}", self.agency, coords, label, url, "image"))
        logger.info("IterisSiteViewsIngestor[%s]: parsed %s cameras", self.id_prefix, len(cameras))
        return cameras


class AlabamaALGOIngestor(_cp.BaseCCTVIngestor):
    """Alabama ALGO Traffic (ALDOT) public cameras (~610 stills, also HLS)."""

    URL = "https://api.algotraffic.com/v4.0/Cameras"
    BOUNDS = (30.1, 35.1, -88.6, -84.8)

    def fetch_data(self) -> List[Dict[str, Any]]:
        rows = _cp._get_feed_json(self.URL, timeout=40, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[int] = set()
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict) or row.get("accessLevel") != "Public":
                continue
            cam_id = row.get("id")
            if not isinstance(cam_id, int) or isinstance(cam_id, bool) or cam_id in seen:
                continue
            url = _media_on(row.get("snapshotImageUrl"), ("api.algotraffic.com",))
            if url != f"https://api.algotraffic.com/v4/Cameras/{cam_id}/snapshot.jpg":
                continue
            loc = row.get("location") or {}
            coords = _cp._lat_lon_in(loc.get("latitude"), loc.get("longitude"), self.BOUNDS)
            if not coords:
                continue
            seen.add(cam_id)
            label = " @ ".join(str(loc.get(k) or "").strip() for k in ("displayRouteDesignator", "displayCrossStreet")
                               if str(loc.get(k) or "").strip())
            cameras.append(_camera(f"ALGO-{cam_id}", "Alabama ALDOT (ALGO Traffic)", coords, label, url, "image"))
        logger.info("AlabamaALGOIngestor: parsed %s cameras", len(cameras))
        return cameras


class OhioOHGOIngestor(_cp.BaseCCTVIngestor):
    """Ohio ODOT OHGO cameras (~1,100 stills), from the same map query ohgo.com makes."""

    URL = ("https://api.ohgo.com/roadmarkers/TrafficSpeedAndAlertMarkers?pointData=%7B%22lowLongitude%22"
           "%3A-89.66,%22highLongitude%22%3A-77.75,%22lowLatitude%22%3A34.02,%22highLatitude%22%3A44.42,"
           "%22routeDirection%22%3A%22%22,%22routeName%22%3A%22%22%7D")
    BOUNDS = (38.3, 42.4, -84.9, -80.4)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=40, headers={"Accept": "application/json"})
        markers = data.get("CameraMarkers") if isinstance(data, dict) else None
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for marker in markers if isinstance(markers, list) else []:
            if not isinstance(marker, dict):
                continue
            coords = _cp._lat_lon_in(marker.get("Latitude"), marker.get("Longitude"), self.BOUNDS)
            if not coords:
                continue
            for view in marker.get("Cameras") or []:
                # TRIMARC cameras near Cincinnati come from the Kentucky source.
                url = _media_on((view or {}).get("LargeURL"), ("itscameras.dot.state.oh.us",))
                match = re.fullmatch(r"https://itscameras\.dot\.state\.oh\.us/images/([\w/.-]+)\.jpg", url)
                if not match or match.group(1) in seen:
                    continue
                seen.add(match.group(1))
                direction = str(view.get("Direction") or "").strip()
                label = str(marker.get("Location") or "") + (f" ({direction})" if direction and direction != "View" else "")
                cam_id = re.sub(r"[^\w.-]", "_", match.group(1))
                cameras.append(_camera(f"OHGO-{cam_id}", "Ohio ODOT (OHGO)", coords, label, url, "image"))
        logger.info("OhioOHGOIngestor: parsed %s cameras", len(cameras))
        return cameras


class NorthDakotaIngestor(_cp.BaseCCTVIngestor):
    """North Dakota NDDOT travel-information cameras (~610 road views; pavement views skipped)."""

    URL = "https://travelfiles.dot.nd.gov/geojson/cameras/cameras.json"
    BOUNDS = (45.9, 49.1, -104.1, -96.5)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=40)
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for feat in _features(data):
            props = (feat.get("properties") if isinstance(feat, dict) else None) or {}
            coords = _point(feat.get("geometry"), self.BOUNDS)
            if not coords:
                continue
            for view in props.get("Cameras") or []:
                if not isinstance(view, dict) or str(view.get("Direction") or "").lower() == "pavement":
                    continue
                url = _media_on(view.get("FullPath"), ("www.dot.nd.gov",))
                match = re.fullmatch(r"https://www\.dot\.nd\.gov/travel-info/cameras/([\w-]+)\.jpg", url)
                if not match or match.group(1) in seen:
                    continue
                seen.add(match.group(1))
                cameras.append(_camera(f"NDDOT-{match.group(1)}", "North Dakota NDDOT", coords,
                                       str(view.get("Description") or ""), url, "image"))
        logger.info("NorthDakotaIngestor: parsed %s cameras", len(cameras))
        return cameras


class SeattleSDOTIngestor(_cp.BaseCCTVIngestor):
    """City of Seattle SDOT traffic cameras (~400 stills); WSDOT's are skipped (own source)."""

    URL = "https://web.seattle.gov/Travelers/api/Map/Data?zoomId=18&type=2"
    BOUNDS = (47.4, 47.8, -122.5, -122.2)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=30, headers={"Accept": "application/json"})
        features = data.get("Features") if isinstance(data, dict) else None
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for feat in features if isinstance(features, list) else []:
            point = (feat or {}).get("PointCoordinate") if isinstance(feat, dict) else None
            if not isinstance(point, list) or len(point) < 2:
                continue
            coords = _cp._lat_lon_in(point[0], point[1], self.BOUNDS)  # [lat, lon]
            if not coords:
                continue
            for cam in feat.get("Cameras") or []:
                if not isinstance(cam, dict) or cam.get("Type") != "sdot":
                    continue
                image = str(cam.get("ImageUrl") or "")
                cam_id = str(cam.get("Id") or "")
                if not re.fullmatch(r"[\w-]+\.jpg", image) or not re.fullmatch(r"[\w-]+", cam_id) or cam_id in seen:
                    continue
                seen.add(cam_id)
                cameras.append(_camera(f"SDOT-{cam_id}", "Seattle SDOT", coords, str(cam.get("Description") or ""),
                                       f"https://www.seattle.gov/trafficcams/images/{image}", "image"))
        logger.info("SeattleSDOTIngestor: parsed %s cameras", len(cameras))
        return cameras


class ArcGISCityCamerasIngestor(_cp.BaseCCTVIngestor):
    """A city's public ArcGIS traffic-camera layer (GeoJSON), one camera per image field."""

    def __init__(self, url: str, id_prefix: str, agency: str, bounds, name_field: str,
                 image_fields: Iterable[str], media_host: str, *, offline_field: str = ""):
        self.url = url
        self.id_prefix = id_prefix
        self.agency = agency
        self.bounds = bounds
        self.name_field = name_field
        self.image_fields = tuple(image_fields)
        self.media_host = media_host
        self.offline_field = offline_field

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.url, timeout=30, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for feat in _features(data):
            props = (feat.get("properties") if isinstance(feat, dict) else None) or {}
            if self.offline_field and str(props.get(self.offline_field) or "").lower() in {"yes", "offline", "true"}:
                continue
            coords = _point(feat.get("geometry"), self.bounds)
            if not coords:
                continue
            for field in self.image_fields:
                url = _media_on(props.get(field), (self.media_host,))
                if not url or url in seen:
                    continue
                seen.add(url)
                key = re.sub(r"[^\w]", "", urlparse(url).path.rsplit("/", 1)[-1])
                label = str(props.get(self.name_field) or "")
                if len(self.image_fields) > 1:
                    label = f"{label} ({field})"
                cameras.append(_camera(f"{self.id_prefix}-{key[:60]}", self.agency, coords, label, url, "image"))
        logger.info("ArcGISCityCamerasIngestor[%s]: parsed %s cameras", self.id_prefix, len(cameras))
        return cameras


# --------------------------------------------------------------------------
# Europe
# --------------------------------------------------------------------------


class NorwayVegvesenIngestor(_cp.BaseCCTVIngestor):
    """Norway Statens vegvesen road-camera stills (~900), from its public DATEX WFS (NLOD licence)."""

    URL = ("https://ogckart-sn1.atlas.vegvesen.no/ows?service=WFS&version=2.0.0&request=GetFeature"
           "&typeNames=datex_3_1:CctvSimple_v2&outputFormat=application/json&srsName=EPSG:4326")
    BOUNDS = (57.8, 71.3, 4.0, 31.5)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=60, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for feat in _features(data):
            props = (feat.get("properties") if isinstance(feat, dict) else None) or {}
            if props.get("STATUS_STILL_IMAGE_AVAILABILITY") != "videoOrImagesAvailable":
                continue
            cam_id = str(props.get("CAMERA_ID") or "")
            url = _media_on(props.get("STILL_IMAGE_URL"), ("kamera.atlas.vegvesen.no",))
            if not re.fullmatch(r"\w+", cam_id) or cam_id in seen or url != f"https://kamera.atlas.vegvesen.no/api/images/{cam_id}":
                continue
            coords = _point(feat.get("geometry"), self.BOUNDS)
            if not coords:
                continue
            seen.add(cam_id)
            label = " - ".join(str(props.get(k) or "").strip() for k in ("ROAD_NUMBER", "DESCRIPTION", "ORIENTATION_DESCRIPTION")
                               if str(props.get(k) or "").strip())
            cameras.append(_camera(f"NOVEG-{cam_id}", "Statens vegvesen (Norway)", coords, label, url, "image"))
        logger.info("NorwayVegvesenIngestor: parsed %s cameras", len(cameras))
        return cameras


class BayernInfoIngestor(_cp.BaseCCTVIngestor):
    """BayernInfo (Bavarian traffic ministry) webcams, plus the Tyrol/Salzburg/Carinthia
    regional-road cameras it carries. ASFINAG motorway cameras are skipped (own source)."""

    URL = "https://www.bayerninfo.de/cam/listOfWebcamsV3.json"
    BOUNDS = (46.3, 50.6, 8.9, 15.1)
    _PATH = re.compile(r"bi/jpg/[\w.-]+\.jpg|asfinag/LT_\d+")

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=40, headers={"Accept": "application/json"})
        found: List[dict] = []
        stack = [data] if isinstance(data, dict) else []
        while stack:
            group = stack.pop()
            found.extend(w for w in group.get("webcams") or [] if isinstance(w, dict))
            stack.extend(g for g in reversed(group.get("groups") or []) if isinstance(g, dict))
        cameras: List[Dict[str, Any]] = []
        seen: set[int] = set()
        for cam in found:
            cam_id, path = cam.get("id"), str(cam.get("url") or "")
            if not isinstance(cam_id, int) or isinstance(cam_id, bool) or cam_id in seen:
                continue
            if not self._PATH.fullmatch(path) or ".." in path:
                continue
            coords = _cp._lat_lon_in(cam.get("lat"), cam.get("lon"), self.BOUNDS)
            if not coords:
                continue
            seen.add(cam_id)
            label = str(cam.get("route") or "")
            if cam.get("direction"):
                label = f"{label} (towards {cam['direction']})"
            cameras.append(_camera(f"BAYERN-{cam_id}", "BayernInfo", coords, label,
                                   f"https://www.bayerninfo.de/cam/{path}", "image"))
        logger.info("BayernInfoIngestor: parsed %s cameras", len(cameras))
        return cameras


class LuxembourgCITAIngestor(_cp.BaseCCTVIngestor):
    """Luxembourg CITA motorway cameras (~95) from its open KML (CC0)."""

    URL = "https://www.cita.lu/kml/cameras.kml"
    BOUNDS = (49.4, 50.2, 5.7, 6.6)

    def fetch_data(self) -> List[Dict[str, Any]]:
        import defusedxml.ElementTree as ET

        resp = _cp.fetch_with_curl(self.URL, timeout=30, headers={"Accept": "application/vnd.google-earth.kml+xml"})
        if resp is None or getattr(resp, "status_code", 0) != 200:
            logger.warning("CITA KML returned HTTP %s", getattr(resp, "status_code", None))
            return []
        try:
            body = getattr(resp, "content", None) or str(getattr(resp, "text", "")).encode("utf-8")
            root = ET.fromstring(body)
        except Exception:
            logger.warning("CITA KML did not parse")
            return []
        ns = "{http://www.opengis.net/kml/2.2}"
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for mark in root.iter(f"{ns}Placemark"):
            match = re.fullmatch(r"camera_(\d+)", str(mark.get("id") or ""))
            coords_text = (mark.findtext(f"{ns}Point/{ns}coordinates") or "").strip().split(",")
            if not match or match.group(1) in seen or len(coords_text) < 2:
                continue
            coords = _cp._lat_lon_in(coords_text[1], coords_text[0], self.BOUNDS)
            if not coords:
                continue
            seen.add(match.group(1))
            cameras.append(_camera(f"CITA-{match.group(1)}", "CITA (Luxembourg)", coords,
                                   str(mark.findtext(f"{ns}name") or ""),
                                   f"https://www.cita.lu/info_trafic/cameras/images/cccam_{match.group(1)}.jpg", "image"))
        logger.info("LuxembourgCITAIngestor: parsed %s cameras", len(cameras))
        return cameras


def _lambert93_to_lat_lon(x: float, y: float) -> tuple[float, float]:
    """RGF93 / Lambert-93 (EPSG:2154) to WGS84 latitude/longitude, in degrees."""
    import math

    a, e = 6378137.0, 0.0818191910428158
    lon0, lat0, lat1, lat2 = map(math.radians, (3.0, 46.5, 49.0, 44.0))
    x0, y0 = 700000.0, 6600000.0

    def m(phi):
        return math.cos(phi) / math.sqrt(1 - (e * math.sin(phi)) ** 2)

    def t(phi):
        es = e * math.sin(phi)
        return math.tan(math.pi / 4 - phi / 2) / ((1 - es) / (1 + es)) ** (e / 2)

    n = (math.log(m(lat1)) - math.log(m(lat2))) / (math.log(t(lat1)) - math.log(t(lat2)))
    f = m(lat1) / (n * t(lat1) ** n)
    rho0 = a * f * t(lat0) ** n
    dx, dy = x - x0, rho0 - (y - y0)
    rho = math.copysign(math.hypot(dx, dy), n)
    tt = (rho / (a * f)) ** (1 / n)
    lon = math.atan2(dx, dy) / n + lon0
    phi = math.pi / 2 - 2 * math.atan(tt)
    for _ in range(10):
        es = e * math.sin(phi)
        phi = math.pi / 2 - 2 * math.atan(tt * ((1 - es) / (1 + es)) ** (e / 2))
    return math.degrees(phi), math.degrees(lon)


def _paris_stamp(epoch_ms: int) -> str:
    """yyyyMMdd-HHmmss in French local time (EU summer-time rule), as Bison Futé names its builds."""
    from datetime import datetime, timedelta, timezone

    utc = datetime.fromtimestamp(epoch_ms / 1000, tz=timezone.utc)

    def last_sunday(month: int) -> datetime:
        day = datetime(utc.year, month, 31, 1, tzinfo=timezone.utc)
        return day - timedelta(days=(day.weekday() + 1) % 7)

    offset = 2 if last_sunday(3) <= utc < last_sunday(10) else 1
    return (utc + timedelta(hours=offset)).strftime("%Y%m%d-%H%M%S")


class BisonFuteIngestor(_cp.BaseCCTVIngestor):
    """France's national Bison Futé road cameras: every DIR road directorate and the
    motorway companies. DIR Est, DIR Centre-Est and APRR are skipped (own sources)."""

    BASE = "https://www.bison-fute.gouv.fr"
    SKIP_OPERATORS = {"DIRE", "DIRCE", "APRR"}
    BOUNDS = (41.2, 51.2, -5.3, 9.7)

    def fetch_data(self) -> List[Dict[str, Any]]:
        stamp = _cp._get_feed_json(f"{self.BASE}/data/iteration/date.json", timeout=20)
        if not isinstance(stamp, list) or not stamp or not isinstance(stamp[0], (int, float)) or isinstance(stamp[0], bool):
            return []
        data = _cp._get_feed_json(
            f"{self.BASE}/data/data-{_paris_stamp(int(stamp[0]))}/trafic/maintenant/camerasOL6/camerasOL6.json",
            timeout=30, headers={"Accept": "application/json"})
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for feat in _features(data):
            props = (feat.get("properties") if isinstance(feat, dict) else None) or {}
            cam_id = str(feat.get("id") or "")
            if not re.fullmatch(r"[\w-]+", cam_id) or cam_id in seen or props.get("fluxCameraOk") is False:
                continue
            operator = str(props.get("gestionnaire") or "")
            if operator in self.SKIP_OPERATORS:
                continue
            source = str(props.get("sourceFlux") or "")
            match = re.fullmatch(r"camera-upload/[\w-]+\.(mp4|png|jpe?g)", source)
            coords_raw = (feat.get("geometry") or {}).get("coordinates")
            if not match or not isinstance(coords_raw, list) or len(coords_raw) < 2:
                continue
            try:
                lat, lon = _lambert93_to_lat_lon(float(coords_raw[0]), float(coords_raw[1]))
            except (TypeError, ValueError, ZeroDivisionError):
                continue
            coords = _cp._lat_lon_in(lat, lon, self.BOUNDS)
            if not coords:
                continue
            seen.add(cam_id)
            label = str(props.get("libelleCamera") or "") + (f" ({operator})" if operator else "")
            cameras.append(_camera(f"BISON-{cam_id}", "Bison Futé (France)", coords, label,
                                   f"{self.BASE}/{source}", "video" if match.group(1) == "mp4" else "image"))
        logger.info("BisonFuteIngestor: parsed %s cameras", len(cameras))
        return cameras


class SouthTyrolWebcamsIngestor(_cp.BaseCCTVIngestor):
    """South Tyrol / Dolomites webcams from the Open Data Hub catalogue: only active,
    CC0-licensed entries whose picture is a direct image (A22 motorway, ski and valley cams)."""

    URL = ("https://tourism.api.opendatahub.com/v1/WebcamInfo?pagesize=2100"
           "&fields=Id,Shortname,GpsInfo,WebCamProperties,Source,LicenseInfo,Active")
    BOUNDS = (45.6, 47.2, 10.3, 12.6)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=60, headers={"Accept": "application/json"})
        items = data.get("Items") if isinstance(data, dict) else None
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict) or item.get("Active") is not True:
                continue
            if str((item.get("LicenseInfo") or {}).get("License") or "") != "CC0":
                continue
            url = _media_on((item.get("WebCamProperties") or {}).get("WebcamUrl"), SOUTH_TYROL_MEDIA_HOSTS)
            if not url or not re.search(r"\.(jpe?g|png)$", urlparse(url).path, re.IGNORECASE):
                continue
            key = re.sub(r"[^\w-]", "_", str(item.get("Id") or ""))[:60]
            gps = (item.get("GpsInfo") or [None])[0] or {}
            coords = _cp._lat_lon_in(gps.get("Latitude"), gps.get("Longitude"), self.BOUNDS)
            if not key or key in seen or not coords:
                continue
            seen.add(key)
            agency = "Autostrada del Brennero (A22)" if item.get("Source") == "a22" else "South Tyrol webcams (Open Data Hub)"
            cameras.append(_camera(f"STYROL-{key}", agency, coords, str(item.get("Shortname") or ""), url, "image"))
        logger.info("SouthTyrolWebcamsIngestor: parsed %s cameras", len(cameras))
        return cameras


# --------------------------------------------------------------------------
# Africa, the Americas outside the US mainland, Oceania; volcano cameras
# --------------------------------------------------------------------------


class SouthAfricaITrafficIngestor(_cp.BaseCCTVIngestor):
    """SANRAL i-TRAFFIC cameras in Gauteng, Western Cape, KwaZulu-Natal and Eastern Cape (~1,240).

    Same 511 list feed as the IBI sites, in an older row shape (plain latitude/longitude).
    """

    BASE = "https://www.i-traffic.co.za"
    BOUNDS = (-35.0, -22.0, 16.0, 33.0)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(
            f"{self.BASE}/List/GetData/Cameras", method="POST", json_data={"draw": 1, "start": 0, "length": 2000},
            timeout=40, headers={"Accept": "application/json", "Referer": f"{self.BASE}/cctv", "Origin": self.BASE})
        rows = data.get("data") if isinstance(data, dict) else None
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict) or row.get("blocked") or row.get("displayCamera") is False:
                continue
            cam_id = str(row.get("DT_RowId") or "")
            if not re.fullmatch(r"\d+--\d+", cam_id) or cam_id in seen:
                continue
            coords = _cp._lat_lon_in(row.get("latitude"), row.get("longitude"), self.BOUNDS)
            if not coords:
                continue
            seen.add(cam_id)
            label = " - ".join(str(row.get(k) or "").strip() for k in ("displayName", "region")
                               if str(row.get(k) or "").strip())
            cameras.append(_camera(f"ZAITRAFFIC-{cam_id}", "SANRAL i-TRAFFIC (South Africa)", coords, label,
                                   f"{self.BASE}/map/Cctv/{cam_id}", "image"))
        logger.info("SouthAfricaITrafficIngestor: parsed %s cameras", len(cameras))
        return cameras


class PuertoRicoACTIngestor(_cp.BaseCCTVIngestor):
    """Puerto Rico ACT/DTOP ITS highway cameras (~40)."""

    BASE = "https://its.act.pr.gov"
    BOUNDS = (17.8, 18.6, -67.4, -65.2)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(f"{self.BASE}/en/Default.aspx/GetCctv", method="POST", json_data={},
                                  timeout=30, headers={"Accept": "application/json"})
        rows = ((data or {}).get("d") or {}).get("Cctv") if isinstance(data, dict) else None
        cameras: List[Dict[str, Any]] = []
        seen: set[int] = set()
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict):
                continue
            cam_id, path = row.get("Id"), str(row.get("ImageUrl") or "")
            if not isinstance(cam_id, int) or isinstance(cam_id, bool) or cam_id in seen:
                continue
            if not re.fullmatch(r"/images/cameras/[\w.-]+\.jpg", path):
                continue
            coords = _cp._lat_lon_in(row.get("Latitude"), row.get("Longitude"), self.BOUNDS)
            if not coords:
                continue
            seen.add(cam_id)
            cameras.append(_camera(f"PRACT-{cam_id}", "Puerto Rico ACT", coords,
                                   str(row.get("LocationEn") or row.get("Name") or ""), f"{self.BASE}{path}", "image"))
        logger.info("PuertoRicoACTIngestor: parsed %s cameras", len(cameras))
        return cameras


class GeoNetVolcanoIngestor(_cp.BaseCCTVIngestor):
    """GeoNet volcano cameras, New Zealand and the Kermadec Islands (CC BY 4.0)."""

    BASE = "https://images.geonet.org.nz/volcano/cameras/"
    BOUNDS = (-48.0, -29.0, 165.0, -177.0 + 360)

    def fetch_data(self) -> List[Dict[str, Any]]:
        collections = _cp._get_feed_json(f"{self.BASE}all.json", timeout=30)
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for collection in collections if isinstance(collections, list) else []:
            for feat in _features(collection):
                if not isinstance(feat, dict):
                    continue
                cam_id = str(feat.get("id") or "")
                props = feat.get("properties") or {}
                path = str(props.get("latest-image-large") or "")
                coords_raw = (feat.get("geometry") or {}).get("coordinates")
                if not re.fullmatch(r"[\w-]+", cam_id) or cam_id in seen or not re.fullmatch(r"latest/[\w-]+\.jpg", path):
                    continue
                if not isinstance(coords_raw, list) or len(coords_raw) < 2:
                    continue
                # GeoNet lists [lat, lon]; the Kermadecs sit just east of the antimeridian.
                try:
                    lat, lon = float(coords_raw[0]), float(coords_raw[1]) % 360
                except (TypeError, ValueError):
                    continue
                if not _cp._lat_lon_in(lat, lon, self.BOUNDS):
                    continue
                seen.add(cam_id)
                cameras.append(_camera(f"GEONET-{cam_id}", "GeoNet (New Zealand)", (lat, lon if lon <= 180 else lon - 360),
                                       str(props.get("title") or ""), f"{self.BASE}{path}", "image"))
        logger.info("GeoNetVolcanoIngestor: parsed %s cameras", len(cameras))
        return cameras


class USGSAshcamIngestor(_cp.BaseCCTVIngestor):
    """USGS volcano observatory webcams (Alaska, Cascades, Hawaii), public domain. Only the
    USGS's own cameras with a picture from the last two days; FAA weather-camera mirrors skipped."""

    URL = "https://avo-volcview.wr.usgs.gov/ashcam-api/webcamApi/webcams"
    MAX_AGE_S = 2 * 86400

    def fetch_data(self, now: float | None = None) -> List[Dict[str, Any]]:
        import time

        now = time.time() if now is None else now
        data = _cp._get_feed_json(self.URL, timeout=40, headers={"Accept": "application/json"})
        rows = data.get("webcams") if isinstance(data, dict) else None
        cameras: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict) or row.get("faaInd") == "Y":
                continue
            code = str(row.get("webcamCode") or "")
            if not re.fullmatch(r"[\w-]+", code) or code in seen:
                continue
            try:
                if now - float(row.get("lastImageTimestamp") or 0) > self.MAX_AGE_S:
                    continue
            except (TypeError, ValueError):
                continue
            url = _media_on(row.get("currentImageUrl"), ("avo-volcview.wr.usgs.gov",))
            if not re.fullmatch(r"https://avo-volcview\.wr\.usgs\.gov/ashcam-api/images/webcams/[\w-]+/current\.jpe?g", url):
                continue
            coords = _cp._lat_lon_in(row.get("latitude"), row.get("longitude"), (-90, 90, -180, 180))
            if not coords or coords == (0.0, 0.0):
                continue
            seen.add(code)
            label = str(row.get("webcamName") or code) + (f" ({row['vName']})" if row.get("vName") else "")
            cameras.append(_camera(f"USGSCAM-{code}", "USGS volcano observatories", coords, label, url, "image"))
        logger.info("USGSAshcamIngestor: parsed %s cameras", len(cameras))
        return cameras


# --- Asia -----------------------------------------------------------------

class HoChiMinhCityIngestor(_cp.BaseCCTVIngestor):
    """Ho Chi Minh City Department of Transport traffic cameras (Vietnam)."""

    URL = "https://api.notis.vn/v4/cameras/bybbox?lat1=11.2&lng1=106.3&lat2=10.3&lng2=107.1"
    BOUNDS = (10.3, 11.2, 106.3, 107.1)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=25)
        cameras = []
        for row in data if isinstance(data, list) else []:
            cam_id = str((row or {}).get("_id") or "")
            if not re.fullmatch(r"[0-9a-f]{24}", cam_id):
                continue
            coords = _point(row.get("loc"), self.BOUNDS)
            if not coords:
                continue
            url = f"https://giaothong.hochiminhcity.gov.vn/render/ImageHandler.ashx?id={cam_id}"
            cameras.append(_camera(f"HCMC-{cam_id}", "Ho Chi Minh City DOT", coords,
                                   str(row.get("name") or ""), url, "image"))
        return cameras


class IshikawaRoadIngestor(_cp.BaseCCTVIngestor):
    """Ishikawa Prefecture road cameras (Japan): camera list joined to current images."""

    BASE = "https://douro.pref.ishikawa.lg.jp/"
    BOUNDS = (36.0, 37.9, 136.2, 137.4)

    def fetch_data(self) -> List[Dict[str, Any]]:
        master = _cp._get_feed_json(self.BASE + "api/getCameraMaster", timeout=20)
        images = _cp._get_feed_json(self.BASE + "api/getCamera", timeout=20)
        img_by_id = {}
        for row in (images or {}).get("vals") or [] if isinstance(images, dict) else []:
            path = str((row or {}).get("cameraImg") or "")
            if re.fullmatch(r"img/camera/\w+\.jpg", path):
                img_by_id[str(row.get("id"))] = self.BASE + path
        cameras = []
        for row in (master or {}).get("vals") or [] if isinstance(master, dict) else []:
            cam_id = str((row or {}).get("id") or "")
            url = img_by_id.get(cam_id)
            coords = _cp._lat_lon_in(row.get("latitude"), row.get("longitude"), self.BOUNDS)
            if not url or not coords:
                continue
            label = " ".join(str(row.get(k) or "") for k in ("route", "pointName")).strip()
            cameras.append(_camera(f"ISHIKAWA-{cam_id}", "Ishikawa Prefecture", coords, label, url, "image"))
        return cameras


class ToyamaRoadIngestor(_cp.BaseCCTVIngestor):
    """Toyama Prefecture road cameras (Japan): camera list joined to current images."""

    BASE = "https://toyama-douro.toyama.toyama.jp/"
    BOUNDS = (36.2, 37.1, 136.7, 137.8)

    def fetch_data(self) -> List[Dict[str, Any]]:
        master = _cp._get_feed_json(self.BASE + "json/camera_master.json", timeout=20)
        current = _cp._get_feed_json(self.BASE + "json/camera.json", timeout=20)
        if not isinstance(master, dict) or not isinstance(current, dict):
            return []
        cameras = []
        for key, row in master.items():
            if not re.fullmatch(r"camera_\w+", str(key)) or not isinstance(row, dict):
                continue
            frames = ((current.get(key) or {}).get("camera_data") or {}) if isinstance(current.get(key), dict) else {}
            if not isinstance(frames, dict) or not frames:
                continue
            latest = frames[max(frames)] if isinstance(frames[max(frames)], dict) else {}
            path = f"{row.get('path') or ''}{latest.get('file_name1') or ''}"
            if not re.fullmatch(r"[\w/]+/\w+\.jpg", path):
                continue
            coords = _cp._lat_lon_in(row.get("lat"), row.get("lng"), self.BOUNDS)
            if not coords:
                continue
            label = " ".join(str(row.get(k) or "") for k in ("rosen", "name")).strip()
            cameras.append(_camera(f"TOYAMA-{key[7:]}", "Toyama Prefecture", coords, label,
                                   self.BASE + path, "image"))
        return cameras


class FukuiRoadIngestor(_cp.BaseCCTVIngestor):
    """Fukui Prefecture road cameras (Japan)."""

    BASE = "https://www.hozen.pref.fukui.lg.jp/hozen/yuki/"
    BOUNDS = (35.3, 36.4, 135.4, 136.9)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.BASE + "assets/jsons/cameras.json", timeout=20)
        cameras = []
        for row in data if isinstance(data, list) else []:
            if not isinstance(row, dict):
                continue
            path = str((row.get("data") or {}).get("image") or "") if isinstance(row.get("data"), dict) else ""
            if not re.fullmatch(r"assets/images/camera/[\w-]+\.jpg", path):
                continue
            icons = (row.get("map") or {}).get("icons") if isinstance(row.get("map"), dict) else None
            icon = icons[0] if isinstance(icons, list) and icons and isinstance(icons[0], dict) else {}
            coords = _cp._lat_lon_in(icon.get("lat"), icon.get("lng"), self.BOUNDS)
            if not coords:
                continue
            route = (row.get("route") or {}).get("name") if isinstance(row.get("route"), dict) else ""
            label = f"{route or ''} {row.get('name') or ''}".strip()
            cameras.append(_camera(f"FUKUI-{row.get('id')}", "Fukui Prefecture", coords, label,
                                   self.BASE + path, "image"))
        return cameras


class HiroshimaDoboXIngestor(_cp.BaseCCTVIngestor):
    """Hiroshima Prefecture camera register (DoboX, CC BY 4.0), cameras with a fixed still only.

    The prefecture's river cameras are left out: their stills stopped updating in 2021.
    """

    URL = ("https://hiroshima-dobox.jp/api/visualization_resources/get_file"
           "?data_type=87&file_type=json")
    BOUNDS = (34.0, 35.2, 132.0, 133.5)
    _STILLS = (
        (re.compile(r"https://www\.roadnavi\.pref\.hiroshima\.lg\.jp/camera_detail\.php\?id=(\d+)"),
         "https://www.roadnavi.pref.hiroshima.lg.jp/snow_pic/{}.jpg"),
        (re.compile(r"https://www\.town\.kitahiroshima\.lg\.jp/rw-data/kasen/(kasen\d+)\.jpg"),
         "https://www.town.kitahiroshima.lg.jp/rw-data/kasen/{}.jpg"),
    )

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=25)
        spots = data.get("spots") if isinstance(data, dict) else None
        cameras, seen = [], set()
        for row in spots if isinstance(spots, list) else []:
            if not isinstance(row, dict):
                continue
            page = str(row.get("公開URL") or "").strip()
            url = ""
            for pattern, template in self._STILLS:
                match = pattern.fullmatch(page)
                if match:
                    url = template.format(match.group(1))
                    break
            coords = _cp._lat_lon_in(row.get("緯度"), row.get("経度"), self.BOUNDS)
            if not url or not coords or url in seen:
                continue
            seen.add(url)
            key = re.sub(r"\W", "", url.rsplit("/", 1)[-1][:-4])
            cameras.append(_camera(f"HIROSHIMA-{key}", "Hiroshima Prefecture", coords,
                                   str(row.get("カメラ名") or ""), url, "image"))
        return cameras


class GresikCCTVIngestor(_cp.BaseCCTVIngestor):
    """Gresik Regency public CCTV map (Indonesia), live HLS."""

    BASE = "https://cctvkanjeng.gresikkab.go.id"  # the older cctv. host redirects here
    BOUNDS = (-7.4, -5.6, 112.2, 112.9)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.BASE + "/api/v1/public/cctv?page=1&page_size=100", timeout=20)
        cameras = []
        for row in (data or {}).get("items") or [] if isinstance(data, dict) else []:
            if not isinstance(row, dict) or str(row.get("status") or "").lower() != "online":
                continue
            path = str(row.get("hls_url") or "")
            if not re.fullmatch(r"/hls/[\w-]+/index\.m3u8", path):
                continue
            coords = _cp._lat_lon_in(row.get("latitude"), row.get("longitude"), self.BOUNDS)
            if not coords:
                continue
            cameras.append(_camera(f"GRESIK-{path.split('/')[2]}", "Gresik Regency Dishub", coords,
                                   str(row.get("name") or ""), self.BASE + path, "hls"))
        return cameras


class BusanITSIngestor(_cp.BaseCCTVIngestor):
    """Busan Metropolitan City ITS traffic cameras (South Korea), live HLS on port 8443."""

    URL = "https://its.busan.go.kr/api-n/v1/bsits/user/cctvs"
    BOUNDS = (34.9, 35.5, 128.7, 129.4)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=20)
        cameras = []
        for row in data if isinstance(data, list) else []:
            if not isinstance(row, dict):
                continue
            url = _media_on(row.get("hlsAddr"), BUSAN_STREAM_HOSTS, port=8443)
            if not re.fullmatch(r"https://its-stream\d\.busan\.go\.kr:8443/rtplive/[\w.-]+/playlist\.m3u8", url):
                continue
            coords = _cp._lat_lon_in(row.get("lat"), row.get("lot"), self.BOUNDS)
            cam_id = str(row.get("cctvId") or "")
            if not coords or not re.fullmatch(r"\w+", cam_id):
                continue
            cameras.append(_camera(f"BUSAN-{cam_id}", "Busan ITS", coords, str(row.get("instlPos") or ""), url, "hls"))
        return cameras


class UlsanITSIngestor(_cp.BaseCCTVIngestor):
    """Ulsan Metropolitan City ITS traffic cameras (South Korea), live HLS on port 7083."""

    URL = "https://www.its.ulsan.kr/mpng/getList.json"
    BODY = {"postData": {"serviceName": "cctvService", "methodName": "getGridList", "paging": False}}
    BOUNDS = (35.3, 35.8, 128.9, 129.5)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=20, method="POST", json_data=self.BODY)
        cameras = []
        for row in (data or {}).get("rows") or [] if isinstance(data, dict) else []:
            if not isinstance(row, dict):
                continue
            url = _media_on(row.get("addr"), ("webcctv.its.ulsan.kr",), port=7083)
            if not re.fullmatch(r"https://webcctv\.its\.ulsan\.kr:7083/server\d+/live/\w+/visumy\.m3u8", url):
                continue
            coords = _cp._lat_lon_in(row.get("yCrdn"), row.get("xCrdn"), self.BOUNDS)
            cam_id = str(row.get("cdId") or "")
            if not coords or not re.fullmatch(r"\w+", cam_id):
                continue
            cameras.append(_camera(f"ULSAN-{cam_id}", "Ulsan ITS", coords, str(row.get("cdNm") or ""), url, "hls"))
        return cameras


def _live_lookup_ingestors() -> List[tuple]:
    # Sources whose current picture is looked up when a camera is opened.
    from services.cctv_live_lookup import live_cctv_ingestors

    return live_cctv_ingestors()


def more_cctv_ingestors() -> List[tuple]:
    """(ingestor, scheduler key) for every source in this module."""
    return [
        (CARS511xIngestor(
            "https://api-511x-nysdot.carsprogram.org/cameras/map-features", "NY511", "New York State 511NY",
            (40.4, 45.1, -79.9, -71.7), "https://public.carsprogram.org/cameras/NYSDOT/",
            ("nysdot.skyvdn.com",), skip_owners=("NYC DOT",),  # NYC DOT has its own source
        ), "cctv_ny511"),
        (_cp.CARS511Ingestor("https://mass511.com", "MADOT", "MassDOT 511", (41.2, 42.9, -73.5, -69.9)), "cctv_ma511"),
        (OhioOHGOIngestor(), "cctv_oh_ohgo"),
        (MissouriMoDOTIngestor(), "cctv_mo_modot"),
        (NorthDakotaIngestor(), "cctv_nd_nddot"),
        (AlabamaALGOIngestor(), "cctv_al_algo"),
        (OklahomaOKTrafficIngestor(), "cctv_ok_oktraffic"),
        (KentuckyKYTCIngestor(), "cctv_ky_kytc"),
        (IterisSiteViewsIngestor(
            "https://sd.cdn.iteris-atis.com/geojson/icons/metadata/icons.cameras.geojson", "SD511",
            "South Dakota SD511", "sd.cdn.iteris-atis.com", (42.4, 46.0, -104.1, -96.4),
        ), "cctv_sd511"),
        (SeattleSDOTIngestor(), "cctv_seattle"),
        (ArcGISCityCamerasIngestor(
            "https://services.arcgis.com/kIA6yS9KDGqZL7U3/arcgis/rest/services/"
            "TrafficCams/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson",
            "SALEMOR", "City of Salem OR", (44.8, 45.1, -123.2, -122.9), "INTERSECTION", ("IMAGE_LINK",),
            "egov.cityofsalem.net", offline_field="CAMERA_OFFLINE",
        ), "cctv_salem_or"),
        (ArcGISCityCamerasIngestor(
            "https://services1.arcgis.com/d4MV7N9xmuHYbLrF/arcgis/rest/services/"
            "Traffic_Cameras_view/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson",
            "LOVCO", "City of Loveland CO", (40.3, 40.5, -105.2, -104.9), "Name",
            ("North", "South", "East", "West", "Multi"), "maps.cityofloveland.org",
        ), "cctv_loveland_co"),
        (_cp.CARS511Ingestor("https://traffic.tii.ie", "TII", "TII Traffic (Ireland)", (51.3, 55.5, -10.7, -5.9)),
         "cctv_ie_tii"),
        (NorwayVegvesenIngestor(), "cctv_no_vegvesen"),
        (BayernInfoIngestor(), "cctv_de_bayern"),
        (LuxembourgCITAIngestor(), "cctv_lu_cita"),
        (BisonFuteIngestor(), "cctv_fr_bisonfute"),
        (SouthTyrolWebcamsIngestor(), "cctv_it_south_tyrol"),
        (SouthAfricaITrafficIngestor(), "cctv_za_itraffic"),
        (ArcGISCityCamerasIngestor(
            "https://gisservices.surrey.ca/arcgis/rest/services/Public/Transportation/MapServer/2/query"
            "?where=OWNER%3D%27Surrey%27&outFields=OBJECTID,LOCATION,OWNER,IMAGE&outSR=4326&f=geojson",
            "SURREY", "City of Surrey BC", (49.0, 49.25, -122.95, -122.65), "LOCATION", ("IMAGE",),
            "stcameleonprod.blob.core.windows.net",
        ), "cctv_surrey_bc"),
        (ArcGISCityCamerasIngestor(
            "https://ww8.yorkmaps.ca/arcgis/rest/services/OpenData/Traffic/MapServer/0/query"
            "?where=1%3D1&outFields=FACILITYID,cameralocation,photo&outSR=4326&f=geojson",
            "YORKON", "York Region ON", (43.75, 44.45, -79.75, -79.1), "cameralocation", ("photo",),
            "ww5.yorkmaps.ca",
        ), "cctv_york_on"),
        (ArcGISCityCamerasIngestor(
            "https://services1.arcgis.com/VuN78wcRdq1Oj69W/arcgis/rest/services/Webcams_Feed/FeatureServer/0/query"
            "?where=Published%3D1+AND+Category%3C%3E%27external%27&outFields=*&outSR=4326&f=geojson",
            "HORIZONS", "Horizons Regional Council (NZ)", (-41.5, -38.4, 174.4, 177.0), "Name", ("Link",),
            "www.horizons.govt.nz",
        ), "cctv_nz_horizons"),
        (GeoNetVolcanoIngestor(), "cctv_nz_geonet"),
        (PuertoRicoACTIngestor(), "cctv_pr_act"),
        (USGSAshcamIngestor(), "cctv_usgs_ashcam"),
        (HoChiMinhCityIngestor(), "cctv_vn_hcmc"),
        (IshikawaRoadIngestor(), "cctv_jp_ishikawa"),
        (ToyamaRoadIngestor(), "cctv_jp_toyama"),
        (FukuiRoadIngestor(), "cctv_jp_fukui"),
        (HiroshimaDoboXIngestor(), "cctv_jp_hiroshima"),
        (GresikCCTVIngestor(), "cctv_id_gresik"),
        (BusanITSIngestor(), "cctv_kr_busan"),
        (UlsanITSIngestor(), "cctv_kr_ulsan"),
        *_live_lookup_ingestors(),
    ]

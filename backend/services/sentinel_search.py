"""Multi-decade open satellite imagery search for right-click region dossiers.

Supports 4 free, keyless open archives (no credentials required):
  - ``sentinel-2-l2a``: Copernicus Sentinel-2 L2A (10m global, 2015 -> present)
  - ``landsat-c2-l2``:  USGS/NASA Landsat 4/5/7/8/9 Collection 2 L2 (30m global, 1982 -> present)
  - ``wayback``:        Esri World Imagery Wayback (0.3-0.6m global, 2014 -> present, local-change filtered)
  - ``naip``:           USDA NAIP Aerial Photography (0.6m US, 2010 -> present)

Uses Microsoft Planetary Computer's TiTiler Data API ``/api/data/v1/item/bbox``
for cropped renders centered directly on the clicked coordinate — fixing the
upstream removal of ``assets.rendered_preview`` on 2025/2026 STAC items while
delivering crisp target-centered imagery across all 4+ decades.
"""

from __future__ import annotations

import logging
import math
import re
import threading
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import defusedxml.ElementTree as ET
import requests
from cachetools import TTLCache

from services.network_utils import outbound_user_agent

logger = logging.getLogger(__name__)

VALID_COLLECTIONS = ("sentinel-2-l2a", "landsat-c2-l2", "wayback", "naip")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_WAYBACK_CAPABILITIES_URL = (
    "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/"
    "MapServer/WMTS/1.0.0/WMTSCapabilities.xml"
)
_WAYBACK_TILEMAP_BASE = (
    "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap"
)
_WAYBACK_TILE_BASE = (
    "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile"
)
_WAYBACK_TITLE_RE = re.compile(r"Wayback (\d{4}-\d{2}-\d{2})")
_WAYBACK_TILE_ID_RE = re.compile(r"/tile/(\d+)/\{TileMatrix\}")

_PC_STAC_SEARCH = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
_PC_DATA_BBOX_BASE = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox"

# Cache searches by (rounded lat/lon, collection, date, cloud, radius, limit), TTL 1 hour
_sentinel_cache: TTLCache = TTLCache(maxsize=400, ttl=3600)
# Cache parsed Esri Wayback release catalog for 24 hours
_wayback_catalog_cache: TTLCache = TTLCache(maxsize=2, ttl=86400)
_cache_lock = threading.Lock()


def _planetary_user_agent() -> str:
    return outbound_user_agent("sentinel2-planetary-computer")


def _sign_planetary_href(href: str) -> str:
    """Sign a Planetary Computer blob URL with a short-lived SAS token (legacy fallback)."""
    if not href or "blob.core.windows.net" not in href:
        return href
    try:
        account = href.split(".blob.core.windows.net")[0].split("//")[-1]
        token_resp = requests.get(
            f"https://planetarycomputer.microsoft.com/api/sas/v1/token/{account}",
            timeout=5,
            headers={"User-Agent": _planetary_user_agent()},
        )
        token_resp.raise_for_status()
        token = token_resp.json().get("token", "")
        if not token:
            return href
        sep = "&" if "?" in href else "?"
        return f"{href}{sep}{token}"
    except (requests.RequestException, ValueError, KeyError):
        return href


def _default_radius_km(collection: str) -> float:
    if collection == "landsat-c2-l2":
        return 15.0
    if collection in ("naip", "wayback"):
        return 2.0
    return 8.0


def _crop_bbox(
    lat: float,
    lng: float,
    radius_km: float,
    *,
    aspect: float = 16.0 / 9.0,
) -> list[float]:
    """Compute a geographic bounding box [minx, miny, maxx, maxy] around (lat, lng).

    ``radius_km`` is the vertical half-extent (north/south); horizontal half-extent
    scales by ``aspect`` (default 16:9 widescreen) with cosine-latitude correction so
    ground shapes render distortion-free across full-screen desktop displays.
    """
    r_km = max(0.5, min(100.0, float(radius_km)))
    dlat = r_km / 111.32
    cos_lat = max(0.15, math.cos(math.radians(lat)))
    dlng = (r_km * max(0.5, min(3.0, float(aspect)))) / (111.32 * cos_lat)
    min_lng = max(-180.0, lng - dlng)
    max_lng = min(180.0, lng + dlng)
    min_lat = max(-85.0, lat - dlat)
    max_lat = min(85.0, lat + dlat)
    return [round(min_lng, 5), round(min_lat, 5), round(max_lng, 5), round(max_lat, 5)]


def _build_pc_bbox_url(
    collection: str,
    item_id: str,
    bbox: list[float],
    width: int = 1280,
    height: int = 720,
    fmt: str = "jpg",
) -> str:
    """Build a keyless, CORS-open Planetary Computer TiTiler bbox render URL."""
    bbox_str = ",".join(f"{v:.5f}" for v in bbox)
    params: list[tuple[str, str]] = [
        ("collection", collection),
        ("item", item_id),
    ]
    if collection == "sentinel-2-l2a":
        params.append(("assets", "visual"))
    elif collection == "landsat-c2-l2":
        params.extend(
            [
                ("assets", "red"),
                ("assets", "green"),
                ("assets", "blue"),
                ("rescale", "7273,19000"),
                ("color_formula", "gamma RGB 1.25"),
                ("nodata", "0"),
            ]
        )
    elif collection == "naip":
        params.extend([("assets", "image"), ("asset_bidx", "image|1,2,3")])
    qs = urlencode(params)
    ext = "png" if fmt == "png" else "jpg"
    return f"{_PC_DATA_BBOX_BASE}/{bbox_str}/{width}x{height}.{ext}?{qs}"


def _collection_resolution_m(collection: str) -> float:
    return {
        "sentinel-2-l2a": 10.0,
        "landsat-c2-l2": 30.0,
        "naip": 0.6,
        "wayback": 0.5,
    }.get(collection, 10.0)


def _friendly_platform(collection: str, raw_platform: str | None) -> str:
    p = (raw_platform or "").strip()
    if p:
        lower = p.lower()
        if lower.startswith("landsat-"):
            return f"Landsat {p.split('-', 1)[1]}"
        if lower.startswith("sentinel-"):
            return f"Sentinel-{p.split('-', 1)[1].upper()}"
        return p
    return {
        "sentinel-2-l2a": "Sentinel-2",
        "landsat-c2-l2": "Landsat",
        "naip": "NAIP 0.6m Aerial",
        "wayback": "Esri Wayback HD",
    }.get(collection, "Satellite")


def _scene_from_stac_feature(
    item: dict,
    *,
    collection: str,
    lat: float,
    lng: float,
    radius_km: float,
) -> dict:
    assets = item.get("assets", {}) or {}
    props = item.get("properties", {}) or {}
    item_id = str(item.get("id") or "").strip()
    crop = _crop_bbox(lat, lng, radius_km)

    if item_id and collection in ("sentinel-2-l2a", "landsat-c2-l2", "naip"):
        thumb_href = _build_pc_bbox_url(collection, item_id, crop, width=1280, height=720, fmt="jpg")
        full_href = _build_pc_bbox_url(collection, item_id, crop, width=1920, height=1080, fmt="png")
    else:
        rendered = assets.get("rendered_preview") or {}
        thumbnail = assets.get("thumbnail") or {}
        thumb_href = _sign_planetary_href(thumbnail.get("href") or rendered.get("href") or "")
        full_href = _sign_planetary_href(rendered.get("href") or thumbnail.get("href") or "")

    return {
        "found": True,
        "scene_id": item_id or None,
        "collection": collection,
        "datetime": props.get("datetime"),
        "cloud_cover": props.get("eo:cloud_cover"),
        "thumbnail_url": thumb_href or None,
        "fullres_url": full_href or None,
        "bbox": crop,
        "platform": _friendly_platform(collection, props.get("platform")),
        "resolution_m": _collection_resolution_m(collection),
    }


def _esri_imagery_fallback(
    lat: float, lng: float, message: str = "Planetary Computer unavailable; using Esri World Imagery fallback"
) -> dict:
    lat_span = 0.06
    cos_lat = max(0.15, math.cos(math.radians(lat)))
    lng_span = (lat_span * (16.0 / 9.0)) / cos_lat
    bbox = f"{lng - lng_span},{lat - lat_span},{lng + lng_span},{lat + lat_span}"
    fullres = (
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/"
        f"export?bbox={bbox}&bboxSR=4326&imageSR=4326&size=1920,1080&format=png32&f=image"
    )
    thumbnail = (
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/"
        f"export?bbox={bbox}&bboxSR=4326&imageSR=4326&size=1280,720&format=jpg&f=image"
    )
    return {
        "found": True,
        "scene_id": None,
        "collection": "esri-fallback",
        "datetime": None,
        "cloud_cover": None,
        "thumbnail_url": thumbnail,
        "fullres_url": fullres,
        "bbox": [lng - lng_span, lat - lat_span, lng + lng_span, lat + lat_span],
        "platform": "Esri World Imagery",
        "resolution_m": 0.5,
        "fallback": True,
        "message": message,
    }


def _parse_target_date(date_str: str | None) -> datetime | None:
    if not date_str:
        return None
    cleaned = date_str.strip()
    if not _DATE_RE.match(cleaned):
        return None
    try:
        return datetime.strptime(cleaned, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _lat_lng_to_tile(lat: float, lng: float, z: int) -> tuple[int, int]:
    lat_c = max(-85.0511, min(85.0511, float(lat)))
    n = 1 << z
    col = int(((lng + 180.0) / 360.0) * n) % n
    lat_rad = math.radians(lat_c)
    row = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    row = max(0, min(n - 1, row))
    return col, row


def _radius_to_wayback_zoom(radius_km: float) -> int:
    if radius_km <= 2.5:
        return 16
    if radius_km <= 10.0:
        return 15
    return 13


def _parse_wayback_capabilities_xml(xml_text: str) -> list[tuple[str, int]]:
    """Parse Esri Wayback WMTSCapabilities XML per <Layer> so dates and tile IDs never drift."""
    pairs: list[tuple[str, int]] = []
    seen_ids: set[int] = set()
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return pairs

    for elem in root.iter():
        if not elem.tag.endswith("Layer"):
            continue
        dt_str: str | None = None
        rel_id: int | None = None
        for child in elem.iter():
            tag = child.tag
            if dt_str is None and tag.endswith("Title") and child.text:
                m_dt = _WAYBACK_TITLE_RE.search(child.text)
                if m_dt:
                    dt_str = m_dt.group(1)
            if rel_id is None and tag.endswith("ResourceURL"):
                tpl = child.attrib.get("template", "")
                m_id = _WAYBACK_TILE_ID_RE.search(tpl)
                if m_id:
                    rel_id = int(m_id.group(1))
            if dt_str is not None and rel_id is not None:
                break
        if dt_str is not None and rel_id is not None and rel_id not in seen_ids:
            seen_ids.add(rel_id)
            pairs.append((dt_str, rel_id))

    pairs.sort(key=lambda item: item[0], reverse=True)
    return pairs


def _load_wayback_releases() -> list[tuple[str, int]]:
    """Fetch and cache Esri Wayback dated releases [(YYYY-MM-DD, release_id), ...] newest-first."""
    with _cache_lock:
        cached = _wayback_catalog_cache.get("releases")
    if cached:
        return cached
    resp = requests.get(
        _WAYBACK_CAPABILITIES_URL,
        timeout=12,
        headers={"User-Agent": _planetary_user_agent()},
    )
    resp.raise_for_status()
    pairs = _parse_wayback_capabilities_xml(resp.text)
    if pairs:
        with _cache_lock:
            _wayback_catalog_cache["releases"] = pairs
    return pairs


def _build_wayback_scene(dt_str: str, release_id: int, lat: float, lng: float, z: int) -> dict:
    col, row = _lat_lng_to_tile(lat, lng, z)
    n = 1 << z
    tiles: list[str] = []
    # Widescreen 5x3 tile grid (1280x768) fills desktop viewports cleanly without side letterboxing
    for dy in (-1, 0, 1):
        r = max(0, min(n - 1, row + dy))
        for dx in (-2, -1, 0, 1, 2):
            c = (col + dx) % n
            tiles.append(f"{_WAYBACK_TILE_BASE}/{release_id}/{z}/{r}/{c}")
    center_tile = f"{_WAYBACK_TILE_BASE}/{release_id}/{z}/{row}/{col}"
    return {
        "found": True,
        "scene_id": f"wayback-{release_id}-{dt_str}",
        "collection": "wayback",
        "datetime": f"{dt_str}T00:00:00Z",
        "cloud_cover": None,
        "thumbnail_url": center_tile,
        "fullres_url": center_tile,
        "tile_grid": {
            "z": z,
            "cols": 5,
            "rows": 3,
            "release_id": release_id,
            "tiles": tiles,
        },
        "bbox": _crop_bbox(lat, lng, 2.0 if z >= 16 else (6.0 if z == 15 else 20.0)),
        "platform": "Esri Wayback HD",
        "resolution_m": 0.5,
    }


def _search_wayback_scenes(
    lat: float,
    lng: float,
    *,
    target_dt: datetime | None,
    radius_km: float,
    limit: int,
) -> dict:
    """Walk Esri Wayback releases using tilemap local-change jumps (only dates that actually changed)."""
    releases = _load_wayback_releases()
    if not releases:
        return _esri_imagery_fallback(lat, lng, "Esri Wayback catalog unavailable; showing current imagery.")

    z = _radius_to_wayback_zoom(radius_km)
    col, row = _lat_lng_to_tile(lat, lng, z)
    rel_to_idx = {rel: idx for idx, (_, rel) in enumerate(releases)}

    start_idx = 0
    if target_dt is not None:
        target_str = target_dt.strftime("%Y-%m-%d")
        # Start at the first release on or before target_str (releases are sorted newest-first)
        for i, (d, _) in enumerate(releases):
            if d <= target_str:
                start_idx = i
                break
        else:
            start_idx = len(releases) - 1

    local_changes: list[tuple[str, int]] = []
    seen_rels: set[int] = set()
    idx = start_idx
    hops = 0
    max_hops = min(24, max(limit + 4, 14))

    while 0 <= idx < len(releases) and len(local_changes) < limit and hops < max_hops:
        dt_str, rel = releases[idx]
        hops += 1
        try:
            tm_resp = requests.get(
                f"{_WAYBACK_TILEMAP_BASE}/{rel}/{z}/{row}/{col}",
                timeout=6,
                headers={"User-Agent": _planetary_user_agent()},
            )
            if not tm_resp.ok:
                break
            tm = tm_resp.json()
        except (requests.RequestException, ValueError):
            break

        data_arr = tm.get("data") or []
        if not data_arr or data_arr[0] == 0:
            break

        sel = tm.get("select") or []
        if sel and sel[0] in rel_to_idx:
            eff_idx = rel_to_idx[sel[0]]
            eff_dt, eff_rel = releases[eff_idx]
            if eff_rel not in seen_rels:
                seen_rels.add(eff_rel)
                local_changes.append((eff_dt, eff_rel))
            idx = eff_idx + 1
        else:
            if rel not in seen_rels:
                seen_rels.add(rel)
                local_changes.append((dt_str, rel))
            idx += 1

    if not local_changes:
        # Fall back to the release closest to target_dt directly
        fallback_dt, fallback_rel = releases[start_idx]
        local_changes.append((fallback_dt, fallback_rel))

    scenes = [_build_wayback_scene(d, r, lat, lng, z) for d, r in local_changes]
    return {**scenes[0], "scenes": scenes}


def search_sentinel2_scene(
    lat: float,
    lng: float,
    *,
    collection: str = "sentinel-2-l2a",
    date: str | None = None,
    max_cloud: int = 30,
    radius_km: float | None = None,
    limit: int = 12,
) -> dict:
    """Search multi-decade satellite imagery archives covering a point.

    Defaults preserve backwards compatibility: ``search_sentinel2_scene(lat, lng)``
    queries recent clear Sentinel-2 L2A passes (returning cropped Data API renders).
    """
    col = collection if collection in VALID_COLLECTIONS else "sentinel-2-l2a"
    target_dt = _parse_target_date(date)
    # Auto-route dates predating an archive's launch to Landsat (1982-present)
    auto_routed_note = None
    if col == "sentinel-2-l2a" and target_dt is not None and target_dt < datetime(2015, 6, 27, tzinfo=timezone.utc):
        col = "landsat-c2-l2"
        auto_routed_note = "Sentinel-2 launched June 2015; switched to Landsat (1982–present) for this date."
    elif col == "wayback" and target_dt is not None and target_dt < datetime(2014, 2, 20, tzinfo=timezone.utc):
        col = "landsat-c2-l2"
        auto_routed_note = "Esri Wayback starts Feb 2014; switched to Landsat (1982–present) for this date."
    elif col == "naip" and target_dt is not None and target_dt < datetime(2010, 1, 1, tzinfo=timezone.utc):
        col = "landsat-c2-l2"
        auto_routed_note = "NAIP aerial archive starts 2010; switched to Landsat (1982–present) for this date."

    clamped_cloud = max(0, min(100, int(max_cloud)))
    clamped_limit = max(1, min(24, int(limit)))
    eff_radius = _default_radius_km(col) if radius_km is None else max(0.5, min(100.0, float(radius_km)))

    cache_key = (
        round(lat, 3),
        round(lng, 3),
        col,
        target_dt.strftime("%Y-%m-%d") if target_dt else "latest",
        clamped_cloud,
        round(eff_radius, 1),
        clamped_limit,
    )
    with _cache_lock:
        cached_result = _sentinel_cache.get(cache_key)
    if cached_result is not None:
        return cached_result

    try:
        if col == "wayback":
            result = _search_wayback_scenes(
                lat,
                lng,
                target_dt=target_dt,
                radius_km=eff_radius,
                limit=clamped_limit,
            )
            if auto_routed_note:
                result["message"] = auto_routed_note
            with _cache_lock:
                _sentinel_cache[cache_key] = result
            return result

        now_utc = datetime.now(timezone.utc)

        def _run_stac(s_dt: datetime, e_dt: datetime, cloud_cap: int, fetch_limit: int) -> list[dict]:
            payload: dict = {
                "collections": [col],
                "intersects": {"type": "Point", "coordinates": [lng, lat]},
                "datetime": f"{s_dt.strftime('%Y-%m-%dT%H:%M:%SZ')}/{e_dt.strftime('%Y-%m-%dT%H:%M:%SZ')}",
                "sortby": [{"field": "datetime", "direction": "desc"}],
                "limit": fetch_limit,
            }
            if col in ("sentinel-2-l2a", "landsat-c2-l2") and cloud_cap < 100:
                payload["query"] = {"eo:cloud_cover": {"lt": cloud_cap}}
            resp = requests.post(
                _PC_STAC_SEARCH,
                json=payload,
                timeout=10,
                headers={"User-Agent": _planetary_user_agent()},
            )
            resp.raise_for_status()
            return resp.json().get("features", []) or []

        if target_dt is not None:
            # Query a tight window around the requested date first so `sortby: -datetime`
            # never truncates away the target date with newer passes 4-6 months later.
            tight_days = 365 if col == "naip" else (45 if col == "landsat-c2-l2" else 30)
            features = _run_stac(
                target_dt - timedelta(days=tight_days),
                min(now_utc, target_dt + timedelta(days=tight_days)),
                clamped_cloud,
                max(clamped_limit * 3, 36),
            )
            if not features and col != "naip":
                features = _run_stac(
                    target_dt - timedelta(days=180),
                    min(now_utc, target_dt + timedelta(days=180)),
                    clamped_cloud,
                    max(clamped_limit * 4, 48),
                )
            if not features and col != "naip":
                features = _run_stac(
                    target_dt - timedelta(days=365),
                    min(now_utc, target_dt + timedelta(days=365)),
                    min(100, max(clamped_cloud, 60)),
                    max(clamped_limit * 4, 48),
                )
        else:
            lookback_days = 3650 if col == "naip" else (365 if col == "landsat-c2-l2" else 180)
            features = _run_stac(
                now_utc - timedelta(days=lookback_days),
                now_utc,
                clamped_cloud,
                max(clamped_limit * 2, 24),
            )

        if not features:
            if col == "naip":
                msg = "No US NAIP aerial imagery at this location (NAIP covers the United States only)."
            elif target_dt is not None:
                msg = f"No {col} scenes found near {target_dt.strftime('%Y-%m-%d')} under {clamped_cloud}% cloud cover."
            else:
                msg = f"No clear {col} pass found; showing Esri World Imagery instead."
            result = _esri_imagery_fallback(lat, lng, msg)
            with _cache_lock:
                _sentinel_cache[cache_key] = result
            return result

        # If user queried a specific date, rank closest-in-time pass first!
        if target_dt is not None:
            target_epoch = target_dt.timestamp()

            def _dist_to_target(feat: dict) -> float:
                raw_dt = str((feat.get("properties") or {}).get("datetime") or "")
                try:
                    dt_obj = datetime.fromisoformat(raw_dt.replace("Z", "+00:00"))
                    return abs(dt_obj.timestamp() - target_epoch)
                except ValueError:
                    return 1e15

            features.sort(key=_dist_to_target)

        # Deduplicate same-date overlapping granules (keep lowest cloud cover per calendar day)
        deduped: list[dict] = []
        by_day: dict[str, dict] = {}
        for feat in features:
            day_key = str((feat.get("properties") or {}).get("datetime") or "")[:10]
            if not day_key:
                deduped.append(feat)
                continue
            prev = by_day.get(day_key)
            if prev is None:
                by_day[day_key] = feat
                deduped.append(feat)
            else:
                prev_cc = (prev.get("properties") or {}).get("eo:cloud_cover")
                curr_cc = (feat.get("properties") or {}).get("eo:cloud_cover")
                if isinstance(curr_cc, (int, float)) and (not isinstance(prev_cc, (int, float)) or curr_cc < prev_cc):
                    by_day[day_key] = feat
                    idx_prev = deduped.index(prev)
                    deduped[idx_prev] = feat

        scenes = [
            _scene_from_stac_feature(
                item,
                collection=col,
                lat=lat,
                lng=lng,
                radius_km=eff_radius,
            )
            for item in deduped[:clamped_limit]
        ]
        result = {**scenes[0], "scenes": scenes}
        if auto_routed_note:
            result["message"] = auto_routed_note
        with _cache_lock:
            _sentinel_cache[cache_key] = result
        return result

    except (requests.RequestException, ConnectionError, TimeoutError, ValueError) as e:
        logger.error("Satellite imagery search failed for (%s, %s, %s): %s", lat, lng, col, e)
        result = _esri_imagery_fallback(lat, lng)
        result["error"] = str(e)
        return result

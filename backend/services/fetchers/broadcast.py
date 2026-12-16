"""Live TV news channels and broadcast radio stations for the map.

Live TV: news channels from the iptv-org open database (channels.json +
streams.json, public domain / CC0). Channels are grouped per country and placed
on that country's centre point (see data/country_centers.json).

Radio: the most listened-to stations with coordinates from the Radio Browser
community directory (radio-browser.info, public domain data).

Both layers are off by default. They fetch only while switched on, and the
upstream lists change slowly, so each is refreshed at most every few hours.
Streams are played by the browser directly; nothing is proxied.
"""

from __future__ import annotations

import ipaddress
import json
import logging
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from services.fetchers._store import _data_lock, _mark_fresh, latest_data
from services.fetchers.retry import with_retry
from services.network_utils import fetch_with_curl, outbound_user_agent

logger = logging.getLogger(__name__)

IPTV_CHANNELS_URL = "https://iptv-org.github.io/api/channels.json"
IPTV_STREAMS_URL = "https://iptv-org.github.io/api/streams.json"
RADIO_BROWSER_URL = "https://all.api.radio-browser.info/json/stations/search"
RADIO_BROWSER_COUNTRIES_URL = "https://all.api.radio-browser.info/json/countries"

LIVE_TV_REFRESH_S = 12 * 3600
RADIO_REFRESH_S = 6 * 3600
RADIO_STATION_LIMIT = 2000
# The station picker asks for one country at a time, independent of the map layer.
RADIO_COUNTRY_LIMIT = 300
RADIO_COUNTRY_CACHE_S = 6 * 3600
RADIO_COUNTRY_LIST_CACHE_S = 24 * 3600
MAX_STREAMS_PER_CHANNEL = 3
# After a failed download, how long before asking again. Many installs run this: without a
# pause, an outage upstream would have every one of them asking on every refresh cycle.
RETRY_AFTER_FAIL_S = 3600
# ...and when someone is waiting with the player open.
RETRY_AFTER_FAIL_USER_S = 60

_COUNTRY_CENTERS_FILE = Path(__file__).resolve().parent.parent.parent / "data" / "country_centers.json"
# iptv-org uses a few codes that are not ISO 3166-1 alpha-2.
_COUNTRY_ALIASES = {"UK": "GB"}
# Dynamic-DNS and throwaway hosts are mostly unofficial re-broadcasts.
_DENY_HOST_SUFFIXES = (
    "duckdns.org",
    "ddns.net",
    "no-ip.org",
    "no-ip.biz",
    "hopto.org",
    "zapto.org",
    "protokolldns.xyz",
    # Redirector that hands out Pluto TV sessions minted for other people's IPs.
    "jmp2.uk",
)
_QUALITY_RANK = {"2160p": 6, "1440p": 5, "1080p": 4, "720p": 3, "576p": 2, "480p": 1}

_state_lock = threading.Lock()
_last_fetch = {"live_tv": 0.0, "radio_stations": 0.0}
_last_failure = {"live_tv": 0.0, "radio_stations": 0.0}
_country_centers: dict[str, dict[str, Any]] | None = None


def _load_country_centers() -> dict[str, dict[str, Any]]:
    global _country_centers
    if _country_centers is None:
        try:
            raw = json.loads(_COUNTRY_CENTERS_FILE.read_text(encoding="utf-8"))
            _country_centers = dict(raw.get("countries") or {})
        except (OSError, ValueError) as exc:
            logger.warning("Country centres unavailable: %s", exc)
            _country_centers = {}
    return _country_centers


def _due(key: str, interval_s: float, *, has_data: bool, retry_s: float = RETRY_AFTER_FAIL_S) -> bool:
    with _state_lock:
        if time.time() - _last_failure.get(key, 0.0) < retry_s:
            return False
        return not has_data or (time.time() - _last_fetch.get(key, 0.0)) >= interval_s


def _stamp(key: str) -> None:
    with _state_lock:
        _last_fetch[key] = time.time()
        _last_failure[key] = 0.0


def _stamp_failure(key: str) -> None:
    with _state_lock:
        _last_failure[key] = time.time()


def _is_acceptable_stream_url(url: str) -> bool:
    parsed = urlparse(str(url or "").strip())
    if parsed.scheme.lower() != "https":
        return False
    host = str(parsed.hostname or "").strip().lower()
    if not host or "." not in host:
        return False
    try:
        ipaddress.ip_address(host)
        return False  # bare IP addresses are almost always unofficial relays
    except ValueError:
        pass
    return not any(host == s or host.endswith("." + s) for s in _DENY_HOST_SUFFIXES)


def _get_json(url: str, *, timeout: int = 60, params: str = "") -> Any:
    target = f"{url}?{params}" if params else url
    resp = fetch_with_curl(
        target,
        timeout=timeout,
        headers={"Accept": "application/json", "User-Agent": outbound_user_agent("broadcast-media")},
    )
    if not resp or resp.status_code != 200:
        raise ConnectionError(f"HTTP {getattr(resp, 'status_code', 'no response')} from {urlparse(url).hostname}")
    return resp.json()


def build_live_tv_countries(channels: list[dict], streams: list[dict]) -> list[dict]:
    """Group usable news-channel streams by country. Pure function (tested)."""
    centers = _load_country_centers()
    news_channels: dict[str, dict] = {}
    for ch in channels or []:
        if not isinstance(ch, dict):
            continue
        if "news" not in (ch.get("categories") or []) or ch.get("is_nsfw") or ch.get("closed"):
            continue
        cid = str(ch.get("id") or "").strip()
        if cid:
            news_channels[cid] = ch

    by_channel: dict[str, list[dict]] = {}
    for st in streams or []:
        if not isinstance(st, dict):
            continue
        cid = str(st.get("channel") or "").strip()
        if cid not in news_channels:
            continue
        if st.get("user_agent") or st.get("referrer"):
            continue  # needs spoofed headers a browser player can't send
        url = str(st.get("url") or "").strip()
        if not _is_acceptable_stream_url(url):
            continue
        labels = [str(x) for x in (st.get("labels") or [])]
        by_channel.setdefault(cid, []).append(
            {
                "url": url,
                "quality": st.get("quality") or None,
                "geo_blocked": any("geo" in x.lower() for x in labels),
                "not_24_7": any("24/7" in x for x in labels),
            }
        )

    countries: dict[str, dict] = {}
    for cid, stream_list in by_channel.items():
        ch = news_channels[cid]
        cc = str(ch.get("country") or "").strip().upper()
        cc = _COUNTRY_ALIASES.get(cc, cc)
        center = centers.get(cc)
        if not center:
            continue
        stream_list.sort(key=lambda s: (s["geo_blocked"], -_QUALITY_RANK.get(str(s["quality"] or ""), 0)))
        entry = countries.setdefault(
            cc,
            {
                "id": f"tv-{cc}",
                "country": cc,
                "name": center.get("name") or cc,
                "lat": center.get("lat"),
                "lng": center.get("lng"),
                "channels": [],
            },
        )
        entry["channels"].append(
            {
                "id": cid,
                "name": str(ch.get("name") or cid)[:80],
                "network": ch.get("network") or None,
                "website": ch.get("website") or None,
                "streams": stream_list[:MAX_STREAMS_PER_CHANNEL],
                # Big broadcasters are carried by many relays; the count is a
                # usable stand-in for popularity, which iptv-org doesn't publish.
                "_rank": len(stream_list),
            }
        )

    result = []
    for entry in countries.values():
        entry["channels"].sort(key=lambda c: (-c.pop("_rank", 0), c["name"].lower()))
        entry["channel_count"] = len(entry["channels"])
        result.append(entry)
    result.sort(key=lambda e: -e["channel_count"])
    return result


def normalize_radio_stations(rows: list[dict], *, require_geo: bool = True) -> list[dict]:
    """Trim Radio Browser rows to what the map or picker needs. Pure function (tested).

    The map needs coordinates; the station picker does not (require_geo=False),
    and those stations get lat/lng of None."""
    stations: list[dict] = []
    seen: set[str] = set()
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        sid = str(row.get("stationuuid") or "").strip()
        if not sid or sid in seen:
            continue
        try:
            lat: float | None = float(row.get("geo_lat"))
            lng: float | None = float(row.get("geo_long"))
        except (TypeError, ValueError):
            lat = lng = None
        if lat is None or lng is None or not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
            if require_geo:
                continue
            lat = lng = None
        url = str(row.get("url_resolved") or "").strip()
        if not url.lower().startswith("https://"):
            url = str(row.get("url") or "").strip()
        if not url.lower().startswith("https://"):
            continue
        favicon = str(row.get("favicon") or "").strip()
        homepage = str(row.get("homepage") or "").strip()
        tags = [t.strip() for t in str(row.get("tags") or "").split(",") if t.strip()][:3]
        seen.add(sid)
        stations.append(
            {
                "id": sid,
                "name": str(row.get("name") or "Radio station").strip()[:80],
                "url": url,
                "lat": round(lat, 5) if lat is not None else None,
                "lng": round(lng, 5) if lng is not None else None,
                "country": str(row.get("countrycode") or "").upper()[:2],
                "state": str(row.get("state") or "")[:60] or None,
                "codec": str(row.get("codec") or "")[:12] or None,
                "bitrate": int(row.get("bitrate") or 0) or None,
                "hls": bool(row.get("hls")),
                "tags": tags,
                "language": str(row.get("language") or "")[:40] or None,
                "favicon": favicon if favicon.lower().startswith("https://") else None,
                "homepage": homepage if homepage.lower().startswith(("https://", "http://")) else None,
            }
        )
    return stations


_tv_refresh_lock = threading.Lock()


@with_retry(max_retries=1, base_delay=3)
def fetch_live_tv(force: bool = False) -> None:
    from services.fetchers._store import is_any_active

    if not is_any_active("live_tv"):
        return
    _refresh_live_tv(force=force)


def _refresh_live_tv(*, force: bool = False, retry_s: float = RETRY_AFTER_FAIL_S) -> None:
    with _tv_refresh_lock:
        with _data_lock:
            has_data = bool(latest_data.get("live_tv"))
        if not force and not _due("live_tv", LIVE_TV_REFRESH_S, has_data=has_data, retry_s=retry_s):
            return
        _download_live_tv()


def _download_live_tv() -> None:
    try:
        channels = _get_json(IPTV_CHANNELS_URL)
        streams = _get_json(IPTV_STREAMS_URL)
        countries = build_live_tv_countries(channels, streams)
    except (ConnectionError, TimeoutError, OSError, ValueError, TypeError) as exc:
        _stamp_failure("live_tv")
        logger.error("Live TV fetch failed: %s", exc)
        return
    with _data_lock:
        latest_data["live_tv"] = countries
    _stamp("live_tv")
    if countries:
        _mark_fresh("live_tv")
    logger.info(
        "Live TV: %s news channels in %s countries",
        sum(c["channel_count"] for c in countries),
        len(countries),
    )


@with_retry(max_retries=1, base_delay=3)
def fetch_radio_stations(force: bool = False) -> None:
    from services.fetchers._store import is_any_active

    if not is_any_active("radio_stations"):
        return
    with _data_lock:
        has_data = bool(latest_data.get("radio_stations"))
    if not force and not _due("radio_stations", RADIO_REFRESH_S, has_data=has_data):
        return
    params = (
        "has_geo_info=true&hidebroken=true&is_https=true&order=clickcount&reverse=true"
        f"&limit={RADIO_STATION_LIMIT}"
    )
    try:
        rows = _get_json(RADIO_BROWSER_URL, timeout=45, params=params)
        stations = normalize_radio_stations(rows if isinstance(rows, list) else [])
    except (ConnectionError, TimeoutError, OSError, ValueError, TypeError) as exc:
        _stamp_failure("radio_stations")
        logger.error("Radio station fetch failed: %s", exc)
        return
    with _data_lock:
        latest_data["radio_stations"] = stations
    _stamp("radio_stations")
    if stations:
        _mark_fresh("radio_stations")
    logger.info("Radio: %s stations with coordinates", len(stations))


# ─── On-demand lookups for the player windows' pickers ────────────────────────
# These work whether or not the map layers are switched on: someone who just
# wants to watch or listen should not have to turn on map dots first.

_radio_cache_lock = threading.Lock()
_radio_country_cache: dict[str, tuple[float, list[dict]]] = {}
_radio_country_list: tuple[float, list[dict]] = (0.0, [])


def get_tv_guide() -> list[dict]:
    """Every country's news channels, fetched on first use and cached."""
    _refresh_live_tv(retry_s=RETRY_AFTER_FAIL_USER_S)
    with _data_lock:
        guide = list(latest_data.get("live_tv") or [])
    if not guide:
        raise ConnectionError("no channel list yet")
    return guide


def build_radio_country_list(rows: list[dict]) -> list[dict]:
    """Radio Browser country rows -> [{code, name, count}]. Pure function (tested)."""
    centers = _load_country_centers()
    merged: dict[str, dict] = {}
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        code = str(row.get("iso_3166_1") or "").strip().upper()
        if len(code) != 2 or not code.isalpha():
            continue
        try:
            count = int(row.get("stationcount") or 0)
        except (TypeError, ValueError):
            count = 0
        if count <= 0:
            continue
        name = (centers.get(code) or {}).get("name") or str(row.get("name") or code)[:60]
        entry = merged.setdefault(code, {"code": code, "name": name, "count": 0})
        entry["count"] += count
    return sorted(merged.values(), key=lambda e: e["name"].lower())


def get_radio_countries() -> list[dict]:
    global _radio_country_list
    with _radio_cache_lock:
        ts, cached = _radio_country_list
        if cached and time.time() - ts < RADIO_COUNTRY_LIST_CACHE_S:
            return cached
    rows = _get_json(RADIO_BROWSER_COUNTRIES_URL, timeout=30)
    countries = build_radio_country_list(rows if isinstance(rows, list) else [])
    with _radio_cache_lock:
        _radio_country_list = (time.time(), countries)
    return countries


def get_radio_stations_for_country(code: str) -> list[dict]:
    """The most listened-to https stations in one country (ISO 3166-1 alpha-2)."""
    code = str(code or "").strip().upper()
    if len(code) != 2 or not code.isalpha():
        raise ValueError("country must be a two-letter code")
    with _radio_cache_lock:
        hit = _radio_country_cache.get(code)
        if hit and time.time() - hit[0] < RADIO_COUNTRY_CACHE_S:
            return hit[1]
    params = (
        f"countrycode={code}&hidebroken=true&is_https=true&order=clickcount&reverse=true"
        f"&limit={RADIO_COUNTRY_LIMIT}"
    )
    rows = _get_json(RADIO_BROWSER_URL, timeout=30, params=params)
    stations = normalize_radio_stations(rows if isinstance(rows, list) else [], require_geo=False)
    with _radio_cache_lock:
        _radio_country_cache[code] = (time.time(), stations)
    return stations

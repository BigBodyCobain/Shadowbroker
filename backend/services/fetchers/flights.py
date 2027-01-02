"""Commercial flight fetching — ADS-B, OpenSky, supplemental sources, routes,
trail accumulation, GPS jamming detection, and holding pattern detection."""

import copy
import re
import os
import time
import math
import json
import logging
import threading
import concurrent.futures
import random
import requests
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from services.network_utils import fetch_with_curl
from services.fetchers._store import latest_data, _data_lock, _mark_fresh
from services.fetchers.plane_alert import enrich_with_plane_alert, enrich_with_tracked_names
from services.fetchers.emissions import get_emissions_info
from services.fetchers.flight_observations import record_observation as _record_flight_observation
from services.fetchers.retry import with_retry
from services.fetchers.route_database import lookup_airline_name, lookup_airport, lookup_route
from services.fetchers.icao_blocks import lookup_country
from services.fetchers.aircraft_database import lookup_aircraft_type
from services.fetchers.airframes import get_recent_datalink_positions
from services.fetchers.swim_tfms import get_recent_swim_tracks
from services.fetchers.ground_elevation import ground_for
from services.constants import GPS_JAMMING_NACP_THRESHOLD, GPS_JAMMING_MIN_RATIO, GPS_JAMMING_MIN_AIRCRAFT

logger = logging.getLogger("services.data_fetcher")

# Pre-compiled regex patterns for airline code extraction (used in hot loop)
_RE_AIRLINE_CODE_1 = re.compile(r"^([A-Z]{3})\d")
_RE_AIRLINE_CODE_2 = re.compile(r"^([A-Z]{3})[A-Z\d]")
_RE_IATA_FLIGHT = re.compile(r"^[A-Z]{2}\d{1,4}[A-Z]?$")

# ---------------------------------------------------------------------------
# Transoceanic / remote-corridor great-circle visual fill (clearly marked estimated)
# ---------------------------------------------------------------------------
# When a known long-haul airborne flight (e.g. LAX -> Tokyo, JFK -> London) exits
# coastal ADS-B coverage at cruise altitude & speed on a heading aligned with its
# destination, we project its estimated position along the great-circle track until
# real terrestrial/ADS-C/SATCOM telemetry re-acquires it or it approaches arrival.
_EARTH_RADIUS_NM = 3440.065
_OCEANIC_MIN_ROUTE_NM = 1200.0
_OCEANIC_MIN_REM_NM = 250.0
_OCEANIC_ARRIVAL_BUFFER_NM = 100.0
_OCEANIC_MIN_ALT_M = 5486.0  # FL180 (18,000 ft)
_OCEANIC_MIN_SPEED_KT = 250.0
_OCEANIC_MAX_SPEED_KT = 700.0
_OCEANIC_MAX_BEARING_ERR_DEG = 45.0
_OCEANIC_ACTIVATE_AFTER_S = 120.0
_OCEANIC_MAX_ESTIMATE_AGE_S = 12 * 3600.0
_oceanic_anchors: dict[str, dict] = {}
_oceanic_anchors_lock = threading.Lock()


def clear_oceanic_anchors() -> None:
    """Clear in-memory transoceanic estimation anchors (used by tests)."""
    with _oceanic_anchors_lock:
        _oceanic_anchors.clear()


def _haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in nautical miles."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    return 2.0 * _EARTH_RADIUS_NM * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def _angle_diff_deg(a: float, b: float) -> float:
    return abs((a - b + 180.0) % 360.0 - 180.0)


def _great_circle_intermediate(
    lat1: float, lon1: float, lat2: float, lon2: float, fraction: float
) -> tuple[float, float]:
    """Spherical linear interpolation (SLERP) along the great circle; handles ±180° dateline."""
    f = max(0.0, min(1.0, float(fraction)))
    phi1, lam1 = math.radians(lat1), math.radians(lon1)
    phi2, lam2 = math.radians(lat2), math.radians(lon2)
    sin_phi1, cos_phi1 = math.sin(phi1), math.cos(phi1)
    sin_phi2, cos_phi2 = math.sin(phi2), math.cos(phi2)
    cos_delta = max(
        -1.0,
        min(1.0, sin_phi1 * sin_phi2 + cos_phi1 * cos_phi2 * math.cos(lam2 - lam1)),
    )
    delta = math.acos(cos_delta)
    sin_delta = math.sin(delta)
    if delta < 1e-6 or abs(sin_delta) < 1e-9:
        return (lat1 + (lat2 - lat1) * f, lon1 + (lon2 - lon1) * f)
    a = math.sin((1.0 - f) * delta) / sin_delta
    b = math.sin(f * delta) / sin_delta
    x = a * cos_phi1 * math.cos(lam1) + b * cos_phi2 * math.cos(lam2)
    y = a * cos_phi1 * math.sin(lam1) + b * cos_phi2 * math.sin(lam2)
    z = a * sin_phi1 + b * sin_phi2
    est_lat = math.degrees(math.atan2(z, math.hypot(x, y)))
    est_lon = math.degrees(math.atan2(y, x))
    return (est_lat, est_lon)


def _oceanic_estimation_enabled() -> bool:
    return os.environ.get("OCEANIC_ESTIMATE_ENABLED", "true").strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
    }


def _update_oceanic_anchors(
    category_lists: dict[str, list[dict]], drop_hexes: set[str], now: float
) -> None:
    """Record or refresh great-circle anchors for qualified long-haul cruise flights."""
    if not _oceanic_estimation_enabled():
        return
    with _oceanic_anchors_lock:
        for hex_id in drop_hexes:
            _oceanic_anchors.pop(hex_id, None)

        for cat_key, flist in category_lists.items():
            for f in flist:
                if f.get("estimated"):
                    continue
                hex_id = str(f.get("icao24") or "").strip().lower()
                if not hex_id:
                    continue
                orig_loc = f.get("origin_loc")
                dest_loc = f.get("dest_loc")
                if (
                    not isinstance(orig_loc, (list, tuple))
                    or len(orig_loc) != 2
                    or not isinstance(dest_loc, (list, tuple))
                    or len(dest_loc) != 2
                ):
                    _oceanic_anchors.pop(hex_id, None)
                    continue

                lat = _coerce_finite_float(f.get("lat"))
                lng = _coerce_finite_float(f.get("lng"))
                orig_lng = _coerce_finite_float(orig_loc[0])
                orig_lat = _coerce_finite_float(orig_loc[1])
                dest_lng = _coerce_finite_float(dest_loc[0])
                dest_lat = _coerce_finite_float(dest_loc[1])
                alt = _coerce_finite_float(f.get("alt"))
                speed_kt = _coerce_finite_float(f.get("speed_knots"))
                heading = _coerce_finite_float(f.get("heading"))

                if (
                    f.get("gnd")
                    or not _valid_flight_coords(lat, lng)
                    or not _valid_flight_coords(orig_lat, orig_lng)
                    or not _valid_flight_coords(dest_lat, dest_lng)
                    or alt is None
                    or alt < _OCEANIC_MIN_ALT_M
                    or speed_kt is None
                    or not (_OCEANIC_MIN_SPEED_KT <= speed_kt <= _OCEANIC_MAX_SPEED_KT)
                    or heading is None
                ):
                    _oceanic_anchors.pop(hex_id, None)
                    continue

                route_nm = _haversine_nm(orig_lat, orig_lng, dest_lat, dest_lng)
                if route_nm < _OCEANIC_MIN_ROUTE_NM:
                    _oceanic_anchors.pop(hex_id, None)
                    continue

                rem_nm = _haversine_nm(lat, lng, dest_lat, dest_lng)
                if rem_nm < _OCEANIC_MIN_REM_NM or rem_nm > route_nm * 1.15:
                    _oceanic_anchors.pop(hex_id, None)
                    continue

                gc_bearing = _initial_bearing(lat, lng, dest_lat, dest_lng)
                if _angle_diff_deg(heading, gc_bearing) > _OCEANIC_MAX_BEARING_ERR_DEG:
                    _oceanic_anchors.pop(hex_id, None)
                    continue

                pos_ts = _coerce_finite_float(f.get("pos_ts"))
                anchor_ts = (
                    pos_ts
                    if (pos_ts is not None and now - 1800.0 <= pos_ts <= now + 60.0)
                    else now
                )
                base_copy = copy.deepcopy(f)
                base_copy.pop("trail", None)
                _oceanic_anchors[hex_id] = {
                    "category": cat_key,
                    "anchor_lat": lat,
                    "anchor_lng": lng,
                    "dest_lat": dest_lat,
                    "dest_lng": dest_lng,
                    "speed_knots": speed_kt,
                    "anchor_ts": anchor_ts,
                    "rem_nm": rem_nm,
                    "base": base_copy,
                }


def _synthesize_oceanic_estimates(
    live_real_hexes: set[str],
    now: float,
    live_real_callsigns: set[str] | None = None,
) -> dict[str, list[dict]]:
    """Project great-circle positions for anchored long-haul flights currently out of radar range."""
    out: dict[str, list[dict]] = {
        "commercial_flights": [],
        "private_jets": [],
        "tracked_flights": [],
    }
    if not _oceanic_estimation_enabled():
        return out

    live_cs = live_real_callsigns or set()
    expired: list[str] = []
    with _oceanic_anchors_lock:
        for hex_id, anchor in _oceanic_anchors.items():
            if hex_id in live_real_hexes:
                continue
            anchor_cs = str(anchor["base"].get("callsign") or "").strip().upper()
            if anchor_cs and anchor_cs != "UNKNOWN" and anchor_cs in live_cs:
                continue
            elapsed_s = now - float(anchor["anchor_ts"])
            if elapsed_s <= _OCEANIC_ACTIVATE_AFTER_S:
                continue
            travelled_nm = float(anchor["speed_knots"]) * (elapsed_s / 3600.0)
            rem_nm = float(anchor["rem_nm"])
            if (
                elapsed_s > _OCEANIC_MAX_ESTIMATE_AGE_S
                or travelled_nm >= rem_nm - _OCEANIC_ARRIVAL_BUFFER_NM
            ):
                expired.append(hex_id)
                continue

            fraction = travelled_nm / rem_nm
            est_lat, est_lng = _great_circle_intermediate(
                anchor["anchor_lat"],
                anchor["anchor_lng"],
                anchor["dest_lat"],
                anchor["dest_lng"],
                fraction,
            )
            est_heading = _initial_bearing(
                est_lat, est_lng, anchor["dest_lat"], anchor["dest_lng"]
            )
            est_flight = copy.deepcopy(anchor["base"])
            est_flight["lat"] = round(est_lat, 5)
            est_flight["lng"] = round(est_lng, 5)
            est_flight["heading"] = est_heading
            est_flight["estimated"] = True
            est_flight["last_real_ts"] = round(anchor["anchor_ts"])
            est_flight["pos_ts"] = now
            est_flight["_seen_at"] = now
            est_flight["nac_p"] = None
            est_flight["gnd"] = False
            est_flight["source"] = "Estimated (Oceanic)"
            cat_key = anchor["category"]
            if cat_key in out:
                out[cat_key].append(est_flight)

        for hex_id in expired:
            _oceanic_anchors.pop(hex_id, None)

    return out


def detect_gps_jamming_zones(
    raw_flights: list[dict],
    *,
    min_aircraft: int | None = None,
    min_ratio: float | None = None,
    nacp_threshold: int | None = None,
) -> list[dict]:
    """Detect GPS interference zones from a snapshot of raw ADS-B aircraft.

    Methodology mirrors GPSJam.org / Flightradar24: bin aircraft into 1°x1°
    grid cells, flag cells where the fraction of aircraft reporting degraded
    NACp clears a threshold.

    Inputs
    ------
    raw_flights:
        Iterable of dicts. Each item is expected to carry ``lat``, ``lng``
        (or ``lon``), and ``nac_p``. Records missing position OR missing
        ``nac_p`` entirely (typical for OpenSky-sourced flights) are
        skipped — absence-of-data isn't evidence of anything.

    nac_p == 0 IS counted as degraded. Pre-fix code skipped it on the theory
    that "0 = old transponder, never computed accuracy." That's only half
    right: modern Mode-S Enhanced Surveillance transponders also fall back
    to nac_p=0 when they lose GPS lock entirely — which is exactly the
    jamming signature we're trying to detect. Filtering 0 out was discarding
    the strongest evidence.

    Denoising:
        1. Require ``min_aircraft`` per grid cell for statistical validity.
        2. Subtract 1 from degraded count per cell (GPSJam's technique) so
           a single quirky transponder can't flag an entire zone.
        3. Require ratio ``adjusted_degraded / total > min_ratio``.

    All thresholds default to the module-level constants but can be
    overridden for testing.
    """
    min_aircraft = GPS_JAMMING_MIN_AIRCRAFT if min_aircraft is None else int(min_aircraft)
    min_ratio = GPS_JAMMING_MIN_RATIO if min_ratio is None else float(min_ratio)
    nacp_threshold = (
        GPS_JAMMING_NACP_THRESHOLD if nacp_threshold is None else int(nacp_threshold)
    )

    jamming_grid: dict[str, dict[str, int]] = {}
    for rf in raw_flights or []:
        rlat = rf.get("lat")
        rlng = rf.get("lng") if rf.get("lng") is not None else rf.get("lon")
        if rlat is None or rlng is None:
            continue
        nacp = rf.get("nac_p")
        if nacp is None:
            continue
        grid_key = f"{int(rlat)},{int(rlng)}"
        cell = jamming_grid.setdefault(grid_key, {"degraded": 0, "total": 0})
        cell["total"] += 1
        if nacp < nacp_threshold:
            cell["degraded"] += 1

    jamming_zones: list[dict] = []
    for gk, counts in jamming_grid.items():
        if counts["total"] < min_aircraft:
            continue
        adjusted_degraded = max(counts["degraded"] - 1, 0)
        if adjusted_degraded == 0:
            continue
        ratio = adjusted_degraded / counts["total"]
        if ratio > min_ratio:
            lat_i, lng_i = gk.split(",")
            severity = "low" if ratio < 0.5 else "medium" if ratio < 0.75 else "high"
            jamming_zones.append(
                {
                    "lat": int(lat_i) + 0.5,
                    "lng": int(lng_i) + 0.5,
                    "severity": severity,
                    "ratio": round(ratio, 2),
                    "degraded": counts["degraded"],
                    "total": counts["total"],
                }
            )
    return jamming_zones


# ---------------------------------------------------------------------------
# OpenSky Network API Client (OAuth2)
# ---------------------------------------------------------------------------
class OpenSkyClient:
    def __init__(self, client_id, client_secret):
        self.client_id = client_id
        self.client_secret = client_secret
        self.token = None
        self.expires_at = 0

    def get_token(self):
        if self.token and time.time() < self.expires_at - 60:
            return self.token
        url = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token"
        data = {
            "grant_type": "client_credentials",
            "client_id": self.client_id,
            "client_secret": self.client_secret,
        }
        try:
            r = requests.post(url, data=data, timeout=10)
            if r.status_code == 200:
                res = r.json()
                self.token = res.get("access_token")
                self.expires_at = time.time() + res.get("expires_in", 1800)
                logger.info("OpenSky OAuth2 token refreshed.")
                return self.token
            else:
                logger.error(f"OpenSky Auth Failed: {r.status_code} {r.text}")
        except (
            requests.RequestException,
            ConnectionError,
            TimeoutError,
            ValueError,
            KeyError,
        ) as e:
            logger.error(f"OpenSky Auth Exception: {e}")
        return None


opensky_client = OpenSkyClient(
    client_id=os.environ.get("OPENSKY_CLIENT_ID", ""),
    client_secret=os.environ.get("OPENSKY_CLIENT_SECRET", ""),
)

# Throttling and caching for OpenSky (400 req/day limit)
last_opensky_fetch = 0
cached_opensky_flights = []
_opensky_cache_lock = threading.Lock()

# ---------------------------------------------------------------------------
# Supplemental ADS-B & Oceanic ADS-C sources for remote / blind-spot coverage
# ---------------------------------------------------------------------------
# 250 NM hotspots covering Siberia, Western China, Africa, and key Atlantic /
# Pacific / Indian Ocean island corridors where continental ground networks
# thin out. Paced serially (>= 1.5s) on a 30-min cache interval so we stay
# well below adsb.fi's 1 req/s guideline and abort cleanly on HTTP 429.
_BLIND_SPOT_REGIONS = [
    # Eurasia / Siberia / Western China
    {"name": "Yekaterinburg", "lat": 56.8, "lon": 60.6, "radius_nm": 250},
    {"name": "Novosibirsk", "lat": 55.0, "lon": 82.9, "radius_nm": 250},
    {"name": "Krasnoyarsk", "lat": 56.0, "lon": 92.9, "radius_nm": 250},
    {"name": "Vladivostok", "lat": 43.1, "lon": 131.9, "radius_nm": 250},
    {"name": "Urumqi", "lat": 43.8, "lon": 87.6, "radius_nm": 250},
    {"name": "Chengdu", "lat": 30.6, "lon": 104.1, "radius_nm": 250},
    # Africa & Indian Ocean
    {"name": "Lagos-Accra", "lat": 6.5, "lon": 3.4, "radius_nm": 250},
    {"name": "Addis Ababa", "lat": 9.0, "lon": 38.7, "radius_nm": 250},
    {"name": "Cairo", "lat": 30.1, "lon": 31.4, "radius_nm": 250},
    {"name": "Casablanca", "lat": 33.4, "lon": -7.6, "radius_nm": 250},
    {"name": "Nairobi", "lat": -1.3, "lon": 36.8, "radius_nm": 250},
    {"name": "Johannesburg", "lat": -26.1, "lon": 28.2, "radius_nm": 250},
    {"name": "Cape Town", "lat": -34.0, "lon": 18.6, "radius_nm": 250},
    {"name": "Mauritius", "lat": -20.4, "lon": 57.7, "radius_nm": 250},
    # North / Mid-Atlantic Oceanic Island Corridors
    {"name": "Reykjavik", "lat": 64.1, "lon": -21.9, "radius_nm": 250},
    {"name": "Azores", "lat": 38.7, "lon": -27.2, "radius_nm": 250},
    {"name": "Bermuda", "lat": 32.3, "lon": -64.8, "radius_nm": 250},
    {"name": "Canary Islands", "lat": 28.1, "lon": -15.4, "radius_nm": 250},
    {"name": "Cape Verde", "lat": 16.7, "lon": -22.9, "radius_nm": 250},
    # Pacific Oceanic Island Corridors
    {"name": "Hawaii", "lat": 21.3, "lon": -157.8, "radius_nm": 250},
    {"name": "Fiji-Nadi", "lat": -17.8, "lon": 177.4, "radius_nm": 250},
    {"name": "Guam", "lat": 13.5, "lon": 144.8, "radius_nm": 250},
]
_SUPPLEMENTAL_FETCH_INTERVAL = 1800
_AIRPLANES_LIVE_DELAY_SECONDS = 1.5
_AIRPLANES_LIVE_DELAY_JITTER_SECONDS = 0.4
_ADSB_FI_DELAY_SECONDS = 1.5
_ADSB_FI_DELAY_JITTER_SECONDS = 0.4
last_supplemental_fetch = 0
cached_supplemental_flights = []
_supplemental_cache_lock = threading.Lock()
_supplemental_in_flight = False
_airplanes_live_backoff_until = 0.0
_adsb_fi_backoff_until = 0.0

# adsb.lol cooldown state — shared across flights.py and military.py
_adsb_lol_lock = threading.Lock()
_adsb_lol_backoff_until = 0.0

# Lazy one-shot loader so UI-saved keys in data/operator_api_keys.env activate on restart
_persisted_keys_loaded = False
_persisted_keys_lock = threading.Lock()


def _ensure_persisted_keys_loaded() -> None:
    global _persisted_keys_loaded
    if _persisted_keys_loaded:
        return
    with _persisted_keys_lock:
        if _persisted_keys_loaded:
            return
        try:
            from services.api_settings import load_persisted_api_keys_into_environ
            load_persisted_api_keys_into_environ()
        except Exception:
            pass
        _persisted_keys_loaded = True


def is_adsb_lol_backed_off() -> bool:
    with _adsb_lol_lock:
        return time.time() < _adsb_lol_backoff_until


def record_adsb_lol_backoff(delay_s: float) -> None:
    global _adsb_lol_backoff_until
    with _adsb_lol_lock:
        _adsb_lol_backoff_until = max(_adsb_lol_backoff_until, time.time() + max(float(delay_s), 1.0))


def is_airplanes_live_backed_off() -> bool:
    with _supplemental_cache_lock:
        return time.time() < _airplanes_live_backoff_until


def record_airplanes_live_backoff(delay_s: float) -> None:
    global _airplanes_live_backoff_until
    with _supplemental_cache_lock:
        _airplanes_live_backoff_until = max(
            _airplanes_live_backoff_until, time.time() + max(float(delay_s), 1.0)
        )


# AvioADSB ADS-C oceanic & remote position feed (CC BY-NC 4.0)
# Anonymous limit: 100 req/day, 1 req/10s, limit<=50 -> 18 min cadence = 80 req/day max.
# Contributor API key limit: 10,000 req/mo, 1 req/s, limit<=500 -> 5 min cadence = ~8,640/mo.
_AVIOADSB_ADSC_BASE_URL = "https://avioadsb.org/v1/adsc"
_AVIOADSB_ANON_LIMIT = 50
_AVIOADSB_KEYED_LIMIT = 500
_AVIOADSB_ANON_INTERVAL_S = 1080  # 18 minutes
_AVIOADSB_KEYED_INTERVAL_S = 300  # 5 minutes
_AVIOADSB_MIN_REMAINING_BUFFER = 5
_ADSC_MAX_AGE_S = 2700  # 45 minutes
last_avioadsb_fetch = 0.0
avioadsb_backoff_until = 0.0
_avioadsb_force_anon_limit = False
cached_avioadsb_flights: list[dict] = []
_avioadsb_cache_lock = threading.Lock()


def _get_header_ci(headers, name: str):
    """Case-insensitive lookup on a mapping/Requests CaseInsensitiveDict."""
    if not headers:
        return None
    val = headers.get(name)
    if val is not None:
        return val
    target = name.lower()
    for k, v in headers.items():
        if str(k).lower() == target:
            return v
    return None


def _coerce_finite_float(value) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _parse_epoch_ts(value) -> float | None:
    """Parse a finite Unix epoch timestamp or ISO-8601 datetime string; return None if invalid."""
    num = _coerce_finite_float(value)
    if num is not None:
        # Handle millisecond epoch timestamps gracefully
        if num > 1e12:
            num = num / 1000.0
        return num if num > 1_000_000_000 else None
    if isinstance(value, str):
        cleaned = value.strip()
        if not cleaned:
            return None
        try:
            if cleaned.endswith("Z"):
                cleaned = cleaned[:-1] + "+00:00"
            dt = datetime.fromisoformat(cleaned)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.timestamp()
        except ValueError:
            return None
    return None


def _parse_retry_after(headers, default_s: float) -> float:
    """Parse HTTP Retry-After (seconds or RFC 9110 HTTP-date) or X-RateLimit-Reset."""
    if not headers:
        return default_s
    raw = _get_header_ci(headers, "Retry-After")
    if raw is not None:
        num = _coerce_finite_float(raw)
        if num is not None:
            return max(num, 1.0)
        if isinstance(raw, str):
            try:
                dt = parsedate_to_datetime(raw.strip())
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                return max(dt.timestamp() - time.time(), 1.0)
            except (TypeError, ValueError, OverflowError):
                pass
    reset = _get_header_ci(headers, "X-RateLimit-Reset")
    if reset is not None:
        reset_val = _coerce_finite_float(reset)
        if reset_val is not None:
            now = time.time()
            # Handle either epoch timestamp or relative seconds
            if reset_val > 1_000_000_000:
                return max(reset_val - now, 1.0)
            return max(reset_val, 1.0)
    return default_s


def _valid_flight_coords(lat, lon) -> bool:
    la = _coerce_finite_float(lat)
    lo = _coerce_finite_float(lon)
    if la is None or lo is None:
        return False
    if not (-90.0 <= la <= 90.0 and -180.0 <= lo <= 180.0):
        return False
    return not (abs(la) < 0.01 and abs(lo) < 0.01)


def _initial_bearing(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute compass bearing (0..360) from (lat1, lon1) toward (lat2, lon2)."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlon = math.radians(lon2 - lon1)
    x = math.sin(dlon) * math.cos(phi2)
    y = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlon)
    return round(math.degrees(math.atan2(x, y)) % 360.0, 1)


def reset_flight_provider_backoffs() -> None:
    """Clear rate-limit backoff timers (e.g. after operator saves a new API key)."""
    global _airplanes_live_backoff_until, _adsb_fi_backoff_until, _adsb_lol_backoff_until
    global avioadsb_backoff_until, last_avioadsb_fetch, last_supplemental_fetch
    global _avioadsb_force_anon_limit, _supplemental_in_flight
    with _supplemental_cache_lock:
        _airplanes_live_backoff_until = 0.0
        _adsb_fi_backoff_until = 0.0
        last_supplemental_fetch = 0
        _supplemental_in_flight = False
    with _adsb_lol_lock:
        _adsb_lol_backoff_until = 0.0
    with _avioadsb_cache_lock:
        avioadsb_backoff_until = 0.0
        last_avioadsb_fetch = 0.0
        _avioadsb_force_anon_limit = False

# Helicopter type codes (backend classification)
_HELI_TYPES_BACKEND = {
    "R22",
    "R44",
    "R66",
    "B06",
    "B06T",
    "B204",
    "B205",
    "B206",
    "B212",
    "B222",
    "B230",
    "B407",
    "B412",
    "B427",
    "B429",
    "B430",
    "B505",
    "B525",
    "AS32",
    "AS35",
    "AS50",
    "AS55",
    "AS65",
    "EC20",
    "EC25",
    "EC30",
    "EC35",
    "EC45",
    "EC55",
    "EC75",
    "H125",
    "H130",
    "H135",
    "H145",
    "H155",
    "H160",
    "H175",
    "H215",
    "H225",
    "S55",
    "S58",
    "S61",
    "S64",
    "S70",
    "S76",
    "S92",
    "A109",
    "A119",
    "A139",
    "A169",
    "A189",
    "AW09",
    "MD52",
    "MD60",
    "MDHI",
    "MD90",
    "NOTR",
    "B47G",
    "HUEY",
    "GAMA",
    "CABR",
    "EXE",
}

# Private jet ICAO type designator codes
PRIVATE_JET_TYPES = {
    "G150",
    "G200",
    "G280",
    "GLEX",
    "G500",
    "G550",
    "G600",
    "G650",
    "G700",
    "GLF2",
    "GLF3",
    "GLF4",
    "GLF5",
    "GLF6",
    "GL5T",
    "GL7T",
    "GV",
    "GIV",
    "CL30",
    "CL35",
    "CL60",
    "BD70",
    "BD10",
    "GL5T",
    "GL7T",
    "CRJ1",
    "CRJ2",
    "C25A",
    "C25B",
    "C25C",
    "C500",
    "C501",
    "C510",
    "C525",
    "C526",
    "C550",
    "C560",
    "C56X",
    "C680",
    "C68A",
    "C700",
    "C750",
    "FA10",
    "FA20",
    "FA50",
    "FA7X",
    "FA8X",
    "F900",
    "F2TH",
    "ASTR",
    "E35L",
    "E545",
    "E550",
    "E55P",
    "LEGA",
    "PH10",
    "PH30",
    "LJ23",
    "LJ24",
    "LJ25",
    "LJ28",
    "LJ31",
    "LJ35",
    "LJ36",
    "LJ40",
    "LJ45",
    "LJ55",
    "LJ60",
    "LJ70",
    "LJ75",
    "H25A",
    "H25B",
    "H25C",
    "HA4T",
    "BE40",
    "PRM1",
    "HDJT",
    "PC24",
    "EA50",
    "SF50",
    "GALX",
}

# Flight trails state
flight_trails = {}  # {icao_hex: {points: [[lat, lng, alt, ts], ...], last_seen: ts}}
_trails_lock = threading.Lock()
_MAX_TRACKED_TRAILS = None  # do not LRU-evict flight trails


def get_flight_trail(icao24: str) -> list:
    """Return the accumulated trail for a single aircraft without expanding live payloads."""
    hex_id = str(icao24 or "").strip().lower()
    if not hex_id:
        return []
    with _trails_lock:
        points = flight_trails.get(hex_id, {}).get("points", [])
        return [list(point) for point in points]

# Route enrichment is now served from services.fetchers.route_database, which
# bulk-loads vrs-standing-data.adsb.lol/routes.csv.gz once per day and looks up
# callsigns from an in-memory index. Replaces the legacy /api/0/routeset POST,
# which was both blocked under the ShadowBroker UA (HTTP 451) and broken
# upstream (returning 201 with empty body even for unblocked clients).


def _fetch_supplemental_sources(seen_hex: set) -> list:
    """Fetch from adsb.fi (keyless) and airplanes.live (when keyed) for remote & oceanic islands."""
    global last_supplemental_fetch, cached_supplemental_flights
    global _adsb_fi_backoff_until, _supplemental_in_flight

    _ensure_persisted_keys_loaded()
    now = time.time()
    with _supplemental_cache_lock:
        if _supplemental_in_flight or (now - last_supplemental_fetch < _SUPPLEMENTAL_FETCH_INTERVAL):
            return [
                f
                for f in cached_supplemental_flights
                if f.get("hex", "").lower().strip() not in seen_hex
            ]
        # Reserve the slot immediately so overlapping 60s enrichment threads
        # cannot launch duplicate parallel sweeps of all 22 hotspots.
        _supplemental_in_flight = True
        last_supplemental_fetch = now
        ap_backed_off = now < _airplanes_live_backoff_until
        fi_backed_off = now < _adsb_fi_backoff_until

    new_supplemental = []
    supplemental_hex = set()

    try:
        # airplanes.live requires an API key (unauthenticated requests return HTTP 403).
        # Skip cleanly when unconfigured so we never spam 403s.
        ap_api_key = os.environ.get("AIRPLANES_LIVE_API_KEY", "").strip()
        if ap_api_key and not ap_backed_off:
            ap_headers = {"X-API-Key": ap_api_key}
            try:
                for idx, region in enumerate(_BLIND_SPOT_REGIONS):
                    try:
                        url = (
                            f"https://api.airplanes.live/v2/point/"
                            f"{region['lat']}/{region['lon']}/{region['radius_nm']}"
                        )
                        res = fetch_with_curl(url, timeout=10, headers=ap_headers)
                        if res.status_code == 200:
                            data = res.json()
                            for f in data.get("ac", []):
                                h = f.get("hex", "").lower().strip()
                                if h and h not in seen_hex and h not in supplemental_hex:
                                    f["supplemental_source"] = "airplanes.live"
                                    new_supplemental.append(f)
                                    supplemental_hex.add(h)
                        elif res.status_code in (401, 403, 429):
                            delay = _parse_retry_after(
                                getattr(res, "headers", None),
                                float(_SUPPLEMENTAL_FETCH_INTERVAL),
                            )
                            backoff = max(delay, float(_SUPPLEMENTAL_FETCH_INTERVAL))
                            record_airplanes_live_backoff(backoff)
                            logger.warning(
                                f"airplanes.live returned HTTP {res.status_code}; "
                                f"backing off for {int(backoff)}s"
                            )
                            break
                    except (
                        requests.RequestException,
                        ConnectionError,
                        TimeoutError,
                        ValueError,
                        KeyError,
                        json.JSONDecodeError,
                        OSError,
                    ) as e:
                        logger.debug(f"airplanes.live {region['name']} failed: {e}")
                    if idx < len(_BLIND_SPOT_REGIONS) - 1:
                        time.sleep(
                            _AIRPLANES_LIVE_DELAY_SECONDS
                            + random.uniform(0.0, _AIRPLANES_LIVE_DELAY_JITTER_SECONDS)
                        )
            except (
                requests.RequestException,
                ConnectionError,
                TimeoutError,
                ValueError,
                KeyError,
                OSError,
            ) as e:
                logger.warning(f"airplanes.live supplemental fetch failed: {e}")

        ap_count = len(new_supplemental)

        if not fi_backed_off:
            try:
                for idx, region in enumerate(_BLIND_SPOT_REGIONS):
                    try:
                        url = (
                            f"https://opendata.adsb.fi/api/v3/lat/"
                            f"{region['lat']}/lon/{region['lon']}/dist/{region['radius_nm']}"
                        )
                        res = fetch_with_curl(url, timeout=10)
                        if res.status_code == 200:
                            data = res.json()
                            for f in data.get("ac", []):
                                h = f.get("hex", "").lower().strip()
                                if h and h not in seen_hex and h not in supplemental_hex:
                                    f["supplemental_source"] = "adsb.fi"
                                    new_supplemental.append(f)
                                    supplemental_hex.add(h)
                        elif res.status_code == 429:
                            delay = _parse_retry_after(
                                getattr(res, "headers", None),
                                float(_SUPPLEMENTAL_FETCH_INTERVAL),
                            )
                            backoff = max(delay, float(_SUPPLEMENTAL_FETCH_INTERVAL))
                            with _supplemental_cache_lock:
                                _adsb_fi_backoff_until = max(
                                    _adsb_fi_backoff_until, time.time() + backoff
                                )
                            logger.warning(
                                f"adsb.fi rate-limited (HTTP 429); aborting remaining "
                                f"regions and backing off {int(backoff)}s"
                            )
                            break
                    except (
                        requests.RequestException,
                        ConnectionError,
                        TimeoutError,
                        ValueError,
                        KeyError,
                        json.JSONDecodeError,
                        OSError,
                    ) as e:
                        logger.debug(f"adsb.fi {region['name']} failed: {e}")
                    if idx < len(_BLIND_SPOT_REGIONS) - 1:
                        time.sleep(
                            _ADSB_FI_DELAY_SECONDS
                            + random.uniform(0.0, _ADSB_FI_DELAY_JITTER_SECONDS)
                        )
            except (
                requests.RequestException,
                ConnectionError,
                TimeoutError,
                ValueError,
                KeyError,
                OSError,
            ) as e:
                logger.warning(f"adsb.fi supplemental fetch failed: {e}")

        fi_count = len(new_supplemental) - ap_count

        with _supplemental_cache_lock:
            if new_supplemental:
                cached_supplemental_flights = new_supplemental
            last_supplemental_fetch = time.time()
            result_snapshot = [
                f
                for f in (new_supplemental or cached_supplemental_flights)
                if f.get("hex", "").lower().strip() not in seen_hex
            ]
        if new_supplemental:
            _mark_fresh("supplemental_flights")

        logger.info(
            f"Supplemental: +{len(new_supplemental)} new aircraft from remote/island "
            f"hotspots (airplanes.live: {ap_count}, adsb.fi: {fi_count})"
        )
        return result_snapshot
    finally:
        with _supplemental_cache_lock:
            _supplemental_in_flight = False


def _fetch_avioadsb_adsc(seen_hex: set) -> list:
    """Fetch oceanic & remote ADS-C position reports from AvioADSB (CC BY-NC 4.0).

    Strictly obeys AvioADSB rate limits:
      - Anonymous: 1 req / 18 min (<= 80/day, under the 100/day cap), limit=50.
      - Keyed (AVIOADSB_API_KEY): 1 req / 5 min (<= ~8,640/mo, under 10k/mo cap), limit=500.
      - Honors X-RateLimit-Remaining, X-RateLimit-Reset, and HTTP 429 Retry-After.
    """
    global last_avioadsb_fetch, avioadsb_backoff_until, cached_avioadsb_flights
    global _avioadsb_force_anon_limit

    _ensure_persisted_keys_loaded()
    enabled_raw = os.environ.get("AVIOADSB_ENABLED", "true").strip().lower()
    if enabled_raw in {"0", "false", "no", "off"}:
        return []

    api_key = os.environ.get("AVIOADSB_API_KEY", "").strip()
    now = time.time()

    def _fresh_cached() -> list:
        cutoff = time.time() - _ADSC_MAX_AGE_S
        return [
            f
            for f in cached_avioadsb_flights
            if f.get("hex", "").lower().strip() not in seen_hex
            and float(f.get("pos_ts") or 0) >= cutoff
        ]

    with _avioadsb_cache_lock:
        use_keyed = bool(api_key) and not _avioadsb_force_anon_limit
        interval_s = _AVIOADSB_KEYED_INTERVAL_S if use_keyed else _AVIOADSB_ANON_INTERVAL_S
        limit = _AVIOADSB_KEYED_LIMIT if use_keyed else _AVIOADSB_ANON_LIMIT
        if now < avioadsb_backoff_until or (now - last_avioadsb_fetch) < interval_s:
            return _fresh_cached()
        # Reserve the slot immediately so concurrent cycles cannot double-fire.
        last_avioadsb_fetch = now

    url = f"{_AVIOADSB_ADSC_BASE_URL}?limit={limit}"
    # Only send X-API-Key when actively using the keyed tier (never send a rejected/expired key).
    headers = {"X-API-Key": api_key} if use_keyed else None
    try:
        res = fetch_with_curl(url, timeout=12, headers=headers)
        resp_headers = getattr(res, "headers", None) or {}

        if res.status_code in (401, 403):
            backoff = float(_AVIOADSB_ANON_INTERVAL_S)
            with _avioadsb_cache_lock:
                if use_keyed:
                    _avioadsb_force_anon_limit = True
                avioadsb_backoff_until = max(avioadsb_backoff_until, time.time() + backoff)
            logger.warning(
                f"AvioADSB returned HTTP {res.status_code}; "
                f"{'falling back to anonymous tier and ' if use_keyed else ''}"
                f"backing off {int(backoff)}s"
            )
            with _avioadsb_cache_lock:
                return _fresh_cached()

        if res.status_code == 422 and use_keyed:
            # Inactive/expired contributor key fell back to anonymous tier (limit<=50).
            # Degrade gracefully on the next scheduled cycle without double-bursting.
            with _avioadsb_cache_lock:
                _avioadsb_force_anon_limit = True
                avioadsb_backoff_until = max(
                    avioadsb_backoff_until, time.time() + float(_AVIOADSB_ANON_INTERVAL_S)
                )
            logger.warning(
                "AvioADSB rejected keyed limit=500 (HTTP 422); falling back to anonymous limit=50 & 18-min cadence"
            )
            with _avioadsb_cache_lock:
                return _fresh_cached()

        if res.status_code == 429:
            delay = _parse_retry_after(resp_headers, float(interval_s))
            backoff = max(delay, float(interval_s))
            with _avioadsb_cache_lock:
                avioadsb_backoff_until = max(avioadsb_backoff_until, time.time() + backoff)
            logger.warning(
                f"AvioADSB ADS-C rate-limited (HTTP 429); backing off {int(backoff)}s"
            )
            with _avioadsb_cache_lock:
                return _fresh_cached()

        if res.status_code != 200:
            logger.debug(f"AvioADSB ADS-C returned HTTP {res.status_code}")
            with _avioadsb_cache_lock:
                return _fresh_cached()

        # Respect proactive rate-limit budget headers so we never hit 0.
        rem_raw = _get_header_ci(resp_headers, "X-RateLimit-Remaining")
        if rem_raw is not None:
            rem_val = _coerce_finite_float(rem_raw)
            if rem_val is not None and rem_val <= _AVIOADSB_MIN_REMAINING_BUFFER:
                reset_delay = _parse_retry_after(resp_headers, 3600.0)
                backoff = max(reset_delay, float(interval_s))
                with _avioadsb_cache_lock:
                    avioadsb_backoff_until = max(avioadsb_backoff_until, time.time() + backoff)
                logger.info(
                    f"AvioADSB remaining quota low ({int(rem_val)}); pausing {int(backoff)}s until reset"
                )

        payload = res.json()
        reports = payload.get("reports") if isinstance(payload, dict) else []
        if not isinstance(reports, list):
            reports = []

        now_ts = time.time()
        cutoff = now_ts - _ADSC_MAX_AGE_S
        parsed_by_hex: dict[str, dict] = {}
        for rep in reports:
            if not isinstance(rep, dict):
                continue
            hex_code = str(rep.get("hex") or "").strip().lower()
            if not hex_code:
                continue
            adsc = rep.get("adsc")
            if not isinstance(adsc, dict):
                continue
            lat = _coerce_finite_float(adsc.get("lat"))
            lon = _coerce_finite_float(adsc.get("lon"))
            if not _valid_flight_coords(lat, lon):
                continue
            pos_ts_raw = adsc.get("timestamp") if adsc.get("timestamp") is not None else rep.get("received")
            pos_ts = _parse_epoch_ts(pos_ts_raw)
            if pos_ts is None or pos_ts < cutoff or pos_ts > now_ts + 300:
                continue

            existing = parsed_by_hex.get(hex_code)
            if existing is not None and pos_ts < float(existing.get("pos_ts", 0)):
                continue

            alt_ft = _coerce_finite_float(adsc.get("alt_ft"))
            alt_baro = alt_ft if (alt_ft is not None and -1000.0 <= alt_ft <= 80000.0) else 0
            earth_ref = adsc.get("earth_ref") if isinstance(adsc.get("earth_ref"), dict) else {}
            track = _coerce_finite_float(earth_ref.get("true_track"))
            if track is None:
                # Fall back to initial bearing toward next predicted oceanic waypoint.
                pred = adsc.get("predicted_route")
                nxt = pred.get("next") if isinstance(pred, dict) else None
                if isinstance(nxt, dict) and _valid_flight_coords(nxt.get("lat"), nxt.get("lon")):
                    track = _initial_bearing(lat, lon, float(nxt["lat"]), float(nxt["lon"]))
                else:
                    track = 0.0
            gs = _coerce_finite_float(earth_ref.get("ground_speed_kt"))
            if gs is not None and not (0.0 <= gs <= 1200.0):
                gs = None

            callsign = str(rep.get("flight") or rep.get("tail") or hex_code.upper()).strip()
            parsed_by_hex[hex_code] = {
                "hex": hex_code,
                "flight": callsign,
                "r": str(rep.get("tail") or "N/A").strip() or "N/A",
                "t": str(rep.get("t") or "Unknown").strip() or "Unknown",
                "lat": lat,
                "lon": lon,
                "alt_baro": alt_baro,
                "track": track % 360.0,
                "gs": gs,
                "pos_ts": pos_ts,
                "source": "AvioADSB (ADS-C)",
                "supplemental_source": "AvioADSB (ADS-C)",
                "datalink_link": str(rep.get("link") or "adsc").strip().lower(),
            }

        fresh_list = list(parsed_by_hex.values())
        with _avioadsb_cache_lock:
            cached_avioadsb_flights = fresh_list
        if fresh_list:
            _mark_fresh("supplemental_flights")
            logger.info(
                f"AvioADSB ADS-C: {len(fresh_list)} oceanic/remote aircraft cached "
                f"({'keyed' if use_keyed else 'anon'} cadence={interval_s}s)"
            )
        return [
            f for f in fresh_list if f.get("hex", "").lower().strip() not in seen_hex
        ]
    except (
        requests.RequestException,
        ConnectionError,
        TimeoutError,
        ValueError,
        KeyError,
        json.JSONDecodeError,
        OSError,
    ) as e:
        logger.debug(f"AvioADSB ADS-C fetch failed: {e}")
        with _avioadsb_cache_lock:
            return _fresh_cached()


def _classify_and_publish(all_adsb_flights):
    """Shared pipeline: normalize raw ADS-B data → classify → merge → publish to latest_data.

    Called once immediately after adsb.lol returns (fast path, ~3-5s),
    then again after OpenSky + supplemental gap-fill enrichment.
    """
    flights = []

    if not all_adsb_flights:
        return

    for f in all_adsb_flights:
        try:
            lat = f.get("lat")
            lng = f.get("lon")
            heading = f.get("track") or 0

            if lat is None or lng is None:
                continue

            flight_str = str(f.get("flight", "UNKNOWN")).strip()
            if not flight_str or flight_str == "UNKNOWN":
                flight_str = str(f.get("hex", "Unknown"))

            origin_loc = None
            dest_loc = None
            origin_name = "UNKNOWN"
            dest_name = "UNKNOWN"

            cached_route = lookup_route(flight_str)
            if cached_route:
                origin_name = cached_route["orig_name"]
                dest_name = cached_route["dest_name"]
                origin_loc = cached_route["orig_loc"]
                dest_loc = cached_route["dest_loc"]
            elif f.get("swim_dep_arpt") and f.get("swim_arr_arpt"):
                orig_ap = lookup_airport(f["swim_dep_arpt"])
                dest_ap = lookup_airport(f["swim_arr_arpt"])
                if orig_ap and dest_ap:
                    origin_name = (
                        f"{orig_ap['iata']}: {orig_ap['name']}"
                        if orig_ap.get("iata")
                        else orig_ap["name"]
                    )
                    dest_name = (
                        f"{dest_ap['iata']}: {dest_ap['name']}"
                        if dest_ap.get("iata")
                        else dest_ap["name"]
                    )
                    origin_loc = [orig_ap["lon"], orig_ap["lat"]]
                    dest_loc = [dest_ap["lon"], dest_ap["lat"]]

            airline_code = ""
            match = _RE_AIRLINE_CODE_1.match(flight_str)
            if not match:
                match = _RE_AIRLINE_CODE_2.match(flight_str)
            if match:
                airline_code = match.group(1)

            alt_raw = f.get("alt_baro")
            alt_value = 0
            if isinstance(alt_raw, (int, float)):
                alt_value = alt_raw * 0.3048

            gs_knots = f.get("gs")
            speed_knots = round(gs_knots, 1) if isinstance(gs_knots, (int, float)) else None

            # OpenSky's /states/all doesn't carry the aircraft type, so its
            # records arrive with t="Unknown". Backfill from the OpenSky
            # aircraft metadata DB by ICAO24 hex so heli classification and
            # downstream emissions enrichment both see a real type code.
            raw_type = str(f.get("t") or "").strip()
            if not raw_type or raw_type.lower() == "unknown":
                looked_up_type = lookup_aircraft_type(f.get("hex", ""))
                if looked_up_type:
                    f["t"] = looked_up_type
                    raw_type = looked_up_type

            model_upper = raw_type.upper()
            if model_upper == "TWR":
                continue

            ac_category = "heli" if model_upper in _HELI_TYPES_BACKEND else "plane"

            # Source attribution: prefer the explicit ``source`` tag stamped
            # at fetch time (adsb.lol, OpenSky). If absent, fall back to the
            # legacy ``supplemental_source`` (airplanes.live, adsb.fi) so
            # supplementals are still attributed without changing their
            # tagger. Final fallback "adsb.lol" preserves prior behavior for
            # any caller that synthesizes records without going through one
            # of our fetchers (e.g. tests).
            source = (
                f.get("source")
                or f.get("supplemental_source")
                or "adsb.lol"
            )
            flights.append(
                {
                    "callsign": flight_str,
                    "country": lookup_country(f.get("hex", "")),
                    "lng": float(lng),
                    "lat": float(lat),
                    "alt": alt_value,
                    "heading": heading,
                    "type": "flight",
                    "origin_loc": origin_loc,
                    "dest_loc": dest_loc,
                    "origin_name": origin_name,
                    "dest_name": dest_name,
                    "registration": f.get("r", "N/A"),
                    "model": f.get("t", "Unknown"),
                    "icao24": f.get("hex", ""),
                    "speed_knots": speed_knots,
                    "squawk": f.get("squawk", ""),
                    "airline_code": airline_code,
                    "airline_name": lookup_airline_name(airline_code),
                    "aircraft_category": ac_category,
                    "nac_p": f.get("nac_p"),
                    "source": source,
                    "pos_ts": f.get("pos_ts") if isinstance(f.get("pos_ts"), (int, float)) else None,
                    "gnd": ground_for(lat, lng, alt_value, speed_knots),
                }
            )
        except (ValueError, TypeError, KeyError, AttributeError) as loop_e:
            logger.error(f"Flight interpolation error: {loop_e}")
            continue

    # --- Classification ---
    commercial = []
    private_jets = []
    private_ga = []
    tracked = []

    for f in flights:
        enrich_with_plane_alert(f)
        enrich_with_tracked_names(f)
        # Attach fuel-burn / CO2 emissions estimate when model is known.
        # OpenSky's /states/all doesn't carry aircraft type, so OpenSky-sourced
        # flights arrive with model="Unknown". For tracked planes, the
        # Plane-Alert DB has the friendly type name in alert_type, and the
        # emissions aliases table already maps those names to ICAO codes.
        model = f.get("model")
        if not model or model.strip().lower() in {"", "unknown"}:
            model = f.get("alert_type") or ""
        if model:
            emi = get_emissions_info(model)
            if emi:
                # Cumulative fuel/CO2: multiply the per-hour rate by how
                # long we've been observing this airframe. Users want to
                # see the *amount* burned, not just the rate. If we've
                # never seen this hex before, observed_seconds is 0 and
                # the cumulative values are 0 until the next refresh —
                # the rate is still useful info on its own.
                observed_seconds = _record_flight_observation(
                    f.get("icao24") or ""
                )
                elapsed_h = observed_seconds / 3600.0
                emi = {
                    **emi,
                    "observed_seconds": observed_seconds,
                    "fuel_gallons_burned": round(emi["fuel_gph"] * elapsed_h, 1),
                    "co2_kg_emitted": round(emi["co2_kg_per_hour"] * elapsed_h, 1),
                }
                f["emissions"] = emi

        callsign = f.get("callsign", "").strip().upper()
        is_commercial_format = bool(re.match(r"^[A-Z]{3}\d{1,4}[A-Z]{0,2}$", callsign))
        is_datalink_iata_commercial = (
            f.get("source") in ("AvioADSB (ADS-C)", "Airframes.io (Datalink)")
            and bool(_RE_IATA_FLIGHT.match(callsign))
        )

        if f.get("alert_category"):
            f["type"] = "tracked_flight"
            tracked.append(f)
        elif f.get("airline_code") or is_commercial_format or is_datalink_iata_commercial:
            f["type"] = "commercial_flight"
            commercial.append(f)
        elif f.get("model", "").upper() in PRIVATE_JET_TYPES:
            f["type"] = "private_jet"
            private_jets.append(f)
        else:
            f["type"] = "private_ga"
            private_ga.append(f)

    # --- Smart merge: protect against partial API failures ---
    with _data_lock:
        prev_commercial_count = sum(
            1 for f in latest_data.get("commercial_flights", []) if not f.get("estimated")
        )
        prev_private_jets_count = sum(
            1 for f in latest_data.get("private_jets", []) if not f.get("estimated")
        )
        prev_private_flights_count = sum(
            1 for f in latest_data.get("private_flights", []) if not f.get("estimated")
        )
    prev_total = prev_commercial_count + prev_private_jets_count + prev_private_flights_count
    new_total = len(commercial) + len(private_jets) + len(private_ga)

    if new_total == 0:
        logger.warning("No civilian flights found! Skipping overwrite to prevent clearing the map.")
    elif prev_total > 100 and new_total < prev_total * 0.5:
        logger.warning(
            f"Flight count dropped from {prev_total} to {new_total} (>50% loss). Keeping previous data to prevent flicker."
        )
    else:
        _now = time.time()

        # Refresh long-haul transoceanic anchors from all real observations in this batch
        _update_oceanic_anchors(
            {
                "commercial_flights": commercial,
                "private_jets": private_jets,
                "tracked_flights": tracked,
            },
            drop_hexes={str(f.get("icao24") or "").strip().lower() for f in private_ga if f.get("icao24")},
            now=_now,
        )

        def _norm_cs(f):
            cs = str(f.get("callsign") or "").strip().upper()
            return cs if cs and cs != "UNKNOWN" else ""

        def _merge_category(new_list, old_list, max_stale_s=120):
            by_icao = {}
            new_callsigns = {cs for f in new_list if (cs := _norm_cs(f))}
            for f in old_list:
                # Never carry stale estimated placeholders through real merge;
                # estimates are freshly projected below only when real radar drops off.
                if f.get("estimated"):
                    continue
                # Drop stale records whose callsign already transitioned to a different
                # ID (e.g. ADS-B 6-char hex <-> FAA SWIM synthetic flightRef ID).
                old_cs = _norm_cs(f)
                if old_cs and old_cs in new_callsigns:
                    continue
                icao = f.get("icao24", "")
                if icao:
                    f.setdefault("_seen_at", _now)
                    if (_now - f.get("_seen_at", _now)) < max_stale_s:
                        by_icao[icao] = f
            for f in new_list:
                icao = f.get("icao24", "")
                if icao:
                    f["_seen_at"] = _now
                    by_icao[icao] = f
                else:
                    continue
            return list(by_icao.values())

        with _data_lock:
            merged_commercial = _merge_category(
                commercial, latest_data.get("commercial_flights", [])
            )
            merged_private_jets = _merge_category(
                private_jets, latest_data.get("private_jets", [])
            )
            merged_private_ga = _merge_category(
                private_ga, latest_data.get("private_flights", [])
            )
            existing_tracked_real_list = [
                t for t in latest_data.get("tracked_flights", []) if not t.get("estimated")
            ]

        all_live_real = (
            merged_commercial
            + merged_private_jets
            + merged_private_ga
            + tracked
            + existing_tracked_real_list
        )
        live_real_hexes = {
            str(f.get("icao24") or "").strip().lower() for f in all_live_real if f.get("icao24")
        }
        live_real_callsigns = {cs for f in all_live_real if (cs := _norm_cs(f))}
        oceanic_estimates = _synthesize_oceanic_estimates(
            live_real_hexes, _now, live_real_callsigns=live_real_callsigns
        )
        est_comm = oceanic_estimates["commercial_flights"]
        est_jets = oceanic_estimates["private_jets"]
        if est_comm or est_jets:
            logger.info(
                f"Oceanic great-circle continuity: +{len(est_comm)} commercial, "
                f"+{len(est_jets)} private jets (estimated)"
            )

        with _data_lock:
            latest_data["commercial_flights"] = merged_commercial + est_comm
            latest_data["private_jets"] = merged_private_jets + est_jets
            latest_data["private_flights"] = merged_private_ga

    _mark_fresh("commercial_flights", "private_jets", "private_flights")

    with _data_lock:
        if flights:
            latest_data["flights"] = flights

    # Merge tracked civilian flights with tracked military flights
    # Stale tracked flights (not seen in any ADS-B source for >5 min) are dropped.
    _TRACKED_STALE_S = 300  # 5 minutes
    _merge_ts = time.time()

    with _data_lock:
        existing_tracked = copy.deepcopy(latest_data.get("tracked_flights", []))

    fresh_tracked_map = {}
    for t in tracked:
        icao = t.get("icao24", "").upper()
        if icao:
            t["_seen_at"] = _merge_ts
            fresh_tracked_map[icao] = t

    fresh_tracked_callsigns = {
        str(t.get("callsign") or "").strip().upper()
        for t in fresh_tracked_map.values()
        if str(t.get("callsign") or "").strip().upper() not in ("", "UNKNOWN")
    }
    merged_tracked = []
    seen_icaos = set()
    stale_dropped = 0
    for old_t in existing_tracked:
        if old_t.get("estimated"):
            continue
        icao = old_t.get("icao24", "").upper()
        if icao in fresh_tracked_map:
            fresh = fresh_tracked_map[icao]
            for key in ("alert_category", "alert_operator", "alert_special", "alert_flag"):
                if key in old_t and key not in fresh:
                    fresh[key] = old_t[key]
            merged_tracked.append(fresh)
            seen_icaos.add(icao)
        else:
            old_cs = str(old_t.get("callsign") or "").strip().upper()
            if old_cs and old_cs in fresh_tracked_callsigns:
                stale_dropped += 1
                continue
            # Keep stale entry only if it was seen recently
            age = _merge_ts - old_t.get("_seen_at", 0)
            if age < _TRACKED_STALE_S:
                merged_tracked.append(old_t)
                seen_icaos.add(icao)
            else:
                stale_dropped += 1

    for icao, t in fresh_tracked_map.items():
        if icao not in seen_icaos:
            merged_tracked.append(t)

    # Append estimated oceanic tracked flights only for aircraft not currently live in real telemetry
    tracked_live_lower = {str(t.get("icao24") or "").strip().lower() for t in merged_tracked if t.get("icao24")}
    tracked_live_cs = {
        str(t.get("callsign") or "").strip().upper()
        for t in merged_tracked
        if str(t.get("callsign") or "").strip().upper() not in ("", "UNKNOWN")
    }
    est_tracked = _synthesize_oceanic_estimates(
        tracked_live_lower, _merge_ts, live_real_callsigns=tracked_live_cs
    ).get("tracked_flights", [])
    if est_tracked:
        merged_tracked.extend(est_tracked)

    with _data_lock:
        latest_data["tracked_flights"] = merged_tracked
    logger.info(
        f"Tracked flights: {len(merged_tracked)} total ({len(fresh_tracked_map)} fresh from civilian, {stale_dropped} stale dropped)"
    )

    # --- Trail Accumulation ---
    _TRAIL_INTERVAL_S = 60  # selected trails need enough resolution to show where unknown-route traffic came from

    def _accumulate_trail(f, now_ts, attach_known_route_trail=False):
        hex_id = f.get("icao24", "").lower()
        if not hex_id:
            return 0, None

        def _known_route_name(value):
            normalized = str(value or "").strip().upper()
            return bool(normalized and normalized != "UNKNOWN")

        has_known_route = bool(
            (f.get("origin_loc") and f.get("dest_loc"))
            or (_known_route_name(f.get("origin_name")) and _known_route_name(f.get("dest_name")))
        )
        lat, lng, alt = f.get("lat"), f.get("lng"), f.get("alt", 0)
        if lat is None or lng is None:
            f["trail"] = [] if has_known_route and not attach_known_route_trail else flight_trails.get(hex_id, {}).get("points", [])
            return 0, hex_id
        point = [round(lat, 5), round(lng, 5), round(alt, 1), round(now_ts)]
        if hex_id not in flight_trails:
            flight_trails[hex_id] = {"points": [], "last_seen": now_ts}
        trail_data = flight_trails[hex_id]
        # Only append a new point if enough time has passed since the last one
        last_point_ts = trail_data["points"][-1][3] if trail_data["points"] else 0
        if now_ts - last_point_ts < _TRAIL_INTERVAL_S:
            trail_data["last_seen"] = now_ts
        elif (
            trail_data["points"]
            and trail_data["points"][-1][0] == point[0]
            and trail_data["points"][-1][1] == point[1]
        ):
            trail_data["last_seen"] = now_ts
        else:
            trail_data["points"].append(point)
            trail_data["last_seen"] = now_ts
        if len(trail_data["points"]) > 200:
            trail_data["points"] = trail_data["points"][-200:]
        # Keep known-route flights visually clean in the main payload; selected
        # detail panels can still fetch this server-side trail to compute
        # observed fuel/CO2 burn.
        f["trail"] = [] if has_known_route and not attach_known_route_trail else trail_data["points"]
        return 1, hex_id

    now_ts = datetime.utcnow().timestamp()
    with _data_lock:
        commercial_snapshot = copy.deepcopy(latest_data.get("commercial_flights", []))
        private_jets_snapshot = copy.deepcopy(latest_data.get("private_jets", []))
        private_ga_snapshot = copy.deepcopy(latest_data.get("private_flights", []))
        military_snapshot = copy.deepcopy(latest_data.get("military_flights", []))
        tracked_snapshot = copy.deepcopy(latest_data.get("tracked_flights", []))
        raw_flights_snapshot = list(latest_data.get("flights", []))

    # Accumulate trails for every aircraft so selected details can estimate
    # observed fuel/CO2 burn. Known-route flights keep an empty payload trail so
    # the route line, not historical breadcrumbs, remains the visible map path.
    route_check_lists = [commercial_snapshot, private_jets_snapshot, private_ga_snapshot]
    always_trail_lists = [tracked_snapshot, military_snapshot]
    seen_hexes = set()
    trail_count = 0
    with _trails_lock:
        for flist in route_check_lists:
            for f in flist:
                count, hex_id = _accumulate_trail(f, now_ts, attach_known_route_trail=False)
                trail_count += count
                if hex_id:
                    seen_hexes.add(hex_id)

        for flist in always_trail_lists:
            for f in flist:
                count, hex_id = _accumulate_trail(f, now_ts, attach_known_route_trail=False)
                trail_count += count
                if hex_id:
                    seen_hexes.add(hex_id)

        tracked_hexes = {t.get("icao24", "").lower() for t in tracked_snapshot}
        private_hexes = {t.get("icao24", "").lower() for t in private_jets_snapshot}
        priority_hexes = tracked_hexes | private_hexes
        stale_keys = []
        for k, v in flight_trails.items():
            cutoff = now_ts - 14400 if k in priority_hexes else now_ts - 300
            if v["last_seen"] < cutoff:
                stale_keys.append(k)
        for k in stale_keys:
            del flight_trails[k]

        if _MAX_TRACKED_TRAILS is not None and len(flight_trails) > _MAX_TRACKED_TRAILS:
            sorted_keys = sorted(flight_trails.keys(), key=lambda k: flight_trails[k]["last_seen"])
            evict_count = len(flight_trails) - _MAX_TRACKED_TRAILS
            for k in sorted_keys[:evict_count]:
                del flight_trails[k]

    logger.info(
        f"Trail accumulation: {trail_count} active trails, {len(stale_keys)} pruned, {len(flight_trails)} total"
    )

    with _data_lock:
        latest_data["commercial_flights"] = commercial_snapshot
        latest_data["private_jets"] = private_jets_snapshot
        latest_data["private_flights"] = private_ga_snapshot
        latest_data["tracked_flights"] = tracked_snapshot
        latest_data["military_flights"] = military_snapshot

    # The trail-annotated snapshot above is the final authoritative write of
    # the cycle — stamp here so layer_versions/delta-ring see the finished
    # payload, not the pre-trail merge from earlier in the pipeline.
    _mark_fresh("tracked_flights")

    # --- GPS Jamming Detection ---
    try:
        jamming_zones = detect_gps_jamming_zones(raw_flights_snapshot)
        with _data_lock:
            latest_data["gps_jamming"] = jamming_zones
        if jamming_zones:
            logger.info(f"GPS Jamming: {len(jamming_zones)} interference zones detected")
    except (ValueError, TypeError, KeyError, ZeroDivisionError) as e:
        logger.error(f"GPS Jamming detection error: {e}")
        with _data_lock:
            latest_data["gps_jamming"] = []

    # --- Holding Pattern Detection ---
    try:
        holding_count = 0
        all_flight_lists = [
            commercial,
            private_jets,
            private_ga,
            tracked_snapshot,
            military_snapshot,
        ]
        with _trails_lock:
            trails_snapshot = {k: v.get("points", [])[:] for k, v in flight_trails.items()}
        for flist in all_flight_lists:
            for f in flist:
                hex_id = f.get("icao24", "").lower()
                trail = trails_snapshot.get(hex_id, [])
                if len(trail) < 6:
                    f["holding"] = False
                    continue
                pts = trail[-8:]
                total_turn = 0.0
                prev_bearing = 0.0
                for i in range(1, len(pts)):
                    lat1, lng1 = math.radians(pts[i - 1][0]), math.radians(pts[i - 1][1])
                    lat2, lng2 = math.radians(pts[i][0]), math.radians(pts[i][1])
                    dlng = lng2 - lng1
                    x = math.sin(dlng) * math.cos(lat2)
                    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(
                        lat2
                    ) * math.cos(dlng)
                    bearing = math.degrees(math.atan2(x, y)) % 360
                    if i > 1:
                        delta = abs(bearing - prev_bearing)
                        if delta > 180:
                            delta = 360 - delta
                        total_turn += delta
                    prev_bearing = bearing
                f["holding"] = total_turn > 300
                if f["holding"]:
                    holding_count += 1
        if holding_count:
            logger.info(f"Holding patterns: {holding_count} aircraft circling")
    except (ValueError, TypeError, KeyError, ZeroDivisionError) as e:
        logger.error(f"Holding pattern detection error: {e}")

    with _data_lock:
        latest_data["last_updated"] = datetime.utcnow().isoformat()


def _fetch_adsb_lol_regions():
    """Fetch all adsb.lol regions in parallel (~3-5s). Returns raw aircraft list.

    Honors HTTP 429 Retry-After and radius-cap rejections via a shared cooldown
    so we never hammer adsb.lol into an IP ban.
    """
    _ensure_persisted_keys_loaded()
    if is_adsb_lol_backed_off():
        return []

    regions = [
        {"lat": 39.8, "lon": -98.5, "dist": 2000},
        {"lat": 50.0, "lon": 15.0, "dist": 2000},
        {"lat": 35.0, "lon": 105.0, "dist": 2000},
        {"lat": -25.0, "lon": 133.0, "dist": 2000},
        {"lat": 0.0, "lon": 20.0, "dist": 2500},
        {"lat": -15.0, "lon": -60.0, "dist": 2000},
    ]
    api_key = os.environ.get("ADSB_LOL_API_KEY", "").strip()
    headers = {"X-API-Key": api_key} if api_key else None

    def _fetch_region(r):
        if is_adsb_lol_backed_off():
            return []
        url = f"https://api.adsb.lol/v2/lat/{r['lat']}/lon/{r['lon']}/dist/{r['dist']}"
        try:
            res = fetch_with_curl(url, timeout=10, headers=headers) if headers else fetch_with_curl(url, timeout=10)
            if res.status_code == 200:
                data = res.json()
                aircraft = data.get("ac", [])
                # Stamp the source at the fetch site so attribution survives
                # the OpenSky/supplemental dedupe-by-hex merge downstream.
                # Previously adsb.lol records carried no marker while OpenSky
                # records got ``is_opensky: True`` — which made flight tooltips
                # look like everything came from OpenSky.
                for a in aircraft:
                    a["source"] = "adsb.lol"
                return aircraft
            if res.status_code == 429:
                delay = max(_parse_retry_after(getattr(res, "headers", None), 600.0), 600.0)
                record_adsb_lol_backoff(delay)
                logger.warning(
                    f"adsb.lol rate-limited (HTTP 429); backing off {int(delay)}s"
                )
            elif res.status_code == 400 and "radius" in str(getattr(res, "text", "") or "").lower():
                record_adsb_lol_backoff(1800.0)
                logger.warning(
                    "adsb.lol rejected regional query radius (HTTP 400); pausing regional "
                    "polls for 30 min and relying on OpenSky + adsb.fi + ADS-C"
                )
        except (
            requests.RequestException,
            ConnectionError,
            TimeoutError,
            ValueError,
            KeyError,
            json.JSONDecodeError,
            OSError,
        ) as e:
            logger.warning(f"Region fetch failed for lat={r['lat']}: {e}")
        return []

    all_flights = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = pool.map(_fetch_region, regions)
    for region_flights in results:
        all_flights.extend(region_flights)
    return all_flights


def _enrich_with_opensky_and_supplemental(adsb_flights):
    """Slow enrichment: merge OpenSky gap-fill + supplemental sources, then re-publish.

    Runs in a background thread so the initial adsb.lol data is already visible.
    """
    try:
        seen_hex = set()
        for f in adsb_flights:
            h = f.get("hex")
            if h:
                seen_hex.add(h.lower().strip())

        all_flights = list(adsb_flights)  # copy to avoid mutating the original

        # OpenSky Regional Fallback
        now = time.time()
        global last_opensky_fetch, cached_opensky_flights

        with _opensky_cache_lock:
            _need_opensky = now - last_opensky_fetch > 300
            if not _need_opensky:
                opensky_snapshot = list(cached_opensky_flights)

        if _need_opensky:
            token = opensky_client.get_token()
            if token:
                # One global /states/all query = 4 credits flat per OpenSky
                # docs (https://openskynetwork.github.io/opensky-api/rest.html).
                # At the current 5-minute cadence that's 4 × 288 = 1152
                # credits/day, ~29% of the 4000-credit standard daily quota,
                # and returns every aircraft worldwide in a single call.
                # The previous 3-regional-bbox approach cost 12 credits/cycle
                # AND missed North America, Europe, and Oceania entirely.
                new_opensky_flights = []
                try:
                    os_url = "https://opensky-network.org/api/states/all"
                    headers = {"Authorization": f"Bearer {token}"}
                    os_res = requests.get(os_url, headers=headers, timeout=30)

                    if os_res.status_code == 200:
                        os_data = os_res.json()
                        states = os_data.get("states") or []
                        remaining = os_res.headers.get("X-Rate-Limit-Remaining", "?")
                        logger.info(
                            f"OpenSky: fetched {len(states)} global states "
                            f"(credits remaining: {remaining})"
                        )
                        for s in states:
                            if s[5] is None or s[6] is None:
                                continue
                            new_opensky_flights.append(
                                {
                                    "hex": s[0],
                                    "flight": s[1].strip() if s[1] else "UNKNOWN",
                                    "r": s[2],
                                    "lon": s[5],
                                    "lat": s[6],
                                    "alt_baro": (s[7] * 3.28084) if s[7] else 0,
                                    "track": s[10] or 0,
                                    "gs": (s[9] * 1.94384) if s[9] else 0,
                                    "t": "Unknown",
                                    "is_opensky": True,
                                    "source": "OpenSky",
                                    # When the position was taken (time_position, else
                                    # last_contact): states are cached for minutes, so
                                    # clients dead-reckon from this, not from when they
                                    # received it.
                                    "pos_ts": s[3] or s[4],
                                }
                            )
                    elif os_res.status_code == 429:
                        retry_after = os_res.headers.get("X-Rate-Limit-Retry-After-Seconds", "?")
                        logger.warning(
                            f"OpenSky daily quota exhausted (4000 credits). "
                            f"Retry after {retry_after}s. Serving stale data until reset."
                        )
                    else:
                        logger.warning(
                            f"OpenSky /states/all failed: HTTP {os_res.status_code}"
                        )
                except (
                    requests.RequestException,
                    ConnectionError,
                    TimeoutError,
                    ValueError,
                    KeyError,
                    json.JSONDecodeError,
                    OSError,
                ) as ex:
                    logger.error(f"OpenSky global fetch error: {ex}")

                with _opensky_cache_lock:
                    if new_opensky_flights:
                        cached_opensky_flights = new_opensky_flights
                    last_opensky_fetch = now
                opensky_snapshot = new_opensky_flights or list(cached_opensky_flights)
            else:
                # Token refresh failed — fall back to existing cached data
                with _opensky_cache_lock:
                    opensky_snapshot = list(cached_opensky_flights)

        # Merge OpenSky (dedup by hex)
        for osf in opensky_snapshot:
            h = osf.get("hex")
            if h and h.lower().strip() not in seen_hex:
                all_flights.append(osf)
                seen_hex.add(h.lower().strip())

        # Publish OpenSky-merged data immediately so users see flights even if
        # supplemental gap-fill is slow or rate-limited (airplanes.live can take
        # 100+ seconds when its regional endpoints are throttled).
        if len(all_flights) > len(adsb_flights):
            logger.info(
                f"OpenSky merge: {len(all_flights) - len(adsb_flights)} additional aircraft, "
                "publishing before supplemental gap-fill"
            )
            _classify_and_publish(all_flights)

        # Supplemental gap-fill (adsb.fi remote/oceanic islands + keyed airplanes.live)
        try:
            gap_fill = _fetch_supplemental_sources(seen_hex)
            for f in gap_fill:
                h = f.get("hex", "").lower().strip()
                if h and h not in seen_hex:
                    all_flights.append(f)
                    seen_hex.add(h)
            if gap_fill:
                logger.info(f"Gap-fill: added {len(gap_fill)} aircraft to pipeline")
        except (
            requests.RequestException,
            ConnectionError,
            TimeoutError,
            ValueError,
            KeyError,
            OSError,
        ) as e:
            logger.warning(f"Supplemental source fetch failed (non-fatal): {e}")

        # Oceanic & remote ADS-C gap-fill (AvioADSB, strictly rate-limited)
        try:
            adsc_flights = _fetch_avioadsb_adsc(seen_hex)
            adsc_added = 0
            for f in adsc_flights:
                h = f.get("hex", "").lower().strip()
                if h and h not in seen_hex:
                    all_flights.append(f)
                    seen_hex.add(h)
                    adsc_added += 1
            if adsc_added:
                logger.info(f"Oceanic ADS-C (AvioADSB): added {adsc_added} aircraft to pipeline")
        except (
            requests.RequestException,
            ConnectionError,
            TimeoutError,
            ValueError,
            KeyError,
            OSError,
        ) as e:
            logger.warning(f"AvioADSB ADS-C enrichment failed (non-fatal): {e}")

        # Oceanic & remote SATCOM/HFDL positions from cached Airframes.io messages (0 extra API calls)
        try:
            af_positions = get_recent_datalink_positions()
            af_added = 0
            for f in af_positions:
                h = f.get("hex", "").lower().strip()
                if h and h not in seen_hex:
                    all_flights.append(f)
                    seen_hex.add(h)
                    af_added += 1
            if af_added:
                logger.info(f"Airframes.io datalink: added {af_added} oceanic/remote aircraft")
        except (ValueError, KeyError, OSError, TypeError) as e:
            logger.debug(f"Airframes position merge failed (non-fatal): {e}")

        # FAA SWIM SCDS (TFMS) oceanic & en-route track gap-fill (dedup by hex AND callsign)
        try:
            swim_tracks = get_recent_swim_tracks()
            if swim_tracks:
                seen_callsigns = {
                    str(f.get("flight") or "").strip().upper()
                    for f in all_flights
                    if f.get("flight")
                }
                swim_added = 0
                for f in swim_tracks:
                    h = str(f.get("hex") or "").lower().strip()
                    cs = str(f.get("flight") or "").strip().upper()
                    if not h or h in seen_hex or (cs and cs in seen_callsigns):
                        continue
                    all_flights.append(f)
                    seen_hex.add(h)
                    if cs:
                        seen_callsigns.add(cs)
                    swim_added += 1
                if swim_added:
                    logger.info(f"FAA SWIM (TFMS): added {swim_added} oceanic/remote aircraft")
        except (ValueError, KeyError, OSError, TypeError) as e:
            logger.debug(f"FAA SWIM TFMS merge failed (non-fatal): {e}")

        # Re-publish with enriched data
        if len(all_flights) > len(adsb_flights):
            logger.info(
                f"Enrichment: {len(all_flights) - len(adsb_flights)} additional aircraft from OpenSky + remote/oceanic sources"
            )
            _classify_and_publish(all_flights)
    except Exception as e:
        logger.error(f"OpenSky/supplemental enrichment error: {e}")


@with_retry(max_retries=1, base_delay=1)
def fetch_flights():
    """Two-phase flight fetching:
    Phase 1 (fast): Fetch adsb.lol → classify → publish immediately (~3-5s)
    Phase 2 (background): Merge OpenSky + supplemental → re-publish (~15-30s)
    """
    from services.fetchers._store import is_any_active

    if not is_any_active("flights", "private", "jets", "tracked", "gps_jamming"):
        return
    try:
        # Phase 1: adsb.lol — fast, parallel, publish immediately
        adsb_flights = _fetch_adsb_lol_regions()
        if adsb_flights:
            logger.info(f"adsb.lol: {len(adsb_flights)} aircraft — publishing immediately")
            _classify_and_publish(adsb_flights)
        else:
            logger.warning(
                "adsb.lol returned 0 aircraft — relying on OpenSky/supplemental sources"
            )

        # Phase 2: always run — OpenSky is the fallback when adsb.lol blocks us
        # (it has been known to 451 the bulk regional endpoint), and supplemental
        # gap-fill should always run regardless of Phase 1 success.
        threading.Thread(
            target=_enrich_with_opensky_and_supplemental,
            args=(adsb_flights,),
            daemon=True,
        ).start()
    except Exception as e:
        logger.error(f"Error fetching flights: {e}")

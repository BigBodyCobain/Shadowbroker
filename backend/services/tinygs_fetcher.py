"""
Amateur / LoRa satellite tracker (the TinyGS layer) — orbits from the
ShadowBroker public data site, positions by SGP4.

Installs no longer ask CelesTrak or TinyGS for this layer. Early versions
polled both far too often, and many installs' addresses ended up blocked. The
public collector now fetches the amateur and cubesat orbits from CelesTrak once
per run and publishes them as one small file; each install reads that file at
most twice a day (kept on disk in between) and computes positions itself.

Every satellite carries its two-line orbit (``tle1``/``tle2``), so the map
recomputes the position at each frame instead of moving a stale snapshot.

Set ``SB_ORBITS_URL`` to read the orbit file from somewhere else.
"""

import json
import logging
import math
import os
import time
from datetime import datetime, timezone
from pathlib import Path

import requests
from sgp4.api import Satrec, jday

logger = logging.getLogger(__name__)

ORBITS_URL_DEFAULT = "https://bigbodycobain.github.io/shadowbroker-live-data/orbits/amateur.json"
_FETCH_INTERVAL_S = 12 * 3600  # the collector refreshes the file every few hours
_RETRY_AFTER_FAIL_S = 3600
_MAX_ORBIT_AGE_S = 14 * 86400  # older orbits drift too far to be worth drawing
_CACHE_PATH = Path(__file__).parent.parent / "data" / "amateur_orbits.json"
_MAX_BYTES = 5 * 1024 * 1024

_orbits: dict = {"sats": None, "generated_at": "", "next_fetch": 0.0}
_satrecs: dict[str, Satrec] = {}  # tle1 -> parsed orbit
_last_result: list[dict] = []


def _orbits_url() -> str:
    return (os.environ.get("SB_ORBITS_URL") or ORBITS_URL_DEFAULT).strip()


def _user_agent() -> str:
    from services.network_utils import outbound_user_agent

    return outbound_user_agent("orbits")


def _valid(doc) -> list[dict] | None:
    """The satellites of an orbit file, or None if it is not one."""
    if not isinstance(doc, dict) or doc.get("schema") != 1:
        return None
    sats = doc.get("sats")
    if not isinstance(sats, list):
        return None
    out = []
    for s in sats:
        if not isinstance(s, dict):
            continue
        name, l1, l2 = s.get("name"), s.get("tle1"), s.get("tle2")
        if isinstance(name, str) and isinstance(l1, str) and isinstance(l2, str) and len(l1) == 69 and len(l2) == 69:
            out.append({"norad": str(s.get("norad") or l1[2:7]).strip(), "name": name[:80], "tle1": l1, "tle2": l2})
    return out or None


def _load_cache() -> None:
    try:
        if _CACHE_PATH.exists():
            doc = json.loads(_CACHE_PATH.read_text(encoding="utf-8"))
            sats = _valid(doc)
            if sats:
                _orbits["sats"] = sats
                _orbits["generated_at"] = str(doc.get("generated_at") or "")
                logger.info("Orbits: %d amateur satellites from the saved copy", len(sats))
    except (OSError, ValueError) as e:
        logger.warning("Orbits: saved copy unreadable: %s", e)


def _refresh_orbits() -> list[dict]:
    """The current orbit list, fetching the published file when it is due."""
    now = time.time()
    if _orbits["sats"] is None:
        _load_cache()
    if now < _orbits["next_fetch"]:
        return _orbits["sats"] or []
    try:
        resp = requests.get(
            _orbits_url(),
            timeout=20,
            headers={"User-Agent": _user_agent(), "Accept": "application/json"},
        )
        resp.raise_for_status()
        if len(resp.content) > _MAX_BYTES:
            raise ValueError("orbit file too large")
        doc = resp.json()
        sats = _valid(doc)
        if not sats:
            raise ValueError("not an orbit file")
        _orbits["sats"] = sats
        _orbits["generated_at"] = str(doc.get("generated_at") or "")
        _orbits["next_fetch"] = now + _FETCH_INTERVAL_S
        try:
            _CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
            _CACHE_PATH.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
        except OSError as e:
            logger.warning("Orbits: could not save a copy: %s", e)
        logger.info("Orbits: %d amateur satellites (published %s)", len(sats), _orbits["generated_at"])
    except (requests.RequestException, ValueError) as e:
        _orbits["next_fetch"] = now + _RETRY_AFTER_FAIL_S
        logger.warning("Orbits: published file unavailable (%s); using the saved copy", e)
    return _orbits["sats"] or []


def _gmst(jd_ut1: float) -> float:
    """Greenwich Mean Sidereal Time in radians from Julian Date."""
    t = (jd_ut1 - 2451545.0) / 36525.0
    gmst_sec = (
        67310.54841
        + (876600.0 * 3600 + 8640184.812866) * t
        + 0.093104 * t * t
        - 6.2e-6 * t * t * t
    )
    return (gmst_sec % 86400) / 86400.0 * 2 * math.pi


def _satrec(l1: str, l2: str) -> Satrec | None:
    rec = _satrecs.get(l1)
    if rec is None:
        try:
            rec = Satrec.twoline2rv(l1, l2)
        except (ValueError, IndexError):
            return None
        if len(_satrecs) > 5000:
            _satrecs.clear()
        _satrecs[l1] = rec
    return rec


def _position(rec: Satrec, jd: float, fr: float) -> dict | None:
    """Sub-satellite point, altitude and ground track at one moment."""
    e, r, v = rec.sgp4(jd, fr)
    if e != 0:
        return None
    x, y, z = r
    gmst = _gmst(jd + fr)
    lng_rad = math.atan2(y, x) - gmst
    lat_rad = math.atan2(z, math.sqrt(x * x + y * y))
    alt_km = math.sqrt(x * x + y * y + z * z) - 6371.0
    lng = (math.degrees(lng_rad) + 180.0) % 360.0 - 180.0

    vx, vy, vz = v
    omega_e = 7.2921159e-5
    vx_g = vx + omega_e * y
    vy_g = vy - omega_e * x
    cos_lat, sin_lat = math.cos(lat_rad), math.sin(lat_rad)
    cos_lng, sin_lng = math.cos(lng_rad + gmst), math.sin(lng_rad + gmst)
    v_east = -sin_lng * vx_g + cos_lng * vy_g
    v_north = -sin_lat * cos_lng * vx_g - sin_lat * sin_lng * vy_g + cos_lat * vz
    return {
        "lat": round(math.degrees(lat_rad), 4),
        "lng": round(lng, 4),
        "alt_km": round(alt_km, 1),
        "heading": round(math.degrees(math.atan2(v_east, v_north)) % 360, 1),
        "speed_knots": round(math.sqrt(v_east**2 + v_north**2) * 1943.84, 0),
    }


def fetch_tinygs_satellites() -> list[dict]:
    """Positions of the published amateur satellites right now, with their orbits."""
    global _last_result

    orbits = _refresh_orbits()
    if not orbits:
        logger.warning("Orbits: none available yet")
        return _last_result or []

    now = datetime.now(timezone.utc)
    jd, fr = jday(now.year, now.month, now.day, now.hour, now.minute, now.second + now.microsecond / 1e6)
    pos_ts = round(now.timestamp(), 3)
    epoch_floor = jd + fr - _MAX_ORBIT_AGE_S / 86400.0

    sats: list[dict] = []
    for o in orbits:
        rec = _satrec(o["tle1"], o["tle2"])
        if rec is None or rec.jdsatepoch + rec.jdsatepochF < epoch_floor:
            continue
        pos = _position(rec, jd, fr)
        if pos is None or not (100.0 < pos["alt_km"] < 50000.0):
            continue
        sats.append({
            "name": o["name"],
            "norad_id": o["norad"],
            **pos,
            "pos_ts": pos_ts,
            "tle1": o["tle1"],
            "tle2": o["tle2"],
            "status": "",
            "modulation": "",
            "frequency": "",
            "sgp4_propagated": True,
            "tinygs_confirmed": False,
        })

    if sats:
        _last_result = sats
    logger.info("Orbits: %d amateur satellites placed", len(sats))
    return sats or _last_result or []

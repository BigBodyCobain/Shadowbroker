"""Static route + airport database loaded from vrs-standing-data.adsb.lol.

Replaces the per-batch /api/0/routeset POST with a single daily bulk download.
Routes change ~weekly when airlines update schedules, so a 24h refresh cadence
is far more than sufficient and removes ~all live-API pressure on adsb.lol.
"""

from __future__ import annotations

import csv
import gzip
import io
import logging
import threading
import time
from collections.abc import Iterable, Iterator
from typing import Any

import requests

from services.periodic_trim import release_free_memory


def _route_db_user_agent() -> str:
    from services.network_utils import outbound_user_agent
    return outbound_user_agent("route-database")

logger = logging.getLogger(__name__)

_ROUTES_URL = "https://vrs-standing-data.adsb.lol/routes.csv.gz"
_AIRPORTS_URL = "https://vrs-standing-data.adsb.lol/airports.csv.gz"
_AIRLINES_URL = "https://raw.githubusercontent.com/vradarserver/standing-data/main/airlines/schema-01/airlines.csv"
_REFRESH_INTERVAL_S = 5 * 24 * 3600
_HTTP_TIMEOUT_S = 60

_lock = threading.RLock()
_routes_by_callsign: dict[str, tuple[str, ...]] = {}
_airports_by_icao: dict[str, dict[str, Any]] = {}
_airline_names: dict[str, str] = {}
_last_refresh = 0.0
_refresh_in_progress = False


def _fetch_csv_gz(url: str) -> list[dict[str, str]]:
    response = requests.get(
        url,
        timeout=_HTTP_TIMEOUT_S,
        headers={"User-Agent": _route_db_user_agent(), "Accept-Encoding": "gzip"},
    )
    response.raise_for_status()
    text = gzip.decompress(response.content).decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(text)))


def _fetch_csv(url: str) -> list[dict[str, str]]:
    response = requests.get(
        url,
        timeout=_HTTP_TIMEOUT_S,
        headers={"User-Agent": _route_db_user_agent()},
    )
    response.raise_for_status()
    return list(csv.DictReader(io.StringIO(response.content.decode("utf-8-sig"))))


def _stream_csv_gz(url: str) -> Iterator[dict[str, str]]:
    response = requests.get(
        url,
        timeout=_HTTP_TIMEOUT_S,
        headers={"User-Agent": _route_db_user_agent(), "Accept-Encoding": "gzip"},
        stream=True,
    )
    with response:
        response.raise_for_status()
        response.raw.decode_content = True
        with gzip.GzipFile(fileobj=response.raw) as compressed:
            text = io.TextIOWrapper(compressed, encoding="utf-8-sig", newline="")
            yield from csv.DictReader(text)


def _build_route_index(rows: Iterable[dict[str, str]]) -> dict[str, tuple[str, ...]]:
    index: dict[str, tuple[str, ...]] = {}
    pool: dict[str, str] = {}
    for row in rows:
        callsign = (row.get("Callsign") or "").strip().upper()
        airport_codes = (row.get("AirportCodes") or "").strip()
        if not callsign or not airport_codes:
            continue
        icaos = [c.strip() for c in airport_codes.split("-") if c.strip()]
        if len(icaos) < 2:
            continue
        index[callsign] = tuple(pool.setdefault(code, code) for code in icaos)
    return index


def _build_airport_index(rows: list[dict[str, str]]) -> dict[str, dict[str, Any]]:
    index: dict[str, dict[str, Any]] = {}
    for row in rows:
        icao = (row.get("ICAO") or "").strip().upper()
        if not icao:
            continue
        try:
            lat = float(row.get("Latitude") or 0)
            lon = float(row.get("Longitude") or 0)
        except (TypeError, ValueError):
            continue
        index[icao] = {
            "name": (row.get("Name") or "").strip(),
            "iata": (row.get("IATA") or "").strip(),
            "country": (row.get("CountryISO2") or "").strip(),
            "lat": lat,
            "lon": lon,
        }
    return index


def _build_airline_index(rows: list[dict[str, str]]) -> dict[str, str]:
    index: dict[str, str] = {}
    for row in rows:
        name = (row.get("Name") or "").strip()
        if not name:
            continue
        for column in ("Code", "ICAO"):
            code = (row.get(column) or "").strip().upper()
            if code:
                index.setdefault(code, name)
    return index


def refresh_route_database(force: bool = False) -> bool:
    """Pull routes.csv.gz + airports.csv.gz and rebuild the in-memory indexes.

    Returns True if a refresh was performed (success or attempted), False if
    skipped because the cache is still fresh or another refresh is in flight.
    """
    global _routes_by_callsign, _last_refresh, _refresh_in_progress

    now = time.time()
    with _lock:
        if _refresh_in_progress:
            return False
        if not force and (now - _last_refresh) < _REFRESH_INTERVAL_S and _routes_by_callsign:
            return False
        _refresh_in_progress = True

    try:
        started = time.time()
        airport_rows = _fetch_csv_gz(_AIRPORTS_URL)
        airports = _build_airport_index(airport_rows)
        routes = _build_route_index(_stream_csv_gz(_ROUTES_URL))
        try:
            airline_names = _build_airline_index(_fetch_csv(_AIRLINES_URL))
        except (requests.RequestException, OSError, ValueError) as exc:
            logger.warning("airline names refresh failed: %s", exc)
            airline_names = None
        with _lock:
            if airline_names is not None:
                _airline_names.clear()
                _airline_names.update(airline_names)
            _airports_by_icao.clear()
            _airports_by_icao.update(airports)
            _routes_by_callsign = routes
            _last_refresh = time.time()
        del airport_rows, airports, routes
        release_free_memory()
        logger.info(
            "route database refreshed in %.1fs: %d routes, %d airports",
            time.time() - started,
            len(_routes_by_callsign),
            len(_airports_by_icao),
        )
        return True
    except (requests.RequestException, OSError, ValueError, EOFError) as exc:
        logger.warning("route database refresh failed: %s", exc)
        return True
    finally:
        with _lock:
            _refresh_in_progress = False


def lookup_route(callsign: str) -> dict[str, Any] | None:
    """Resolve a callsign to {orig_name, dest_name, orig_loc, dest_loc} or None.

    Matches the shape produced by the legacy fetch_routes_background cache so
    the caller in flights.py can be a drop-in replacement.
    """
    key = (callsign or "").strip().upper()
    if not key:
        return None
    with _lock:
        route = _routes_by_callsign.get(key)
        if not route:
            return None
        orig = _airports_by_icao.get(route[0].upper())
        dest = _airports_by_icao.get(route[-1].upper())
    if not orig or not dest:
        return None
    return {
        "orig_name": f"{orig['iata']}: {orig['name']}" if orig["iata"] else orig["name"],
        "dest_name": f"{dest['iata']}: {dest['name']}" if dest["iata"] else dest["name"],
        "orig_loc": [orig["lon"], orig["lat"]],
        "dest_loc": [dest["lon"], dest["lat"]],
    }


def lookup_airline_name(code: str) -> str:
    """Resolve an airline code to its name from the standing data, else the code itself."""
    key = (code or "").strip().upper()
    if not key:
        return ""
    with _lock:
        return _airline_names.get(key, key)


def lookup_airport(icao: str) -> dict[str, Any] | None:
    """Resolve an airport ICAO code (e.g. 'KLAX', 'RJTT') to {name, iata, country, lat, lon}."""
    code = (icao or "").strip().upper()
    if not code:
        return None
    with _lock:
        ap = _airports_by_icao.get(code)
        return dict(ap) if ap else None


def route_database_status() -> dict[str, Any]:
    with _lock:
        return {
            "last_refresh": _last_refresh,
            "routes": len(_routes_by_callsign),
            "airports": len(_airports_by_icao),
            "airlines": len(_airline_names),
            "in_progress": _refresh_in_progress,
        }

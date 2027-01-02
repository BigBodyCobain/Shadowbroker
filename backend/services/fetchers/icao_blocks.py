"""ICAO 24-bit address allocation: aircraft hex -> country name.

Reads the code-blocks and countries tables from the Virtual Radar Server
standing data, preferring the adsb.lol mirror and falling back to the
upstream repository. Blocks overlap, so the smallest block containing an
address decides. The first lookup starts a background load and answers ''
until it finishes; the tables are reloaded when older than the refresh
interval.
"""

from __future__ import annotations

import csv
import gzip
import io
import logging
import threading
import time

import requests

logger = logging.getLogger(__name__)

_BLOCKS_URLS = (
    "https://vrs-standing-data.adsb.lol/code-blocks.csv.gz",
    "https://raw.githubusercontent.com/vradarserver/standing-data/main/code-blocks/schema-01/code-blocks.csv",
)
_COUNTRIES_URLS = (
    "https://vrs-standing-data.adsb.lol/countries.csv.gz",
    "https://raw.githubusercontent.com/vradarserver/standing-data/main/countries/schema-01/countries.csv",
)
_UNKNOWN_ISO2 = "ZZ"
_REFRESH_INTERVAL_S = 30 * 24 * 3600
_RETRY_INTERVAL_S = 15 * 60
_HTTP_TIMEOUT_S = 60

_lock = threading.RLock()
_blocks: list[tuple[int, int, str]] = []
_country_names: dict[str, str] = {}
_lookup_cache: dict[int, str] = {}
_loaded_at = 0.0
_attempted_at = 0.0
_in_progress = False


def _user_agent() -> str:
    from services.network_utils import outbound_user_agent

    return outbound_user_agent("icao-blocks")


def _fetch_rows(urls: tuple[str, ...]) -> list[dict[str, str]]:
    last_error: Exception | None = None
    for url in urls:
        try:
            response = requests.get(
                url,
                timeout=_HTTP_TIMEOUT_S,
                headers={"User-Agent": _user_agent(), "Accept-Encoding": "gzip"},
            )
            response.raise_for_status()
            content = response.content
            if url.endswith(".gz"):
                content = gzip.decompress(content)
            return list(csv.DictReader(io.StringIO(content.decode("utf-8-sig"))))
        except (requests.RequestException, OSError, ValueError) as exc:
            last_error = exc
            logger.warning("icao blocks fetch failed for %s: %s", url, exc)
    raise ValueError(f"no source reachable: {last_error}")


def _build_blocks(rows: list[dict[str, str]]) -> list[tuple[int, int, str]]:
    blocks: list[tuple[int, int, str]] = []
    for row in rows:
        iso2 = (row.get("CountryISO2") or "").strip().upper()
        if not iso2 or iso2 == _UNKNOWN_ISO2:
            continue
        try:
            start = int((row.get("Start") or "").strip(), 16)
            finish = int((row.get("Finish") or "").strip(), 16)
        except ValueError:
            continue
        if finish < start:
            continue
        blocks.append((start, finish, iso2))
    blocks.sort(key=lambda b: b[1] - b[0])
    return blocks


def _build_country_names(rows: list[dict[str, str]]) -> dict[str, str]:
    names: dict[str, str] = {}
    for row in rows:
        iso2 = (row.get("ISO") or "").strip().upper()
        name = (row.get("Name") or "").strip()
        if iso2 and name:
            names[iso2] = name
    return names


def _load() -> None:
    global _blocks, _country_names, _loaded_at, _in_progress
    try:
        blocks = _build_blocks(_fetch_rows(_BLOCKS_URLS))
        try:
            names = _build_country_names(_fetch_rows(_COUNTRIES_URLS))
        except ValueError:
            names = {}
        with _lock:
            if blocks:
                _blocks = blocks
                _country_names = names
                _lookup_cache.clear()
                _loaded_at = time.time()
        logger.info("icao blocks loaded: %d blocks, %d countries", len(blocks), len(names))
    except ValueError as exc:
        logger.warning("icao blocks load failed: %s", exc)
    finally:
        with _lock:
            _in_progress = False


def _ensure_loaded() -> None:
    global _in_progress, _attempted_at
    now = time.time()
    with _lock:
        if _in_progress:
            return
        stale = not _blocks or (now - _loaded_at) > _REFRESH_INTERVAL_S
        if not stale or (now - _attempted_at) < _RETRY_INTERVAL_S:
            return
        _in_progress = True
        _attempted_at = now
    threading.Thread(target=_load, daemon=True, name="icao-blocks-load").start()


def lookup_country(icao24: str) -> str:
    """Return the country that owns the address block, or '' if unknown."""
    try:
        address = int(str(icao24 or "").strip(), 16)
    except ValueError:
        return ""
    _ensure_loaded()
    with _lock:
        cached = _lookup_cache.get(address)
        if cached is not None:
            return cached
        if not _blocks:
            return ""
        country = ""
        for start, finish, iso2 in _blocks:
            if start <= address <= finish:
                country = _country_names.get(iso2, iso2)
                break
        _lookup_cache[address] = country
        return country


def icao_blocks_status() -> dict[str, object]:
    with _lock:
        return {
            "last_refresh": _loaded_at,
            "blocks": len(_blocks),
            "countries": len(_country_names),
            "in_progress": _in_progress,
        }

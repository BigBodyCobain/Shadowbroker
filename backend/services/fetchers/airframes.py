"""Airframes.io ACARS/VDL datalink ingest — staggered queue cache for plane dossiers."""

from __future__ import annotations

import json
import logging
import math
import os
import re
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests

logger = logging.getLogger("services.airframes")

_POS_DEC_RE = re.compile(
    r"(?:^|[\s/,])(?:POS|POSITION|LAT/?LON)\s+([NS])\s*(\d{1,2}\.\d{2,5})\s*[,/]?\s*([EW])\s*(\d{1,3}\.\d{2,5})(?![A-Z0-9])"
)
# Comma-delimited ACARS telemetry frames observed on Airframes (e.g. "...,N 33.267 W 117.933,...")
_POS_CSV_RE = re.compile(
    r",([NS])\s+(\d{1,2}\.\d{2,5})\s+([EW])\s+(\d{1,3}\.\d{2,5})(?=[,\s]|$)"
)
_POS_DM_RE = re.compile(
    r"(?:^|[\s/,])(?:POS|POSITION|LAT/?LON)\s+([NS])(\d{2})(\d{2}(?:\.\d{1,2})?)\s*[,/]?\s*([EW])(\d{3})(\d{2}(?:\.\d{1,2})?)(?![0-9])"
)
_POS_DM5_RE = re.compile(
    r"(?:^|[\s/,])(?:POS|POSITION)\s+([NS])(\d{2})(\d{3})\s*[,/]?\s*([EW])(\d{3})(\d{3})(?![0-9])"
)
_FL_ALT_RE = re.compile(r"(?<![A-Z0-9])FL(\d{3})(?![0-9])")
_HEX6_RE = re.compile(r"^[0-9a-f]{6}$")
_RATELIMIT_BUCKET_RE = re.compile(r"(minute|hour|day)\s*;\s*a=(\d+)\s*;\s*w=(\d+)", re.IGNORECASE)
DEFAULT_POSITION_MAX_AGE_S = 2700  # 45 min — oceanic ADS-C/HFDL updates arrive every 10-30 min

API_BASE = os.environ.get("AIRFRAMES_API_BASE", "https://api.airframes.io/v1").rstrip("/")
# Free Airframes tier allows 500 req/day (10/min, 100/hr). Default to a 450 req/day
# safe-zone budget evenly spaced across the 24h day (~1 req / 192s = 18.75/hr) so
# even stateless/ephemeral restarts stay safely below all upstream limits.
DAILY_REQUEST_BUDGET = max(10, int(os.environ.get("AIRFRAMES_DAILY_BUDGET", "450")))
_DEFAULT_REQUEST_PAUSE_S = max(6.5, float(math.ceil(86400.0 / DAILY_REQUEST_BUDGET)))
_ENV_REQUEST_PAUSE = os.environ.get("AIRFRAMES_REQUEST_PAUSE_S", "").strip()
REQUEST_PAUSE_S = (
    max(6.5, float(_ENV_REQUEST_PAUSE))
    if _ENV_REQUEST_PAUSE
    else _DEFAULT_REQUEST_PAUSE_S
)
SYNC_INTERVAL_MINUTES = max(5, int(os.environ.get("AIRFRAMES_SYNC_INTERVAL_MINUTES", "15")))
MAX_BULK_PAGES_PER_CYCLE = max(1, int(os.environ.get("AIRFRAMES_MAX_PAGES_PER_SYNC", "4")))
MESSAGES_PER_AIRCRAFT = max(5, int(os.environ.get("AIRFRAMES_MESSAGES_PER_AIRCRAFT", "40")))
RETENTION_HOURS = max(6, int(os.environ.get("AIRFRAMES_RETENTION_HOURS", "48")))
PRIORITY_LOOKBACK_HOURS = max(6, int(os.environ.get("AIRFRAMES_PRIORITY_LOOKBACK_HOURS", "48")))
FETCH_TIMEOUT_S = max(5, int(os.environ.get("AIRFRAMES_FETCH_TIMEOUT_S", "20")))
# Click-driven lookups jump the queue. Cap them so a crowd of map clicks can
# neither grow the queue without bound nor burn the daily/minute budget.
ON_DEMAND_LOOKUPS_PER_MIN = max(1, int(os.environ.get("AIRFRAMES_ON_DEMAND_PER_MIN", "2")))
ON_DEMAND_QUEUE_MAX = max(1, int(os.environ.get("AIRFRAMES_ON_DEMAND_QUEUE_MAX", "20")))

_DATA_DIR = Path(os.environ.get("SB_DATA_DIR", str(Path(__file__).resolve().parents[2] / "data")))
if not _DATA_DIR.is_absolute():
    _DATA_DIR = Path(__file__).resolve().parents[2] / _DATA_DIR
_CACHE_PATH = _DATA_DIR / "airframes_datalink_cache.json"

_lock = threading.Lock()
_queue_lock = threading.Lock()
_worker_guard = threading.Lock()
_queue: deque[dict[str, Any]] = deque()
_queued_aircraft_keys: set[str] = set()
_on_demand_times: deque[float] = deque()
_bulk_cursor: dict[str, Any] = {"since_iso": "", "before_id": None, "pages": 0}
_worker_started = False
_cache_loaded = False
_save_timer: threading.Timer | None = None
_save_timer_lock = threading.Lock()
_api_key_known_configured: bool | None = None
_backoff_until: float = 0.0
_last_request_monotonic: float = 0.0
_cache: dict[str, Any] = {
    "last_sync_at": None,
    "last_success_at": None,
    "last_error": None,
    "pages_fetched": 0,
    "messages_ingested": 0,
    "bulk_pages_this_cycle": 0,
    "ticks_processed": 0,
    "daily_requests": {},
    "server_limit": None,
    "server_remaining": None,
    "server_reset": None,
    "by_icao": {},
    "by_tail": {},
    "by_callsign": {},
    "positions_by_icao": {},
}


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _parse_ts(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        cleaned = value.replace("Z", "+00:00")
        return datetime.fromisoformat(cleaned).astimezone(timezone.utc)
    except ValueError:
        return None


def api_key_configured() -> bool:
    global _api_key_known_configured
    if os.environ.get("AIRFRAMES_API_KEY", "").strip():
        _api_key_known_configured = True
        return True
    if _api_key_known_configured is False:
        return False
    from services.api_settings import load_persisted_api_keys_into_environ

    load_persisted_api_keys_into_environ()
    _api_key_known_configured = bool(os.environ.get("AIRFRAMES_API_KEY", "").strip())
    return _api_key_known_configured


def _norm_hex(value: str | None) -> str:
    return (value or "").strip().lower()


def _norm_tail(value: str | None) -> str:
    return re.sub(r"[^A-Z0-9]", "", (value or "").strip().upper())


def _norm_callsign(value: str | None) -> str:
    return re.sub(r"\s+", "", (value or "").strip().upper())


def _aircraft_queue_key(entry: dict[str, str]) -> str:
    return f"{entry.get('icao24', '')}|{entry.get('registration', '')}|{entry.get('callsign', '')}"


def _tail_lookup_keys(value: str | None) -> list[str]:
    tail = _norm_tail(value)
    if not tail:
        return []
    keys = [tail]
    raw = (value or "").strip().upper()
    if raw and raw not in keys:
        keys.append(raw)
    return keys


def _load_cache_if_cold() -> None:
    global _cache, _cache_loaded
    if _cache_loaded:
        return
    loaded: dict[str, Any] | None = None
    if _CACHE_PATH.exists():
        try:
            with _CACHE_PATH.open(encoding="utf-8") as handle:
                parsed = json.load(handle)
            if isinstance(parsed, dict):
                loaded = parsed
        except (OSError, json.JSONDecodeError, ValueError) as exc:
            logger.warning("Failed to load Airframes cache: %s", exc)
    with _lock:
        if _cache_loaded:
            return
        if loaded:
            _cache.update(loaded)
            _cache.setdefault("by_callsign", {})
            _cache.setdefault("positions_by_icao", {})
            _cache.setdefault("daily_requests", {})
        _cache_loaded = True


def _persist_cache_now() -> None:
    with _lock:
        snapshot = json.dumps(_cache, indent=2, ensure_ascii=False) + "\n"
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = _CACHE_PATH.with_suffix(".tmp")
    tmp.write_text(snapshot, encoding="utf-8")
    tmp.replace(_CACHE_PATH)


def _schedule_cache_persist() -> None:
    global _save_timer

    def _flush() -> None:
        global _save_timer
        try:
            _persist_cache_now()
        except OSError as exc:
            logger.warning("Failed to save Airframes cache: %s", exc)
        finally:
            with _save_timer_lock:
                _save_timer = None

    with _save_timer_lock:
        if _save_timer is not None:
            _save_timer.cancel()
        _save_timer = threading.Timer(0.75, _flush)
        _save_timer.daemon = True
        _save_timer.start()


def _save_cache() -> None:
    _schedule_cache_persist()


def _coerce_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _valid_coords(lat: float | None, lon: float | None) -> bool:
    if lat is None or lon is None:
        return False
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return False
    return not (abs(lat) < 0.01 and abs(lon) < 0.01)


def _extract_position_from_text(text: str) -> dict[str, Any] | None:
    if not text:
        return None
    upper = text.upper()
    lat: float | None = None
    lon: float | None = None

    m = _POS_DEC_RE.search(upper) or _POS_CSV_RE.search(upper)
    if m:
        ns, lat_s, ew, lon_s = m.groups()
        lat = float(lat_s) * (-1.0 if ns == "S" else 1.0)
        lon = float(lon_s) * (-1.0 if ew == "W" else 1.0)
    else:
        m = _POS_DM_RE.search(upper)
        if m:
            ns, lat_d, lat_m, ew, lon_d, lon_m = m.groups()
            lm, lom = float(lat_m), float(lon_m)
            if lm < 60.0 and lom < 60.0:
                lat = (int(lat_d) + lm / 60.0) * (-1.0 if ns == "S" else 1.0)
                lon = (int(lon_d) + lom / 60.0) * (-1.0 if ew == "W" else 1.0)
        else:
            m = _POS_DM5_RE.search(upper)
            if m:
                ns, lat_d, lat_m10, ew, lon_d, lon_m10 = m.groups()
                lm, lom = int(lat_m10) / 10.0, int(lon_m10) / 10.0
                if lm < 60.0 and lom < 60.0:
                    lat = (int(lat_d) + lm / 60.0) * (-1.0 if ns == "S" else 1.0)
                    lon = (int(lon_d) + lom / 60.0) * (-1.0 if ew == "W" else 1.0)

    if not _valid_coords(lat, lon):
        return None

    pos: dict[str, Any] = {"lat": round(lat, 5), "lon": round(lon, 5)}
    fl_m = _FL_ALT_RE.search(upper)
    if fl_m:
        alt_ft = int(fl_m.group(1)) * 100
        if 0 <= alt_ft <= 65000:
            pos["alt_ft"] = alt_ft
    return pos


def _extract_position(raw: dict[str, Any], text: str) -> dict[str, Any] | None:
    """Extract validated lat/lon/alt/track/gs from structured Airframes fields or ACARS/ADS-C text."""
    candidates: list[dict[str, Any]] = [raw]
    for nested_key in ("position", "adsc", "decoded"):
        sub = raw.get(nested_key)
        if isinstance(sub, dict):
            candidates.append(sub)
            for inner_key in ("position", "adsc"):
                inner = sub.get(inner_key)
                if isinstance(inner, dict):
                    candidates.append(inner)

    for obj in candidates:
        lat = _coerce_float(obj.get("latitude") if "latitude" in obj else obj.get("lat"))
        lon = _coerce_float(
            obj.get("longitude")
            if "longitude" in obj
            else (obj.get("lon") if "lon" in obj else obj.get("lng"))
        )
        if _valid_coords(lat, lon):
            pos: dict[str, Any] = {"lat": round(lat, 5), "lon": round(lon, 5)}
            alt = _coerce_float(
                obj.get("altitude")
                if "altitude" in obj
                else (obj.get("alt_ft") if "alt_ft" in obj else obj.get("alt"))
            )
            if alt is not None and -1000.0 <= alt <= 80000.0:
                pos["alt_ft"] = round(alt, 1)
            earth_ref = obj.get("earth_ref") if isinstance(obj.get("earth_ref"), dict) else {}
            track = _coerce_float(
                obj.get("heading")
                if "heading" in obj
                else (
                    obj.get("track")
                    if "track" in obj
                    else earth_ref.get("true_track")
                )
            )
            if track is not None and 0.0 <= track <= 360.0:
                pos["track"] = round(track % 360.0, 1)
            gs = _coerce_float(
                obj.get("groundSpeed")
                if "groundSpeed" in obj
                else (
                    obj.get("gs")
                    if "gs" in obj
                    else (
                        obj.get("speed")
                        if "speed" in obj
                        else earth_ref.get("ground_speed_kt")
                    )
                )
            )
            if gs is not None and 0.0 <= gs <= 1200.0:
                pos["gs"] = round(gs, 1)
            return pos

    return _extract_position_from_text(text)


def _compact_message(raw: dict[str, Any]) -> dict[str, Any] | None:
    text = (raw.get("text") or raw.get("data") or "").strip()
    pos = _extract_position(raw, text)
    if not text and not pos:
        return None
    msg_id = raw.get("id")
    if msg_id is None:
        return None
    compact = {
        "id": int(msg_id),
        "timestamp": raw.get("timestamp") or raw.get("createdAt") or "",
        "label": str(raw.get("label") or "").strip(),
        "text": text[:500],
        "source_type": str(raw.get("sourceType") or raw.get("source") or raw.get("mode") or "").strip(),
        "tail": _norm_tail(raw.get("tail")),
        "flight_number": _norm_callsign(raw.get("flightNumber") or raw.get("flight")),
        "from_hex": _norm_hex(raw.get("fromHex") or raw.get("icao")),
        "to_hex": _norm_hex(raw.get("toHex")),
    }
    if pos:
        compact["pos"] = pos
    return compact


def _bucket_key(store: dict[str, list], key: str, message: dict[str, Any]) -> None:
    if not key:
        return
    bucket = store.setdefault(key, [])
    if any(existing.get("id") == message["id"] for existing in bucket):
        return
    bucket.append(message)
    bucket.sort(key=lambda item: item.get("timestamp") or "", reverse=True)
    del bucket[MESSAGES_PER_AIRCRAFT:]


def _index_message(compact: dict[str, Any]) -> None:
    if compact.get("text"):
        for hex_code in (compact.get("from_hex"), compact.get("to_hex")):
            if hex_code:
                _bucket_key(_cache["by_icao"], hex_code, compact)
        for tail_key in _tail_lookup_keys(compact.get("tail")):
            _bucket_key(_cache["by_tail"], tail_key, compact)
        callsign = compact.get("flight_number")
        if callsign:
            _bucket_key(_cache["by_callsign"], callsign, compact)

    pos = compact.get("pos")
    icao_hex = compact.get("from_hex") or ""
    if isinstance(pos, dict) and _HEX6_RE.fullmatch(icao_hex):
        ts = _parse_ts(compact.get("timestamp"))
        if ts is None:
            return
        now_ts = time.time()
        ts_epoch = ts.timestamp()
        if ts_epoch < now_ts - DEFAULT_POSITION_MAX_AGE_S or ts_epoch > now_ts + 300:
            return
        positions = _cache.setdefault("positions_by_icao", {})
        existing = positions.get(icao_hex)
        if existing is None or ts_epoch >= float(existing.get("pos_ts", 0)):
            positions[icao_hex] = {
                "hex": icao_hex,
                "flight": compact.get("flight_number") or compact.get("tail") or icao_hex.upper(),
                "r": compact.get("tail") or "N/A",
                "lat": pos["lat"],
                "lon": pos["lon"],
                "alt_baro": pos.get("alt_ft", 0),
                "track": pos.get("track", 0),
                "gs": pos.get("gs"),
                "pos_ts": ts_epoch,
                "datalink_link": compact.get("source_type") or "datalink",
            }


def _prune_positions(max_age_s: int = DEFAULT_POSITION_MAX_AGE_S) -> None:
    positions = _cache.get("positions_by_icao")
    if not isinstance(positions, dict):
        return
    cutoff = time.time() - max_age_s
    for hex_code in list(positions.keys()):
        entry = positions.get(hex_code)
        if not isinstance(entry, dict) or float(entry.get("pos_ts", 0)) < cutoff:
            del positions[hex_code]


def get_recent_datalink_positions(max_age_s: int = DEFAULT_POSITION_MAX_AGE_S) -> list[dict[str, Any]]:
    """Return recent oceanic/remote aircraft positions extracted from cached Airframes messages.

    Makes zero additional API calls — reuses positions captured by the existing
    staggered Airframes ingest loop.
    """
    _load_cache_if_cold()
    now = time.time()
    cutoff = now - max_age_s
    results: list[dict[str, Any]] = []
    with _lock:
        positions = _cache.get("positions_by_icao")
        if not isinstance(positions, dict):
            return []
        for hex_code, entry in positions.items():
            if not isinstance(entry, dict):
                continue
            pos_ts = float(entry.get("pos_ts", 0))
            if pos_ts < cutoff or pos_ts > now + 300:
                continue
            lat = _coerce_float(entry.get("lat"))
            lon = _coerce_float(entry.get("lon"))
            if not _valid_coords(lat, lon):
                continue
            results.append(
                {
                    "hex": hex_code,
                    "flight": entry.get("flight") or hex_code.upper(),
                    "r": entry.get("r") or "N/A",
                    "lat": lat,
                    "lon": lon,
                    "alt_baro": entry.get("alt_baro", 0),
                    "track": entry.get("track", 0),
                    "gs": entry.get("gs"),
                    "t": "Unknown",
                    "pos_ts": pos_ts,
                    "source": "Airframes.io (Datalink)",
                    "supplemental_source": "Airframes.io (Datalink)",
                    "datalink_link": entry.get("datalink_link") or "datalink",
                }
            )
    return results


def _prune_store(store: dict[str, list]) -> None:
    cutoff = _utc_now() - timedelta(hours=RETENTION_HOURS)
    for key in list(store.keys()):
        kept = []
        for message in store.get(key, []):
            ts = _parse_ts(message.get("timestamp"))
            if ts is None or ts >= cutoff:
                kept.append(message)
        if kept:
            store[key] = kept[:MESSAGES_PER_AIRCRAFT]
        else:
            del store[key]


def _ingest_message(message: dict[str, Any]) -> bool:
    compact = _compact_message(message)
    if not compact:
        return False
    _index_message(compact)
    return True


def _ingest_messages_batch(raw_messages: list[dict[str, Any]]) -> int:
    if not raw_messages:
        return 0
    ingested = 0
    with _lock:
        _cache.setdefault("by_callsign", {})
        for raw in raw_messages:
            if _ingest_message(raw):
                ingested += 1
        if ingested:
            _cache["messages_ingested"] = int(_cache.get("messages_ingested", 0)) + ingested
            _cache["last_success_at"] = _iso(_utc_now())
            _save_cache()
    return ingested


def _today_utc_key() -> str:
    return _utc_now().strftime("%Y-%m-%d")


def _seconds_until_next_utc_day() -> float:
    now = _utc_now()
    next_midnight = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return max((next_midnight - now).total_seconds() + 5.0, 60.0)


def _get_header_ci(headers: Any, name: str) -> Any:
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


def reset_airframes_rate_limits() -> None:
    """Clear in-memory backoff timers (used in tests or after saving a new API key)."""
    global _backoff_until, _last_request_monotonic
    with _lock:
        _backoff_until = 0.0
        _last_request_monotonic = 0.0


def _reserve_daily_budget_slot() -> None:
    """Verify backoff + local UTC-day budget before issuing an outbound Airframes call."""
    global _backoff_until, _last_request_monotonic

    now = time.time()
    today = _today_utc_key()
    with _lock:
        if now < _backoff_until:
            wait_s = max(1, int(_backoff_until - now))
            raise RuntimeError(f"backed_off:{wait_s}")

        daily = _cache.setdefault("daily_requests", {})
        if not isinstance(daily, dict):
            daily = {}
            _cache["daily_requests"] = daily
        # Prune entries older than 7 days so cache stays compact.
        if len(daily) > 7:
            for old_key in sorted(daily.keys())[:-7]:
                daily.pop(old_key, None)

        used = int(daily.get(today, 0))
        if used >= DAILY_REQUEST_BUDGET:
            wait_s = _seconds_until_next_utc_day()
            _backoff_until = max(_backoff_until, now + wait_s)
            _cache["last_error"] = f"daily_budget_exhausted:{used}/{DAILY_REQUEST_BUDGET}"
            _save_cache()
            logger.info(
                "Airframes daily safe budget reached (%s/%s); pausing %ss until UTC midnight",
                used,
                DAILY_REQUEST_BUDGET,
                int(wait_s),
            )
            raise RuntimeError("daily_budget_exhausted")

        daily[today] = used + 1
        _last_request_monotonic = time.monotonic()
        _save_cache()


def _apply_rate_limit_headers(headers: Any) -> None:
    """Track Airframes X-RateLimit-* and structured ratelimit headers to enforce the safe reserve."""
    global _backoff_until
    if not headers:
        return

    now = time.time()
    limit_val = _coerce_float(_get_header_ci(headers, "X-RateLimit-Limit"))
    rem_val = _coerce_float(_get_header_ci(headers, "X-RateLimit-Remaining"))
    reset_val = _coerce_float(_get_header_ci(headers, "X-RateLimit-Reset"))

    pause_s = 0.0
    pause_reason: str | None = None

    if limit_val is not None and rem_val is not None and limit_val > 0:
        server_limit = int(limit_val)
        server_rem = int(rem_val)
        # Keep the full (limit - DAILY_REQUEST_BUDGET) safety cushion (e.g. 500 - 450 = 50)
        # so even stateless/ephemeral restarts never cross the 450/day safe zone.
        reserve = (
            server_limit - DAILY_REQUEST_BUDGET
            if server_limit > DAILY_REQUEST_BUDGET
            else max(5, int(server_limit * 0.05))
        )
        if server_rem <= reserve:
            if reset_val is not None and reset_val > 1_000_000_000:
                pause_s = max(reset_val - now, 600.0)
            elif reset_val is not None and reset_val > 0:
                pause_s = max(reset_val, 600.0)
            else:
                pause_s = _seconds_until_next_utc_day()
            pause_reason = (
                f"daily_safety_reserve:{server_rem}/{server_limit} (budget={DAILY_REQUEST_BUDGET})"
            )

    rl_header = _get_header_ci(headers, "ratelimit")
    if isinstance(rl_header, str) and rl_header:
        for bucket, avail_s, window_s in _RATELIMIT_BUCKET_RE.findall(rl_header):
            b = bucket.lower()
            avail = int(avail_s)
            win = int(window_s)
            if b == "minute" and avail <= 1:
                pause_s = max(pause_s, max(float(win), 15.0))
                pause_reason = pause_reason or f"minute_quota_low:{avail}"
            elif b == "hour" and avail <= 2:
                pause_s = max(pause_s, max(float(win), 60.0))
                pause_reason = pause_reason or f"hour_quota_low:{avail}"

    with _lock:
        if limit_val is not None:
            _cache["server_limit"] = int(limit_val)
        if rem_val is not None:
            _cache["server_remaining"] = int(rem_val)
        if reset_val is not None:
            _cache["server_reset"] = int(reset_val)
        if pause_s > 0:
            _backoff_until = max(_backoff_until, now + pause_s)
            if pause_reason:
                _cache["last_error"] = pause_reason
            logger.info(
                "Airframes rate-limit guard triggered (%s); pausing %ss",
                pause_reason or "quota_low",
                int(pause_s),
            )
            _save_cache()


def _fetch_messages(*, api_key: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    global _backoff_until
    _reserve_daily_budget_slot()
    response = requests.get(
        f"{API_BASE}/messages",
        headers={"Authorization": f"Bearer {api_key}"},
        params=params,
        timeout=FETCH_TIMEOUT_S,
    )
    resp_headers = getattr(response, "headers", None) or {}
    _apply_rate_limit_headers(resp_headers)

    if response.status_code == 404:
        logger.debug("Airframes messages 404 for params=%s", params)
        return []
    if response.status_code in (401, 403):
        with _lock:
            _backoff_until = max(_backoff_until, time.time() + 1800.0)
        raise RuntimeError(f"auth_rejected:{response.status_code}")
    if response.status_code == 429:
        retry_raw = _coerce_float(_get_header_ci(resp_headers, "Retry-After"))
        retry_after = max(int(retry_raw) if retry_raw is not None else 120, 60)
        with _lock:
            _backoff_until = max(_backoff_until, time.time() + float(retry_after))
        logger.warning("Airframes rate-limited (HTTP 429); backing off %ss", retry_after)
        raise RuntimeError(f"rate_limited:{retry_after}")
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, list):
        return []
    return [item for item in payload if isinstance(item, dict)]


def _refill_queue(*, since_iso: str, force: bool = False) -> int:
    """Queue bulk global ingest only — each bulk call returns up to 100 messages
    across many aircraft. Per-plane calls happen only on dossier cache miss."""
    global _bulk_cursor, _queued_aircraft_keys

    with _queue_lock:
        if force:
            _queue.clear()
            _queued_aircraft_keys = set()
            _bulk_cursor = {"since_iso": since_iso, "before_id": None, "pages": 0}

        added = 0
        has_bulk = any(item.get("type") == "bulk" for item in _queue)
        if not has_bulk:
            _bulk_cursor["since_iso"] = since_iso
            _queue.append({"type": "bulk", "since_iso": since_iso, "before_id": None})
            added += 1

    with _lock:
        _cache["bulk_pages_this_cycle"] = 0
        _save_cache()

    return added


def _prioritize_aircraft_scan(entry: dict[str, str]) -> bool:
    """Jump this aircraft to the front of the queue — next API tick (~2s)."""
    key = _aircraft_queue_key(entry)
    if key.replace("|", "").strip() == "":
        return False

    item = {"type": "aircraft", **entry}
    with _queue_lock:
        if key not in _queued_aircraft_keys:
            # Re-ordering an already-queued aircraft costs no extra API call;
            # only new lookups count against the per-minute budget.
            now = time.monotonic()
            while _on_demand_times and now - _on_demand_times[0] > 60.0:
                _on_demand_times.popleft()
            if len(_on_demand_times) >= ON_DEMAND_LOOKUPS_PER_MIN:
                return False
            _on_demand_times.append(now)
        kept: deque[dict[str, Any]] = deque()
        for queued in _queue:
            if queued.get("type") == "aircraft" and _aircraft_queue_key(queued) == key:
                continue
            kept.append(queued)
        _queue.clear()
        _queue.extend(kept)
        _queued_aircraft_keys.discard(key)
        _queued_aircraft_keys.add(key)
        _queue.appendleft(item)
        aircraft_items = [queued for queued in _queue if queued.get("type") == "aircraft"]
        for stale in aircraft_items[ON_DEMAND_QUEUE_MAX:]:
            _queue.remove(stale)
            _queued_aircraft_keys.discard(_aircraft_queue_key(stale))
    return True


def _enqueue_bulk_page(*, since_iso: str, before_id: int | None = None) -> None:
    with _queue_lock:
        _queue.append({"type": "bulk", "since_iso": since_iso, "before_id": before_id})


def _process_aircraft_item(api_key: str, entry: dict[str, str]) -> int:
    since_iso = _iso(_utc_now() - timedelta(hours=PRIORITY_LOOKBACK_HOURS))
    params: dict[str, Any] = {
        "since": since_iso,
        "limit": 100,
        "exclude_errors": "1",
    }
    if entry.get("icao24"):
        params["icao"] = entry["icao24"]
    elif entry.get("registration"):
        params["text"] = entry["registration"]
    elif entry.get("callsign"):
        params["text"] = entry["callsign"]
    else:
        return 0

    try:
        batch = _fetch_messages(api_key=api_key, params=params)
    except Exception as exc:
        logger.debug("Airframes aircraft fetch failed for %s: %s", entry, exc)
        with _lock:
            _cache["last_error"] = str(exc)[:240]
            _save_cache()
        return 0

    return _ingest_messages_batch(batch)


def _process_bulk_item(api_key: str, item: dict[str, Any]) -> int:
    global _bulk_cursor

    params: dict[str, Any] = {
        "since": item["since_iso"],
        "limit": 100,
        "exclude_errors": "1",
    }
    before_id = item.get("before_id")
    if before_id is not None:
        params["before_id"] = before_id

    try:
        batch = _fetch_messages(api_key=api_key, params=params)
    except Exception as exc:
        logger.debug("Airframes bulk fetch failed: %s", exc)
        with _lock:
            _cache["last_error"] = str(exc)[:240]
            _save_cache()
        return 0

    ingested = _ingest_messages_batch(batch)

    with _lock:
        _bulk_cursor["pages"] = int(_bulk_cursor.get("pages", 0)) + 1
        _cache["pages_fetched"] = int(_cache.get("pages_fetched", 0)) + 1
        _save_cache()

    if (
        batch
        and len(batch) >= 100
        and _bulk_cursor.get("pages", 0) < MAX_BULK_PAGES_PER_CYCLE
    ):
        ids = [int(row["id"]) for row in batch if row.get("id") is not None]
        if ids:
            next_before = min(ids)
            if before_id is None or next_before < before_id:
                _enqueue_bulk_page(since_iso=item["since_iso"], before_id=next_before)

    return ingested


def _process_one_staggered_tick() -> int:
    """Process exactly one queued Airframes API call. Used by the background worker."""
    if not api_key_configured():
        return 0

    with _lock:
        if time.time() < _backoff_until:
            return 0

    api_key = os.environ.get("AIRFRAMES_API_KEY", "").strip()
    with _queue_lock:
        if not _queue:
            return 0
        item = _queue.popleft()

    if item.get("type") == "aircraft":
        key = _aircraft_queue_key(item)
        with _queue_lock:
            _queued_aircraft_keys.discard(key)
        ingested = _process_aircraft_item(api_key, item)
    elif item.get("type") == "bulk":
        ingested = _process_bulk_item(api_key, item)
    else:
        ingested = 0

    with _lock:
        _cache["ticks_processed"] = int(_cache.get("ticks_processed", 0)) + 1
        if int(_cache.get("ticks_processed", 0)) % 25 == 0:
            for store_key in ("by_icao", "by_tail", "by_callsign"):
                _prune_store(_cache[store_key])
            _prune_positions()
            _save_cache()

    return ingested


def _stagger_worker_loop() -> None:
    # Brief initial pause before the very first outbound call so startup queues
    # settle (and unit tests can drive ticks deterministically), then enforce the
    # full evenly-divided daily-budget interval between every subsequent call.
    time.sleep(min(REQUEST_PAUSE_S, 2.0))
    while True:
        with _queue_lock:
            has_work = bool(_queue)
        if not has_work:
            time.sleep(1.0)
            continue

        with _lock:
            backoff_wait = max(0.0, _backoff_until - time.time())
            pace_wait = (
                max(0.0, REQUEST_PAUSE_S - (time.monotonic() - _last_request_monotonic))
                if _last_request_monotonic > 0.0
                else 0.0
            )
        wait_s = max(backoff_wait, pace_wait)
        if wait_s > 0.0:
            time.sleep(min(wait_s, 5.0))
            continue

        try:
            _process_one_staggered_tick()
        except Exception as exc:
            logger.error("Airframes stagger worker tick failed: %s", exc)


def _ensure_stagger_worker() -> None:
    global _worker_started
    if _worker_started:
        return
    with _worker_guard:
        if _worker_started:
            return
        _worker_started = True
        threading.Thread(
            target=_stagger_worker_loop,
            daemon=True,
            name="airframes-stagger",
        ).start()
        logger.info(
            "Airframes stagger worker started (bulk ingest: 1 call / %.1fs, up to %s msgs/call, refill every %sm)",
            REQUEST_PAUSE_S,
            100,
            SYNC_INTERVAL_MINUTES,
        )


def sync_airframes_messages(*, force: bool = False) -> dict[str, Any]:
    """Queue staggered Airframes fetches — one API call every REQUEST_PAUSE_S."""
    if not api_key_configured():
        return {"ok": False, "skipped": True, "reason": "AIRFRAMES_API_KEY not configured"}

    started = _utc_now()
    _load_cache_if_cold()

    with _lock:
        _cache.setdefault("by_callsign", {})
        last_sync_at = _parse_ts(_cache.get("last_sync_at"))
        if (
            not force
            and last_sync_at is not None
            and started - last_sync_at < timedelta(minutes=SYNC_INTERVAL_MINUTES - 1)
        ):
            return {"ok": True, "skipped": True, "reason": "sync_interval_not_elapsed"}

        if _cache.get("last_success_at"):
            since_dt = _parse_ts(_cache.get("last_success_at")) or (
                started - timedelta(minutes=SYNC_INTERVAL_MINUTES)
            )
            since_dt -= timedelta(minutes=2)
        else:
            since_dt = started - timedelta(hours=PRIORITY_LOOKBACK_HOURS)
        since_iso = _iso(since_dt)
        _cache["last_sync_at"] = _iso(started)
        _cache["last_error"] = None
        _save_cache()

    queued = _refill_queue(since_iso=since_iso, force=force)
    _ensure_stagger_worker()

    with _queue_lock:
        queue_depth = len(_queue)

    logger.info(
        "Airframes cycle queued: added=%s depth=%s interval=%.1fs",
        queued,
        queue_depth,
        REQUEST_PAUSE_S,
    )
    return {
        "ok": True,
        "queued": queued,
        "queue_depth": queue_depth,
        "request_interval_s": REQUEST_PAUSE_S,
        "sync_interval_minutes": SYNC_INTERVAL_MINUTES,
    }


def _lookup_from_cache(
    *,
    hex_key: str,
    tail_keys: list[str],
    callsign_key: str,
) -> tuple[list[dict[str, Any]], str | None]:
    _load_cache_if_cold()
    with _lock:
        _cache.setdefault("by_callsign", {})
        merged: dict[int, dict[str, Any]] = {}
        if hex_key:
            for message in _cache.get("by_icao", {}).get(hex_key, []):
                merged[message["id"]] = message
        for tail_key in tail_keys:
            for message in _cache.get("by_tail", {}).get(tail_key, []):
                merged[message["id"]] = message
        if callsign_key:
            for message in _cache.get("by_callsign", {}).get(callsign_key, []):
                merged[message["id"]] = message
        last_success_at = _cache.get("last_success_at")

    messages = sorted(merged.values(), key=lambda item: item.get("timestamp") or "", reverse=True)
    return messages[:MESSAGES_PER_AIRCRAFT], last_success_at


def get_datalink_status() -> dict[str, Any]:
    configured = api_key_configured()
    _load_cache_if_cold()
    today = _today_utc_key()
    with _queue_lock:
        queue_depth = len(_queue)
    with _lock:
        daily = _cache.get("daily_requests")
        used_today = int(daily.get(today, 0)) if isinstance(daily, dict) else 0
        return {
            "configured": configured,
            "sync_interval_minutes": SYNC_INTERVAL_MINUTES,
            "request_interval_s": REQUEST_PAUSE_S,
            "daily_budget": DAILY_REQUEST_BUDGET,
            "daily_requests_used": used_today,
            "daily_requests_remaining": max(0, DAILY_REQUEST_BUDGET - used_today),
            "server_limit": _cache.get("server_limit"),
            "server_remaining": _cache.get("server_remaining"),
            "server_reset": _cache.get("server_reset"),
            "backoff_remaining_s": max(0, int(_backoff_until - time.time())),
            "last_sync_at": _cache.get("last_sync_at"),
            "last_success_at": _cache.get("last_success_at"),
            "last_error": _cache.get("last_error"),
            "pages_fetched": _cache.get("pages_fetched", 0),
            "messages_ingested": _cache.get("messages_ingested", 0),
            "bulk_pages_this_cycle": int(_bulk_cursor.get("pages", 0)),
            "bulk_pages_per_cycle": MAX_BULK_PAGES_PER_CYCLE,
            "messages_per_bulk_call": 100,
            "queue_depth": queue_depth,
            "ticks_processed": _cache.get("ticks_processed", 0),
            "icao_keys": len(_cache.get("by_icao", {})),
            "tail_keys": len(_cache.get("by_tail", {})),
            "callsign_keys": len(_cache.get("by_callsign", {})),
            "positions_cached": len(_cache.get("positions_by_icao", {})),
        }


def lookup_datalink_messages(
    *,
    icao24: str = "",
    registration: str = "",
    callsign: str = "",
    allow_live: bool = False,
) -> dict[str, Any]:
    configured = bool(os.environ.get("AIRFRAMES_API_KEY", "").strip()) or api_key_configured()
    if not configured:
        return {
            "configured": False,
            "messages": [],
            "hint": "Add AIRFRAMES_API_KEY in Settings → API Keys to enable ACARS datalink.",
        }

    hex_key = _norm_hex(icao24)
    tail_keys = _tail_lookup_keys(registration)
    callsign_key = _norm_callsign(callsign)

    messages, last_success_at = _lookup_from_cache(
        hex_key=hex_key,
        tail_keys=tail_keys,
        callsign_key=callsign_key,
    )

    queued_refresh = False
    if hex_key or tail_keys or callsign_key:
        queued_refresh = _prioritize_aircraft_scan(
            {
                "icao24": hex_key,
                "registration": _norm_tail(registration),
                "callsign": callsign_key,
            }
        )
        if queued_refresh:
            _ensure_stagger_worker()

    from services.fetchers.acars_summarize import prepare_datalink_display

    display = prepare_datalink_display(messages)

    return {
        "configured": True,
        "messages": display["messages"],
        "hidden_count": display["hidden_count"],
        "total_count": display["total_count"],
        "last_success_at": last_success_at,
        "queued_refresh": queued_refresh,
        "priority_scan": queued_refresh,
    }


_load_cache_if_cold()

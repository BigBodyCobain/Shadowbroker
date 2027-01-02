"""FAA SWIM Cloud Distribution Service (SCDS) — TFMS oceanic & en-route track consumer.

Connects over Solace SMF+TLS (port 55443) to a user-provisioned FAA SWIFT Portal
TFMS queue (non-operational SCDS feed) and caches recent aircraft track reports
in memory for gap-fill merging into ``flights.py`` when terrestrial ADS-B/OpenSky
drops out (Atlantic, Pacific, Arctic/Alaska, Hawaii, and remote FIRs).

All 5 SWIM connection settings (URL, VPN, Queue, Username, Password) are treated
as secrets: never logged, never returned to clients, and redacted from error text.
"""

from __future__ import annotations

import logging
import math
import os
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from defusedxml import ElementTree as SafeET

from services.fetchers.route_database import lookup_airport

logger = logging.getLogger("services.swim_tfms")

SWIM_ENV_KEYS = (
    "SWIM_JMS_URL",
    "SWIM_MESSAGE_VPN",
    "SWIM_QUEUE_NAME",
    "SWIM_USERNAME",
    "SWIM_PASSWORD",
)

_TRACK_MAX_AGE_S = 2700  # 45 min — oceanic position reports arrive every 10–30 min
_META_MAX_AGE_S = 6 * 3600  # 6 hours for flight-plan model/route metadata
_MAX_TRACKS = 15000
_MAX_META = 20000
_MIN_HEADING_STEP_NM = 0.25
_EARTH_RADIUS_NM = 3440.065

_ALT_DIGITS_RE = re.compile(r"^(?:FL)?(-?\d+)[A-Z]*$", re.IGNORECASE)
_US_TAIL_RE = re.compile(r"^N[1-9][0-9A-Z]{1,4}$")

_lock = threading.Lock()
_tracks_by_callsign: dict[str, dict[str, Any]] = {}
_meta_by_key: dict[str, dict[str, Any]] = {}
_status: dict[str, Any] = {
    "connected": False,
    "messages_received": 0,
    "tracks_parsed": 0,
    "last_message_at": None,
    "last_error": None,
}

_lifecycle_lock = threading.Lock()
_worker_thread: threading.Thread | None = None
_worker_stop_event: threading.Event | None = None
_persisted_keys_loaded = False


def _ensure_persisted_keys_loaded() -> None:
    global _persisted_keys_loaded
    if _persisted_keys_loaded:
        return
    try:
        from services.api_settings import load_persisted_api_keys_into_environ

        load_persisted_api_keys_into_environ()
    except Exception:
        pass
    _persisted_keys_loaded = True


def _swim_enabled() -> bool:
    return os.environ.get("SWIM_ENABLED", "true").strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
    }


def _get_swim_config() -> dict[str, str]:
    _ensure_persisted_keys_loaded()
    return {k: os.environ.get(k, "").strip() for k in SWIM_ENV_KEYS}


def is_swim_configured() -> bool:
    if not _swim_enabled():
        return False
    cfg = _get_swim_config()
    return all(bool(cfg.get(k)) for k in SWIM_ENV_KEYS)


def _redact_swim_secrets(text: str) -> str:
    """Scrub any configured SWIM credential value (including bare host) before logging or storing errors."""
    if not text:
        return ""
    out = str(text)
    for k in SWIM_ENV_KEYS:
        val = os.environ.get(k, "").strip()
        if val and len(val) >= 4:
            out = out.replace(val, "[REDACTED]")
            if "://" in val:
                parsed = urlsplit(val)
                if parsed.netloc and len(parsed.netloc) >= 4:
                    out = out.replace(parsed.netloc, "[REDACTED]")
                if parsed.hostname and len(parsed.hostname) >= 4:
                    out = out.replace(parsed.hostname, "[REDACTED]")
    return out[:240]


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _coerce_finite_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _valid_coords(lat: float | None, lon: float | None) -> bool:
    if lat is None or lon is None:
        return False
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return False
    return not (abs(lat) < 0.01 and abs(lon) < 0.01)


def _haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    return 2.0 * _EARTH_RADIUS_NM * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def _initial_bearing(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlon = math.radians(lon2 - lon1)
    x = math.sin(dlon) * math.cos(phi2)
    y = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlon)
    return round(math.degrees(math.atan2(x, y)) % 360.0, 1)


def _parse_iso_epoch(raw: str | None) -> float | None:
    if not raw:
        return None
    cleaned = raw.strip()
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


def _parse_dms_coord(elem: Any, *, is_lon: bool) -> float | None:
    deg = _coerce_finite_float(elem.attrib.get("degrees"))
    minutes = _coerce_finite_float(elem.attrib.get("minutes") or 0.0)
    seconds = _coerce_finite_float(elem.attrib.get("seconds") or 0.0)
    direction = str(elem.attrib.get("direction") or "").strip().upper()
    if deg is None or minutes is None or seconds is None:
        return None
    max_deg = 180.0 if is_lon else 90.0
    if not (0.0 <= deg <= max_deg and 0.0 <= minutes < 60.0 and 0.0 <= seconds < 60.0):
        return None
    val = deg + (minutes / 60.0) + (seconds / 3600.0)
    if val > max_deg:
        return None
    if is_lon:
        if direction in ("WEST", "W"):
            val = -val
        elif direction not in ("EAST", "E", ""):
            return None
    else:
        if direction in ("SOUTH", "S"):
            val = -val
        elif direction not in ("NORTH", "N", ""):
            return None
    return round(val, 5)


def _parse_tfms_altitude_ft(raw_text: str | None) -> float | None:
    """Parse FAA TFMS simpleAltitude / altitude text (e.g. '390C' -> 39000 ft, '041' -> 4100 ft)."""
    if not raw_text:
        return None
    s = raw_text.strip().upper()
    m = _ALT_DIGITS_RE.match(s)
    if not m:
        return None
    num = int(m.group(1))
    # TFMS simpleAltitude encodes hundreds of feet (flight level / 100 ft increments)
    # when <= 800 (e.g. 041 = 4,100 ft, 390C = FL390 = 39,000 ft).
    alt_ft = float(num * 100 if abs(num) <= 800 else num)
    if -1000.0 <= alt_ft <= 80000.0:
        return alt_ft
    return None


def _extract_position_from_element(msg_el: Any) -> tuple[float | None, float | None]:
    lat: float | None = None
    lon: float | None = None
    for el in msg_el.iter():
        tag = _local_tag(el.tag)
        if tag == "latitudeDMS" and lat is None:
            lat = _parse_dms_coord(el, is_lon=False)
        elif tag == "longitudeDMS" and lon is None:
            lon = _parse_dms_coord(el, is_lon=True)
        elif tag in ("latitudeDecimal", "latitude") and lat is None and el.text and el.text.strip():
            val = _coerce_finite_float(el.text)
            if val is not None and -90.0 <= val <= 90.0:
                lat = round(val, 5)
        elif tag in ("longitudeDecimal", "longitude") and lon is None and el.text and el.text.strip():
            val = _coerce_finite_float(el.text)
            if val is not None and -180.0 <= val <= 180.0:
                lon = round(val, 5)
        if lat is not None and lon is not None:
            break
    return lat, lon


def parse_tfms_xml(xml_text: str, now: float | None = None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse an FAA SWIM TFMS XML payload safely with defusedxml.

    Returns ``(tracks, metadata_updates)`` where ``tracks`` are position-bearing
    aircraft reports and ``metadata_updates`` carry model/route enrichment from
    FlightModify / FlightPlan messages.
    """
    if not xml_text or "<" not in xml_text:
        return [], []
    try:
        root = SafeET.fromstring(xml_text)
    except Exception:
        return [], []

    now_ts = time.time() if now is None else float(now)
    cutoff = now_ts - _TRACK_MAX_AGE_S
    tracks: list[dict[str, Any]] = []
    meta_updates: list[dict[str, Any]] = []

    messages = [el for el in root.iter() if _local_tag(el.tag) == "fltdMessage"]
    if not messages and _local_tag(root.tag) == "fltdMessage":
        messages = [root]

    for msg_el in messages:
        acid = str(msg_el.attrib.get("acid") or "").strip().upper()
        flight_ref = str(msg_el.attrib.get("flightRef") or "").strip()
        dep_arpt = str(msg_el.attrib.get("depArpt") or "").strip().upper()
        arr_arpt = str(msg_el.attrib.get("arrArpt") or "").strip().upper()
        facility = str(msg_el.attrib.get("sourceFacility") or "").strip().upper()
        src_ts_raw = str(msg_el.attrib.get("sourceTimeStamp") or "").strip()

        model = ""
        user_cat = ""
        track_node = None

        for el in msg_el.iter():
            tag = _local_tag(el.tag)
            if tag == "aircraftId" and not acid and el.text:
                acid = el.text.strip().upper()
            elif tag == "qualifiedAircraftId":
                if not user_cat:
                    user_cat = str(el.attrib.get("userCategory") or "").strip().upper()
            elif tag == "departurePoint" and not dep_arpt:
                for child in el:
                    if _local_tag(child.tag) == "airport" and child.text:
                        dep_arpt = child.text.strip().upper()
                        break
            elif tag == "arrivalPoint" and not arr_arpt:
                for child in el:
                    if _local_tag(child.tag) == "airport" and child.text:
                        arr_arpt = child.text.strip().upper()
                        break
            elif tag in ("aircraftModel", "aircraftSpecification") and not model and el.text:
                candidate = el.text.strip().upper()
                if 2 <= len(candidate) <= 6 and candidate.isalnum():
                    model = candidate
            elif tag == "trackInformation" and track_node is None:
                track_node = el

        if not acid:
            continue

        if dep_arpt or arr_arpt or model:
            meta_updates.append(
                {
                    "acid": acid,
                    "flight_ref": flight_ref,
                    "dep_arpt": dep_arpt,
                    "arr_arpt": arr_arpt,
                    "model": model,
                    "user_category": user_cat,
                    "ts": now_ts,
                }
            )

        # Only emit live aircraft positions from actual trackInformation subtrees
        # so FlightPlan / FlightModify / BoundaryCrossingUpdate / FlightCancel
        # route fixes can never overwrite or fabricate live positions.
        if track_node is None:
            continue

        speed_kt: float | None = None
        alt_ft: float | None = None
        pos_ts_raw = ""
        for el in track_node.iter():
            tag = _local_tag(el.tag)
            if tag == "speed" and speed_kt is None and el.text:
                val = _coerce_finite_float(el.text)
                if val is not None and 0.0 <= val <= 1200.0:
                    speed_kt = round(val, 1)
            elif tag in ("simpleAltitude", "altitude") and alt_ft is None and el.text:
                alt_ft = _parse_tfms_altitude_ft(el.text)
            elif tag == "timeAtPosition" and not pos_ts_raw and el.text:
                pos_ts_raw = el.text.strip()

        lat, lon = _extract_position_from_element(track_node)
        if not _valid_coords(lat, lon):
            continue

        pos_ts = _parse_iso_epoch(pos_ts_raw) or _parse_iso_epoch(src_ts_raw)
        if pos_ts is None or pos_ts < cutoff or pos_ts > now_ts + 300.0:
            continue

        tracks.append(
            {
                "acid": acid,
                "flight_ref": flight_ref,
                "dep_arpt": dep_arpt,
                "arr_arpt": arr_arpt,
                "model": model,
                "lat": lat,
                "lon": lon,
                "alt_ft": alt_ft,
                "gs": speed_kt,
                "pos_ts": pos_ts,
                "facility": facility,
                "user_category": user_cat,
            }
        )

    return tracks, meta_updates


def _prune_stores_locked(now: float) -> None:
    track_cutoff = now - _TRACK_MAX_AGE_S
    for key in [k for k, v in _tracks_by_callsign.items() if float(v.get("pos_ts", 0)) < track_cutoff]:
        del _tracks_by_callsign[key]
    if len(_tracks_by_callsign) > _MAX_TRACKS:
        oldest = sorted(_tracks_by_callsign.keys(), key=lambda k: float(_tracks_by_callsign[k].get("pos_ts", 0)))
        for key in oldest[: len(_tracks_by_callsign) - _MAX_TRACKS]:
            del _tracks_by_callsign[key]

    meta_cutoff = now - _META_MAX_AGE_S
    for key in [k for k, v in _meta_by_key.items() if float(v.get("ts", 0)) < meta_cutoff]:
        del _meta_by_key[key]
    if len(_meta_by_key) > _MAX_META:
        oldest_m = sorted(_meta_by_key.keys(), key=lambda k: float(_meta_by_key[k].get("ts", 0)))
        for key in oldest_m[: len(_meta_by_key) - _MAX_META]:
            del _meta_by_key[key]


def ingest_tfms_xml(xml_text: str, now: float | None = None) -> int:
    """Parse and merge a single TFMS XML payload into the in-memory oceanic track cache."""
    now_ts = time.time() if now is None else float(now)
    tracks, meta_updates = parse_tfms_xml(xml_text, now=now_ts)
    if not tracks and not meta_updates:
        return 0

    with _lock:
        for meta in meta_updates:
            key = meta["acid"]
            existing_m = _meta_by_key.get(key) or {}
            _meta_by_key[key] = {
                "dep_arpt": meta["dep_arpt"] or existing_m.get("dep_arpt", ""),
                "arr_arpt": meta["arr_arpt"] or existing_m.get("arr_arpt", ""),
                "model": meta["model"] or existing_m.get("model", ""),
                "user_category": meta["user_category"] or existing_m.get("user_category", ""),
                "ts": now_ts,
            }

        for trk in tracks:
            acid = trk["acid"]
            prev = _tracks_by_callsign.get(acid)
            if prev is not None and float(trk["pos_ts"]) < float(prev.get("pos_ts", 0)):
                continue

            meta = _meta_by_key.get(acid) or {}
            dep_arpt = trk["dep_arpt"] or meta.get("dep_arpt") or (prev.get("dep_arpt") if prev else "") or ""
            arr_arpt = trk["arr_arpt"] or meta.get("arr_arpt") or (prev.get("arr_arpt") if prev else "") or ""
            model = trk["model"] or meta.get("model") or (prev.get("model") if prev else "") or "Unknown"

            heading = float(prev.get("track", 0.0)) if prev else 0.0
            if prev is not None:
                dist = _haversine_nm(prev["lat"], prev["lon"], trk["lat"], trk["lon"])
                if dist >= _MIN_HEADING_STEP_NM:
                    heading = _initial_bearing(prev["lat"], prev["lon"], trk["lat"], trk["lon"])
            elif arr_arpt:
                arr_info = lookup_airport(arr_arpt)
                if arr_info:
                    heading = _initial_bearing(trk["lat"], trk["lon"], arr_info["lat"], arr_info["lon"])

            flight_ref = trk["flight_ref"] or (prev.get("flight_ref") if prev else "") or ""
            resolved_alt = (
                trk["alt_ft"]
                if trk["alt_ft"] is not None
                else (prev.get("alt_ft", 0.0) if prev else 0.0)
            )
            resolved_gs = (
                trk["gs"]
                if trk["gs"] is not None
                else (prev.get("gs") if prev else None)
            )
            _tracks_by_callsign[acid] = {
                "acid": acid,
                "flight_ref": flight_ref,
                "dep_arpt": dep_arpt,
                "arr_arpt": arr_arpt,
                "model": model,
                "lat": trk["lat"],
                "lon": trk["lon"],
                "alt_ft": resolved_alt,
                "gs": resolved_gs,
                "track": heading % 360.0,
                "pos_ts": trk["pos_ts"],
                "facility": trk["facility"],
            }

        _status["messages_received"] = int(_status.get("messages_received", 0)) + 1
        _status["tracks_parsed"] = int(_status.get("tracks_parsed", 0)) + len(tracks)
        _status["last_message_at"] = now_ts
        if int(_status["messages_received"]) % 250 == 0 or len(_tracks_by_callsign) > _MAX_TRACKS:
            _prune_stores_locked(now_ts)

    return len(tracks)


def get_recent_swim_tracks(max_age_s: int = _TRACK_MAX_AGE_S) -> list[dict[str, Any]]:
    """Return recent FAA SWIM TFMS aircraft tracks in raw flights.py format."""
    if not _swim_enabled():
        return []
    now = time.time()
    cutoff = now - max_age_s
    results: list[dict[str, Any]] = []
    with _lock:
        for acid, entry in _tracks_by_callsign.items():
            pos_ts = float(entry.get("pos_ts", 0))
            if pos_ts < cutoff or pos_ts > now + 300.0:
                continue
            lat = _coerce_finite_float(entry.get("lat"))
            lon = _coerce_finite_float(entry.get("lon"))
            if not _valid_coords(lat, lon):
                continue
            flight_ref = str(entry.get("flight_ref") or "").strip()
            synth_hex = f"swim-{flight_ref}" if flight_ref else f"swim-{acid.lower()}"
            reg = acid if _US_TAIL_RE.match(acid) else "N/A"
            results.append(
                {
                    "hex": synth_hex,
                    "flight": acid,
                    "r": reg,
                    "t": entry.get("model") or "Unknown",
                    "lat": lat,
                    "lon": lon,
                    "alt_baro": entry.get("alt_ft", 0.0),
                    "track": entry.get("track", 0.0),
                    "gs": entry.get("gs"),
                    "pos_ts": pos_ts,
                    "source": "FAA SWIM (TFMS)",
                    "supplemental_source": "FAA SWIM (TFMS)",
                    "swim_dep_arpt": entry.get("dep_arpt") or "",
                    "swim_arr_arpt": entry.get("arr_arpt") or "",
                    "swim_facility": entry.get("facility") or "",
                }
            )
    return results


def get_swim_status() -> dict[str, Any]:
    with _lock:
        return {
            "configured": is_swim_configured(),
            "connected": bool(_status.get("connected")),
            "tracks_cached": len(_tracks_by_callsign),
            "messages_received": int(_status.get("messages_received", 0)),
            "tracks_parsed": int(_status.get("tracks_parsed", 0)),
            "last_message_at": _status.get("last_message_at"),
            "last_error": _status.get("last_error"),
        }


def clear_swim_state() -> None:
    """Clear in-memory tracks/metadata (used by tests)."""
    with _lock:
        _tracks_by_callsign.clear()
        _meta_by_key.clear()
        _status.update(
            {
                "connected": False,
                "messages_received": 0,
                "tracks_parsed": 0,
                "last_message_at": None,
                "last_error": None,
            }
        )


def _swim_worker_loop(stop_event: threading.Event) -> None:
    try:
        import certifi
        from solace.messaging.config.transport_security_strategy import TLS
        from solace.messaging.messaging_service import MessagingService
        from solace.messaging.resources.queue import Queue
    except ImportError as exc:
        logger.warning(
            "FAA SWIM TFMS configured but solace-pubsubplus/certifi is not installed (%s); stream disabled",
            exc,
        )
        with _lock:
            _status["last_error"] = "solace-pubsubplus package not installed"
        return

    backoff_s = 5.0
    while not stop_event.is_set():
        if not is_swim_configured():
            break
        cfg = _get_swim_config()
        props = {
            "solace.messaging.transport.host": cfg["SWIM_JMS_URL"],
            "solace.messaging.service.vpn-name": cfg["SWIM_MESSAGE_VPN"],
            "solace.messaging.authentication.scheme.basic.username": cfg["SWIM_USERNAME"],
            "solace.messaging.authentication.scheme.basic.password": cfg["SWIM_PASSWORD"],
        }
        svc = None
        rx = None
        try:
            tls = TLS.create().with_certificate_validation(
                ignore_expiration=False,
                validate_server_name=True,
                trust_store_file_path=str(Path(certifi.where()).parent),
            )
            svc = (
                MessagingService.builder()
                .from_properties(props)
                .with_transport_security_strategy(tls)
                .build()
            )
            svc.connect()
            if stop_event.is_set():
                break
            queue = Queue.durable_exclusive_queue(cfg["SWIM_QUEUE_NAME"])
            rx = svc.create_persistent_message_receiver_builder().build(queue)
            rx.start()

            backoff_s = 5.0
            with _lock:
                _status["connected"] = True
                _status["last_error"] = None
            logger.info("FAA SWIM TFMS Solace stream connected (strict TLS).")

            while not stop_event.is_set():
                msg = rx.receive_message(timeout=2000)
                if msg is None:
                    continue
                try:
                    raw = msg.get_payload_as_string()
                    if raw is None:
                        payload_bytes = msg.get_payload_as_bytes()
                        raw = payload_bytes.decode("utf-8", errors="ignore") if payload_bytes else ""
                    if raw:
                        ingest_tfms_xml(raw)
                finally:
                    try:
                        rx.ack(msg)
                    except Exception:
                        pass
        except Exception as exc:
            if stop_event.is_set():
                break
            safe_err = _redact_swim_secrets(f"{type(exc).__name__}: {exc}")
            with _lock:
                _status["connected"] = False
                _status["last_error"] = safe_err
            lower_err = safe_err.lower()
            is_auth_err = any(t in lower_err for t in ("auth", "unauthorized", "permission", "forbidden"))
            sleep_s = 300.0 if is_auth_err else backoff_s
            logger.warning("FAA SWIM TFMS stream disconnected (%s); retrying in %ds", safe_err, int(sleep_s))
            backoff_s = min(backoff_s * 2.0, 300.0)
            stop_event.wait(timeout=sleep_s)
        finally:
            with _lock:
                _status["connected"] = False
            if rx is not None:
                try:
                    rx.terminate()
                except Exception:
                    pass
            if svc is not None:
                try:
                    svc.disconnect()
                except Exception:
                    pass


def _start_swim_stream_locked() -> bool:
    global _worker_thread, _worker_stop_event
    if not is_swim_configured():
        return False
    if _worker_thread is not None and _worker_thread.is_alive():
        return True
    stop_event = threading.Event()
    _worker_stop_event = stop_event
    _worker_thread = threading.Thread(
        target=_swim_worker_loop,
        args=(stop_event,),
        daemon=True,
        name="swim-tfms-stream",
    )
    _worker_thread.start()
    return True


def _stop_swim_stream_locked(timeout: float = 5.0) -> None:
    global _worker_thread, _worker_stop_event
    if _worker_stop_event is not None:
        _worker_stop_event.set()
        _worker_stop_event = None
    t = _worker_thread
    _worker_thread = None
    if t is not None and t.is_alive():
        t.join(timeout=timeout)


def start_swim_stream() -> bool:
    """Start the background FAA SWIM TFMS consumer thread if configured."""
    with _lifecycle_lock:
        return _start_swim_stream_locked()


def stop_swim_stream(timeout: float = 5.0) -> None:
    """Stop the background FAA SWIM TFMS consumer thread cleanly."""
    with _lifecycle_lock:
        _stop_swim_stream_locked(timeout=timeout)


def restart_swim_stream(timeout: float = 5.0) -> bool:
    """Atomically stop any prior worker (with its own immutable stop event) and start a fresh one."""
    with _lifecycle_lock:
        _stop_swim_stream_locked(timeout=timeout)
        return _start_swim_stream_locked()

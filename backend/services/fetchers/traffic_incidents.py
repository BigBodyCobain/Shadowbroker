"""Road incidents, closures and work zones from free, keyless agency feeds.

Every source here is a documented public feed that needs no key or account:

- US state DOT work zones in the federal WZDx format (listed in the USDOT
  WZDx feed registry, data.transportation.gov dataset 69qe-yiui).
- Caltrans lane closures (cwwp2.dot.ca.gov LCS), one file per district.
- Transport for London road disruptions (api.tfl.gov.uk).
- The Dutch national road data portal NDW (opendata.ndw.nu): safety alerts
  (crashes, stopped vehicles) and the current closures picture.

Each is normalised to one small record:
    {id, source, type, description, road, severity, closure, start, end, lat, lon}

Bandwidth: the US work-zone and Caltrans files are large and change slowly,
so they are fetched at most every 30 minutes and with If-None-Match /
If-Modified-Since, so an unchanged feed costs a few hundred bytes. The
London feed and the Dutch safety alerts are small and are refreshed every
cycle; the Dutch closures picture every 15 minutes.

SHADOWBROKER_TRAFFIC_FEEDS turns sources off: a comma list of the source
names below to keep (default: all).
"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, Iterable, List, Optional

from services.fetchers._store import _data_lock, _mark_fresh, latest_data
from services.network_utils import fetch_with_curl

logger = logging.getLogger(__name__)

# name -> URL. Only feeds marked keyless in the USDOT registry whose URL
# carries no embedded token, and that answered with real data when added.
WZDX_FEEDS: Dict[str, str] = {
    "wzdx-wa": "https://wzdx.wsdot.wa.gov/api/v4/WorkZoneFeed",
    "wzdx-mn": "https://mn.carsprogram.org/carsapi_v1/api/wzdx",
    "wzdx-md": "https://filter.ritis.org/wzdx_v4.1/mdot.geojson",
    "wzdx-nh-vt-me": "https://api.dx.ne-compass.com/wzdx-latest/",
    "wzdx-fl": "https://api.depot.fdot.gov/wzdx-latest",
    "wzdx-ky": "https://storage.googleapis.com/kytc-its-2020-openrecords/public/feeds/WZDx/kytc_wzdx_v4.1.geojson",
    "wzdx-wi": "https://511wi.gov/api/wzdx",
    "wzdx-az": "https://az511.com/api/wzdx",
}
CALTRANS_DISTRICTS = range(1, 13)
CALTRANS_URL = "https://cwwp2.dot.ca.gov/data/d{n}/lcs/lcsStatusD{n:02d}.json"
TFL_URL = "https://api.tfl.gov.uk/Road/all/Disruption?stripContent=true"
NDW_SAFETY_URL = "https://opendata.ndw.nu/veiligheidsgerelateerde_informatie_srti.xml.gz"
NDW_CURRENT_URL = "https://opendata.ndw.nu/actueel_beeld.xml.gz"

SLOW_REFRESH_S = 30 * 60
MAX_PER_SOURCE = 2500
MAX_TOTAL = 9000
MAX_TEXT = 160
LOOKAHEAD = timedelta(hours=24)  # planned work starting later than this is left out

ATTRIBUTION = {
    "wzdx": "US state DOT work zones (WZDx)",
    "caltrans": "Caltrans lane closures",
    "tfl": "Powered by TfL Open Data",
    "ndw": "NDW (Netherlands) open data",
}

# ── Small helpers ─────────────────────────────────────────────────────────


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_time(value: Any) -> Optional[datetime]:
    if value in (None, ""):
        return None
    try:
        if isinstance(value, (int, float)) or (isinstance(value, str) and value.isdigit()):
            return datetime.fromtimestamp(int(value), tz=timezone.utc)
        text = str(value).strip().replace("Z", "+00:00")
        # DATEX times carry nanoseconds; fromisoformat takes at most microseconds
        if "." in text:
            head, _, tail = text.partition(".")
            digits = "".join(ch for ch in tail if ch.isdigit())
            zone = tail[len(digits):]
            text = f"{head}.{digits[:6]}{zone}"
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (ValueError, OverflowError, OSError):
        return None


def _iso(dt: Optional[datetime]) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if dt else ""


def _clip(text: Any, limit: int = MAX_TEXT) -> str:
    s = " ".join(str(text or "").split())
    return s if len(s) <= limit else s[: limit - 1].rstrip() + "…"


def _valid(lat: Any, lon: Any) -> Optional[tuple]:
    try:
        la, lo = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if not (-90 <= la <= 90 and -180 <= lo <= 180) or (la == 0 and lo == 0):
        return None
    return round(la, 5), round(lo, 5)


def _current(start: Optional[datetime], end: Optional[datetime], now: datetime) -> bool:
    if end and end < now:
        return False
    if start and start > now + LOOKAHEAD:
        return False
    return True


def _middle(coords: List[Any]) -> Optional[tuple]:
    """The middle vertex of a [lon, lat] line, or the point itself."""
    if not coords:
        return None
    if isinstance(coords[0], (int, float)):
        return _valid(coords[1], coords[0]) if len(coords) >= 2 else None
    flat = [c for c in coords if isinstance(c, (list, tuple)) and len(c) >= 2 and isinstance(c[0], (int, float))]
    if not flat and isinstance(coords[0], (list, tuple)):
        flat = [c for part in coords for c in (part or []) if isinstance(c, (list, tuple)) and len(c) >= 2]
    if not flat:
        return None
    mid = flat[len(flat) // 2]
    return _valid(mid[1], mid[0])


def _short_id(raw: Any) -> str:
    """'source:long-agency-id' -> 'source:1a2b3c4d5e6f' (keeps the public file small)."""
    text = str(raw or "")
    source, _, rest = text.partition(":")
    if len(rest) <= 16:
        return text
    return f"{source}:{hashlib.sha1(rest.encode('utf-8')).hexdigest()[:12]}"


def _record(**kw: Any) -> Dict[str, Any]:
    return {
        "id": _short_id(kw.get("id")),
        "source": kw.get("source", ""),
        "type": kw.get("type") or "incident",
        "description": _clip(kw.get("description")),
        "road": _clip(kw.get("road"), 80),
        "severity": kw.get("severity") or "",
        "closure": bool(kw.get("closure")),
        "start": _iso(kw.get("start")),
        "end": _iso(kw.get("end")),
        "lat": kw["lat"],
        "lon": kw["lon"],
    }


# ── Parsers (pure: payload in, records out) ───────────────────────────────


def parse_wzdx(payload: Dict[str, Any], source: str, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    now = now or _now()
    out: List[Dict[str, Any]] = []
    for feat in (payload or {}).get("features") or []:
        if not isinstance(feat, dict):
            continue
        props = feat.get("properties") or {}
        core = props.get("core_details") or props  # v3 feeds keep the fields at the top
        start = _parse_time(props.get("start_date"))
        end = _parse_time(props.get("end_date"))
        if not _current(start, end, now):
            continue
        pt = _middle(((feat.get("geometry") or {}).get("coordinates")) or [])
        if not pt:
            continue
        impact = str(props.get("vehicle_impact") or "")
        event = str(core.get("event_type") or "work-zone")
        roads = core.get("road_names") or []
        road = ", ".join(str(r) for r in roads[:2]) if isinstance(roads, list) else str(roads)
        description = core.get("description") or f"{event.replace('-', ' ').title()} on {road or 'the road'}"
        out.append(
            _record(
                id=f"{source}:{feat.get('id') or core.get('name') or len(out)}",
                source=source,
                type="detour" if event == "detour" else "work zone",
                description=description,
                road=road,
                severity=impact.replace("-", " "),
                closure=impact == "all-lanes-closed",
                start=start,
                end=end,
                lat=pt[0],
                lon=pt[1],
            )
        )
    return out


def parse_caltrans(payload: Dict[str, Any], now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    now = now or _now()
    out: List[Dict[str, Any]] = []
    for row in (payload or {}).get("data") or []:
        lcs = (row or {}).get("lcs") or {}
        loc = lcs.get("location") or {}
        begin, finish = loc.get("begin") or {}, loc.get("end") or {}
        closure = lcs.get("closure") or {}
        ts = closure.get("closureTimestamp") or {}
        # code1022 marks a closure that was cancelled
        if str((closure.get("code1022") or {}).get("isCode1022", "")).lower() == "true":
            continue
        start = _parse_time(ts.get("closureStartEpoch"))
        end = None if str(ts.get("isClosureEndIndefinite", "")).lower() == "true" else _parse_time(ts.get("closureEndEpoch"))
        if not _current(start, end, now):
            continue
        a = _valid(begin.get("beginLatitude"), begin.get("beginLongitude"))
        b = _valid(finish.get("endLatitude"), finish.get("endLongitude"))
        pt = (round((a[0] + b[0]) / 2, 5), round((a[1] + b[1]) / 2, 5)) if a and b else (a or b)
        if not pt:
            continue
        kind = str(closure.get("typeOfClosure") or "Lane")
        route = begin.get("beginRoute") or ""
        lanes = closure.get("lanesClosed") or ""
        total = closure.get("totalExistingLanes") or ""
        where = " to ".join(x for x in (begin.get("beginLocationName"), finish.get("endLocationName")) if x)
        text = f"{kind} closure"
        if str(lanes).strip().lower() == "all":
            text += " (all lanes)"
        elif lanes:
            text += f" (lanes {lanes} of {total})" if total else f" (lanes {lanes})"
        if closure.get("typeOfWork"):
            text += f" for {str(closure['typeOfWork']).lower()}"
        if where:
            text += f", {where}"
        out.append(
            _record(
                id=f"caltrans:{lcs.get('index') or len(out)}",
                source="caltrans",
                type="closure" if kind.lower() == "full" else "lane closure",
                description=text,
                road=f"{route} {loc.get('travelFlowDirection') or ''}".strip(),
                severity="full closure" if kind.lower() == "full" else "",
                closure=kind.lower() == "full",
                start=start,
                end=end,
                lat=pt[0],
                lon=pt[1],
            )
        )
    return out


def parse_tfl(payload: List[Dict[str, Any]], now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    now = now or _now()
    out: List[Dict[str, Any]] = []
    for item in payload or []:
        if not isinstance(item, dict):
            continue
        start = _parse_time(item.get("startDateTime"))
        end = _parse_time(item.get("endDateTime"))
        if not _current(start, end, now):
            continue
        pt = None
        geo = (item.get("geography") or {}).get("coordinates")
        if isinstance(geo, list) and len(geo) >= 2:
            pt = _valid(geo[1], geo[0])
        if not pt and isinstance(item.get("point"), str):
            try:
                lon, lat = json.loads(item["point"])[:2]
                pt = _valid(lat, lon)
            except (ValueError, TypeError):
                pt = None
        if not pt:
            continue
        category = str(item.get("category") or "")
        closed = bool(item.get("hasClosures")) or any(
            str((s or {}).get("closure", "")).lower() == "closed" for s in item.get("streets") or []
        )
        out.append(
            _record(
                id=f"tfl:{item.get('id') or len(out)}",
                source="tfl",
                type=(item.get("subCategory") or category or "disruption").lower(),
                description=item.get("comments") or item.get("currentUpdate") or category,
                road=item.get("location") or "",
                severity=str(item.get("severity") or "").lower(),
                closure=closed,
                start=start,
                end=end,
                lat=pt[0],
                lon=pt[1],
            )
        )
    return out


def _words(code: str) -> str:
    """'carriagewayClosures' -> 'carriageway closures'."""
    out = []
    for ch in str(code or ""):
        if ch.isupper() and out:
            out.append(" ")
        out.append(ch.lower())
    return "".join(out).strip()


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


_NDW_TYPES = {
    "Accident": "crash",
    "VehicleObstruction": "stopped vehicle",
    "GeneralObstruction": "obstruction",
    "AnimalPresenceObstruction": "animal on road",
    "RoadOrCarriagewayOrLaneManagement": "closure",
    "SpeedManagement": "speed limit",
    "ReroutingManagement": "detour",
    "MaintenanceWorks": "road works",
    "ConstructionWorks": "road works",
    "AbnormalTraffic": "congestion",
    "PoorEnvironmentConditions": "weather",
    "GeneralNetworkManagement": "traffic management",
}


def parse_ndw(xml_bytes: bytes, source: str, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """DATEX II v3 situation records -> records (namespace-agnostic)."""
    import defusedxml.ElementTree as ET

    now = now or _now()
    if xml_bytes[:2] == b"\x1f\x8b":
        xml_bytes = gzip.decompress(xml_bytes)
    out: List[Dict[str, Any]] = []
    for _event, elem in ET.iterparse(io.BytesIO(xml_bytes), events=("end",)):
        if _local(elem.tag) != "situation":
            continue
        severity = ""
        for child in elem:
            if _local(child.tag) == "overallSeverity":
                severity = (child.text or "").strip()
        for rec in elem:
            if _local(rec.tag) != "situationRecord":
                continue
            xtype = ""
            for k, v in rec.attrib.items():
                if _local(k) == "type":
                    xtype = v.split(":")[-1]
            lat = lon = None
            pos = None
            start = end = None
            cause = mgmt = comment = road = ""
            for node in rec.iter():
                name = _local(node.tag)
                text = (node.text or "").strip()
                if name == "latitude" and lat is None:
                    lat = text
                elif name == "longitude" and lon is None:
                    lon = text
                elif name == "posList" and pos is None:
                    pos = text
                elif name == "overallStartTime":
                    start = _parse_time(text)
                elif name == "overallEndTime":
                    end = _parse_time(text)
                elif name == "causeType":
                    cause = text
                elif name == "roadOrCarriagewayOrLaneManagementType":
                    mgmt = text
                elif name == "generalPublicComment":
                    comment = " ".join(t.strip() for t in node.itertext() if t.strip())
                elif name in ("roadName", "roadNumber") and not road:
                    road = " ".join(t.strip() for t in node.itertext() if t.strip())
            pt = _valid(lat, lon) if lat is not None else None
            if not pt and pos:
                nums = pos.split()
                pairs = [(nums[i], nums[i + 1]) for i in range(0, len(nums) - 1, 2)]
                if pairs:
                    pt = _valid(*pairs[len(pairs) // 2])  # posList is "lat lon lat lon ..."
            if not pt or not _current(start, end, now):
                continue
            kind = _NDW_TYPES.get(xtype) or _words(xtype) or "incident"
            closed = "Closure" in mgmt or mgmt in ("roadClosed", "carriagewayClosures")
            detail = comment or " ".join(
                x for x in (kind, f"({_words(mgmt)})" if mgmt else "", f"due to {_words(cause)}" if cause else "") if x
            )
            out.append(
                _record(
                    id=f"{source}:{rec.attrib.get('id') or len(out)}",
                    source=source,
                    type=kind,
                    description=detail,
                    road=road,
                    severity="" if severity == "unknown" else severity,
                    closure=closed,
                    start=start,
                    end=end,
                    lat=pt[0],
                    lon=pt[1],
                )
            )
        elem.clear()
    return out


# ── Fetching ──────────────────────────────────────────────────────────────

_cache_lock = threading.Lock()
_validators: Dict[str, Dict[str, str]] = {}  # url -> {"etag", "modified"}
_last_records: Dict[str, List[Dict[str, Any]]] = {}  # source name -> last good records
_last_fetch: Dict[str, float] = {}


def _get(url: str, timeout: int = 30):
    """GET with the stored validators; returns (status, response)."""
    headers = {"Accept": "application/json, application/xml;q=0.9, */*;q=0.5"}
    with _cache_lock:
        v = dict(_validators.get(url) or {})
    if v.get("etag"):
        headers["If-None-Match"] = v["etag"]
    if v.get("modified"):
        headers["If-Modified-Since"] = v["modified"]
    res = fetch_with_curl(url, timeout=timeout, headers=headers, follow_redirects=True)
    hdrs = getattr(res, "headers", None) or {}
    if res.status_code == 200 and hdrs:
        with _cache_lock:
            _validators[url] = {"etag": hdrs.get("ETag", ""), "modified": hdrs.get("Last-Modified", "")}
    return res.status_code, res


def _enabled_sources() -> Optional[set]:
    raw = os.environ.get("SHADOWBROKER_TRAFFIC_FEEDS", "").strip()
    return {s.strip() for s in raw.split(",") if s.strip()} or None


def _refresh(name: str, url: str, parse: Callable[[Any], List[Dict[str, Any]]], kind: str, every_s: float) -> None:
    """Fetch one source if it is due; keep its last good records on failure."""
    if time.time() - _last_fetch.get(name, 0) < every_s:
        return
    _last_fetch[name] = time.time()
    try:
        status, res = _get(url)
        if status == 304:
            return
        if status != 200:
            logger.info("traffic incidents: %s returned HTTP %s", name, status)
            return
        payload = res.content if kind == "bytes" else res.json()
        records = parse(payload)[:MAX_PER_SOURCE]
        with _cache_lock:
            _last_records[name] = records
    except Exception as exc:  # one bad feed must not stop the others
        logger.warning("traffic incidents: %s failed: %s", name, exc)


def _sources() -> Iterable[tuple]:
    for name, url in WZDX_FEEDS.items():
        yield name, url, (lambda p, n=name: parse_wzdx(p, n)), "json", SLOW_REFRESH_S
    for n in CALTRANS_DISTRICTS:
        yield f"caltrans-d{n}", CALTRANS_URL.format(n=n), parse_caltrans, "json", SLOW_REFRESH_S
    yield "tfl", TFL_URL, parse_tfl, "json", 0
    yield "ndw-safety", NDW_SAFETY_URL, (lambda b: parse_ndw(b, "ndw")), "bytes", 0
    # the current picture (~330 KB) repeats the safety alerts and adds closures
    yield "ndw-current", NDW_CURRENT_URL, (lambda b: parse_ndw(b, "ndw")), "bytes", 15 * 60


def _family(name: str) -> str:
    return name.split("-")[0]


def fetch_traffic_incidents(force: bool = False) -> None:
    """Refresh every due source and publish the merged list."""
    from services.fetchers._store import is_any_active

    if not force and not is_any_active("traffic_incidents") and not _route_wanted():
        return
    keep = _enabled_sources()
    for name, url, parse, kind, every in _sources():
        if keep and name not in keep and _family(name) not in keep:
            continue
        _refresh(name, url, parse, kind, every)

    now = _now()
    seen: set = set()
    merged: List[Dict[str, Any]] = []
    with _cache_lock:
        groups = list(_last_records.items())
    for name, records in groups:
        if keep and name not in keep and _family(name) not in keep:
            continue
        for r in records:
            if r["id"] in seen or not _current(_parse_time(r["start"]), _parse_time(r["end"]), now):
                continue
            seen.add(r["id"])
            merged.append(r)
    # crashes and full closures first, so the cap never drops them
    merged.sort(key=lambda r: (not r["closure"], r["type"] not in ("crash", "stopped vehicle", "obstruction")))
    merged = merged[:MAX_TOTAL]
    with _data_lock:
        latest_data["traffic_incidents"] = merged
    _mark_fresh("traffic_incidents")
    logger.info("traffic incidents: %d records from %d sources", len(merged), len(groups))


# Route reports need incidents even when the map layer is off: a request
# marks them wanted for an hour, and the scheduled job then keeps them fresh.
_route_wanted_at = 0.0
_kick_lock = threading.Lock()
_kick_running = False


def _route_wanted() -> bool:
    return time.time() - _route_wanted_at < 3600


def want_for_route() -> bool:
    """Mark incidents wanted; start a first fetch in the background if none ran.

    Returns True when incident data is already loaded.
    """
    global _route_wanted_at, _kick_running
    _route_wanted_at = time.time()
    with _data_lock:
        loaded = "traffic_incidents" in latest_data and bool(_last_fetch)
    if loaded:
        return True
    with _kick_lock:
        if _kick_running:
            return False
        _kick_running = True

    def _run():
        global _kick_running
        try:
            fetch_traffic_incidents(force=True)
        finally:
            _kick_running = False

    threading.Thread(target=_run, name="traffic-incidents-first", daemon=True).start()
    return False

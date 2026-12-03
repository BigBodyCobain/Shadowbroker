"""Route and traffic report: directions plus what is happening along the way.

Given a start and a destination, this builds an old-school driving report:

* turn-by-turn directions, distance and drive time from a public routing
  engine (Valhalla by default, OSRM as a fallback; no key needed),
* traffic incidents and closures near the route, from the
  ``traffic_incidents`` layer,
* a handful of public traffic cameras spread along the route, from the
  ``cctv`` layer, so a person or an AI agent can look at the actual roads,
* live traffic speeds along the route, only when the operator has set their
  own ``TOMTOM_API_KEY`` (TomTom's free tier allows a few thousand calls a
  day; without a key this part is simply left out).

The geometry helpers at the top are pure functions so they can be tested
without the network. The public viewer has a TypeScript twin of them in
``frontend/src/lib/routeReport.ts``; keep the two in step.
"""

from __future__ import annotations

import math
import os
import re
import threading
import time
from collections.abc import Callable, Iterable, Sequence
from typing import Any
from urllib.parse import quote, urlencode

# ---------------------------------------------------------------------------
# Settings. Each public service can be swapped for your own server.
# ---------------------------------------------------------------------------

DEFAULT_GEOCODER_URL = "https://photon.komoot.io/api/"
DEFAULT_VALHALLA_URL = "https://valhalla1.openstreetmap.de/route"
DEFAULT_OSRM_URL = "https://router.project-osrm.org/route/v1/driving"
TOMTOM_FLOW_URL = "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json"

CAMERA_RADIUS_KM = 0.6
INCIDENT_RADIUS_KM = 0.4
MAX_CAMERAS = 8
MAX_INCIDENTS = 40
MAX_FLOW_SAMPLES = 8
MAX_STEPS = 200
MAX_ROUTE_KM = 3000.0
GEOMETRY_POINTS = 400

_LATLON_RE = re.compile(r"^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$")


def geocoder_url() -> str:
    return os.environ.get("SHADOWBROKER_GEOCODER_URL", "").strip() or DEFAULT_GEOCODER_URL


def valhalla_url() -> str:
    return os.environ.get("SHADOWBROKER_VALHALLA_URL", "").strip() or DEFAULT_VALHALLA_URL


def osrm_url() -> str:
    return os.environ.get("SHADOWBROKER_OSRM_URL", "").strip() or DEFAULT_OSRM_URL


def tomtom_key() -> str:
    return os.environ.get("TOMTOM_API_KEY", "").strip()


class RouteReportError(ValueError):
    """A problem the caller should see (bad place name, no route, ...)."""


# ---------------------------------------------------------------------------
# Geometry (pure)
# ---------------------------------------------------------------------------

_EARTH_KM = 6371.0088


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * _EARTH_KM * math.asin(min(1.0, math.sqrt(a)))


def decode_polyline(encoded: str, precision: int = 6) -> list[tuple[float, float]]:
    """Decode a Google-style encoded polyline into [(lat, lon), ...]."""
    factor = 10**precision
    coords: list[tuple[float, float]] = []
    index = lat = lon = 0
    length = len(encoded)
    while index < length:
        deltas = []
        for _ in range(2):
            shift = result = 0
            while True:
                if index >= length:
                    raise ValueError("truncated polyline")
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            deltas.append(~(result >> 1) if result & 1 else result >> 1)
        lat += deltas[0]
        lon += deltas[1]
        coords.append((lat / factor, lon / factor))
    return coords


def cumulative_km(line: Sequence[tuple[float, float]]) -> list[float]:
    out = [0.0]
    for (a_lat, a_lon), (b_lat, b_lon) in zip(line, line[1:]):
        out.append(out[-1] + haversine_km(a_lat, a_lon, b_lat, b_lon))
    return out


def _point_segment(
    lat: float, lon: float, a: tuple[float, float], b: tuple[float, float]
) -> tuple[float, float]:
    """Distance in km from a point to segment a-b, and how far along a-b (0..1)."""
    kx = 111.320 * math.cos(math.radians(lat))
    ky = 110.574
    ax, ay = (a[1] - lon) * kx, (a[0] - lat) * ky
    bx, by = (b[1] - lon) * kx, (b[0] - lat) * ky
    dx, dy = bx - ax, by - ay
    seg2 = dx * dx + dy * dy
    t = 0.0 if seg2 == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / seg2))
    px, py = ax + t * dx, ay + t * dy
    return math.hypot(px, py), t


class RouteIndex:
    """Finds things near a route line quickly, using a coarse grid of segments."""

    def __init__(self, line: Sequence[tuple[float, float]], cell_deg: float = 0.05):
        if len(line) < 2:
            raise ValueError("a route needs at least two points")
        self.line = list(line)
        self.along = cumulative_km(self.line)
        self.length_km = self.along[-1]
        self.cell = cell_deg
        self.grid: dict[tuple[int, int], list[int]] = {}
        lats = [p[0] for p in self.line]
        lons = [p[1] for p in self.line]
        self.bbox = (min(lats), min(lons), max(lats), max(lons))
        for i, (a, b) in enumerate(zip(self.line, self.line[1:])):
            r0, r1 = sorted((int(math.floor(a[0] / cell_deg)), int(math.floor(b[0] / cell_deg))))
            c0, c1 = sorted((int(math.floor(a[1] / cell_deg)), int(math.floor(b[1] / cell_deg))))
            for r in range(r0, r1 + 1):
                for c in range(c0, c1 + 1):
                    self.grid.setdefault((r, c), []).append(i)

    def locate(self, lat: float, lon: float, radius_km: float) -> tuple[float, float] | None:
        """(distance_km, km_along_route) of the nearest point, if within radius_km."""
        pad = radius_km / 111.0 + 1e-9
        s, w, n, e = self.bbox
        if lat < s - pad or lat > n + pad:
            return None
        lon_pad = pad / max(0.05, math.cos(math.radians(lat)))
        if lon < w - lon_pad or lon > e + lon_pad:
            return None
        reach_r = int(math.ceil(pad / self.cell))
        reach_c = int(math.ceil(lon_pad / self.cell))
        r0, c0 = int(math.floor(lat / self.cell)), int(math.floor(lon / self.cell))
        seen: set[int] = set()
        best: tuple[float, float] | None = None
        for r in range(r0 - reach_r, r0 + reach_r + 1):
            for c in range(c0 - reach_c, c0 + reach_c + 1):
                for i in self.grid.get((r, c), ()):
                    if i in seen:
                        continue
                    seen.add(i)
                    d, t = _point_segment(lat, lon, self.line[i], self.line[i + 1])
                    if d <= radius_km and (best is None or d < best[0]):
                        seg_km = self.along[i + 1] - self.along[i]
                        best = (d, self.along[i] + t * seg_km)
        return best

    def point_at(self, km: float) -> tuple[float, float]:
        km = max(0.0, min(self.length_km, km))
        for i in range(1, len(self.along)):
            if self.along[i] >= km:
                seg = self.along[i] - self.along[i - 1]
                t = 0.0 if seg == 0 else (km - self.along[i - 1]) / seg
                a, b = self.line[i - 1], self.line[i]
                return (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
        return self.line[-1]


def _coord(item: dict[str, Any]) -> tuple[float, float] | None:
    lat = item.get("lat", item.get("latitude"))
    lon = item.get("lon", item.get("lng", item.get("longitude")))
    try:
        lat_f, lon_f = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat_f <= 90 and -180 <= lon_f <= 180):
        return None
    return lat_f, lon_f


def items_near_route(
    index: RouteIndex, items: Iterable[dict[str, Any]], radius_km: float
) -> list[dict[str, Any]]:
    """Items within radius_km of the route, sorted by how far along it they are."""
    found = []
    for item in items:
        if not isinstance(item, dict):
            continue
        c = _coord(item)
        if c is None:
            continue
        hit = index.locate(c[0], c[1], radius_km)
        if hit is None:
            continue
        found.append({**item, "off_route_km": round(hit[0], 3), "along_km": round(hit[1], 2)})
    found.sort(key=lambda it: it["along_km"])
    return found


def spread_along(items: Sequence[dict[str, Any]], length_km: float, limit: int) -> list[dict[str, Any]]:
    """Pick up to `limit` items spread evenly along the route (items sorted by along_km)."""
    if limit <= 0 or not items:
        return []
    if len(items) <= limit:
        return list(items)
    picked: list[dict[str, Any]] = []
    used: set[int] = set()
    for k in range(limit):
        target = (k + 0.5) * length_km / limit
        best_i = min(
            (i for i in range(len(items)) if i not in used),
            key=lambda i: abs(items[i]["along_km"] - target),
        )
        used.add(best_i)
        picked.append(items[best_i])
    picked.sort(key=lambda it: it["along_km"])
    return picked


def thin_line(line: Sequence[tuple[float, float]], max_points: int) -> list[tuple[float, float]]:
    if len(line) <= max_points:
        return list(line)
    step = (len(line) - 1) / (max_points - 1)
    return [line[round(i * step)] for i in range(max_points)]


# ---------------------------------------------------------------------------
# Talking to the public services (network)
# ---------------------------------------------------------------------------

Fetch = Callable[..., Any]


def _default_fetch(url: str, method: str = "GET", json_data: Any = None, timeout: int = 20):
    from services.network_utils import fetch_with_curl

    return fetch_with_curl(url, method=method, json_data=json_data, timeout=timeout)


def parse_latlon(text: str) -> tuple[float, float] | None:
    m = _LATLON_RE.match(text or "")
    if not m:
        return None
    lat, lon = float(m.group(1)), float(m.group(2))
    if -90 <= lat <= 90 and -180 <= lon <= 180:
        return lat, lon
    return None


def geocode(text: str, fetch: Fetch = _default_fetch) -> dict[str, Any]:
    """Turn a place name (or 'lat,lon') into {name, lat, lon}."""
    text = (text or "").strip()
    if not text:
        raise RouteReportError("a start and a destination are both needed")
    if len(text) > 200:
        raise RouteReportError("place name is too long")
    direct = parse_latlon(text)
    if direct:
        return {"name": f"{direct[0]:.5f}, {direct[1]:.5f}", "lat": direct[0], "lon": direct[1]}
    url = f"{geocoder_url()}?{urlencode({'q': text, 'limit': 1, 'lang': 'en'})}"
    res = fetch(url, timeout=15)
    if getattr(res, "status_code", 0) != 200:
        raise RouteReportError(f"could not look up '{text}' right now")
    feats = (res.json() or {}).get("features") or []
    if not feats:
        raise RouteReportError(f"no place found for '{text}'")
    props = feats[0].get("properties") or {}
    lon, lat = (feats[0].get("geometry") or {}).get("coordinates", [None, None])[:2]
    if lat is None or lon is None:
        raise RouteReportError(f"no place found for '{text}'")
    parts = [props.get("name"), props.get("city"), props.get("state"), props.get("country")]
    name = ", ".join(dict.fromkeys(p for p in parts if p)) or text
    return {"name": name, "lat": float(lat), "lon": float(lon)}


def _route_valhalla(a: dict, b: dict, fetch: Fetch) -> dict[str, Any]:
    body = {
        "locations": [{"lat": a["lat"], "lon": a["lon"]}, {"lat": b["lat"], "lon": b["lon"]}],
        "costing": "auto",
        "units": "kilometers",
        "directions_options": {"units": "kilometers", "language": "en-US"},
    }
    res = fetch(f"{valhalla_url()}?json={quote(_json_dumps(body))}", timeout=25)
    if getattr(res, "status_code", 0) != 200:
        raise RouteReportError("the routing service did not answer")
    trip = (res.json() or {}).get("trip") or {}
    legs = trip.get("legs") or []
    if not legs:
        raise RouteReportError("no driving route found between those places")
    line: list[tuple[float, float]] = []
    steps = []
    for leg in legs:
        pts = decode_polyline(leg.get("shape", ""), 6)
        line.extend(pts if not line else pts[1:])
        for m in leg.get("maneuvers") or []:
            steps.append(
                {
                    "instruction": str(m.get("instruction") or "").strip(),
                    "distance_km": round(float(m.get("length") or 0), 2),
                    "roads": [str(s) for s in (m.get("street_names") or [])][:3],
                }
            )
    summary = trip.get("summary") or {}
    return {
        "engine": "valhalla",
        "line": line,
        "distance_km": float(summary.get("length") or 0),
        "duration_min": float(summary.get("time") or 0) / 60.0,
        "steps": steps,
    }


def _route_osrm(a: dict, b: dict, fetch: Fetch) -> dict[str, Any]:
    url = (
        f"{osrm_url()}/{a['lon']:.6f},{a['lat']:.6f};{b['lon']:.6f},{b['lat']:.6f}"
        "?overview=full&geometries=polyline6&steps=true"
    )
    res = fetch(url, timeout=25)
    if getattr(res, "status_code", 0) != 200:
        raise RouteReportError("the routing service did not answer")
    data = res.json() or {}
    routes = data.get("routes") or []
    if data.get("code") != "Ok" or not routes:
        raise RouteReportError("no driving route found between those places")
    r = routes[0]
    steps = []
    for leg in r.get("legs") or []:
        for s in leg.get("steps") or []:
            man = s.get("maneuver") or {}
            kind = " ".join(x for x in (man.get("type"), man.get("modifier")) if x)
            road = s.get("name") or ""
            text = f"{kind.capitalize()} onto {road}" if road else kind.capitalize()
            steps.append({"instruction": text, "distance_km": round(float(s.get("distance") or 0) / 1000, 2), "roads": [road] if road else []})
    return {
        "engine": "osrm",
        "line": decode_polyline(r.get("geometry", ""), 6),
        "distance_km": float(r.get("distance") or 0) / 1000.0,
        "duration_min": float(r.get("duration") or 0) / 60.0,
        "steps": steps,
    }


def _json_dumps(obj: Any) -> str:
    import json

    return json.dumps(obj, separators=(",", ":"))


def find_route(a: dict, b: dict, fetch: Fetch = _default_fetch) -> dict[str, Any]:
    errors = []
    for engine in (_route_valhalla, _route_osrm):
        try:
            route = engine(a, b, fetch)
            if len(route["line"]) >= 2:
                return route
        except RouteReportError as exc:
            errors.append(str(exc))
        except Exception as exc:  # network trouble, bad JSON
            errors.append(f"{type(exc).__name__}")
    raise RouteReportError(errors[-1] if errors else "no driving route found")


def traffic_flow(index: RouteIndex, key: str, fetch: Fetch = _default_fetch) -> dict[str, Any]:
    """Live speeds at a few points along the route (TomTom, needs the operator's key)."""
    samples = []
    n = max(2, min(MAX_FLOW_SAMPLES, int(index.length_km // 15) + 2))
    for k in range(n):
        km = (k + 0.5) * index.length_km / n
        lat, lon = index.point_at(km)
        url = f"{TOMTOM_FLOW_URL}?{urlencode({'point': f'{lat:.5f},{lon:.5f}', 'unit': 'KMPH', 'key': key})}"
        try:
            res = fetch(url, timeout=12)
        except Exception:
            continue
        if getattr(res, "status_code", 0) != 200:
            continue
        seg = (res.json() or {}).get("flowSegmentData") or {}
        cur, free = seg.get("currentSpeed"), seg.get("freeFlowSpeed")
        if not isinstance(cur, (int, float)) or not isinstance(free, (int, float)) or free <= 0:
            continue
        samples.append(
            {
                "along_km": round(km, 1),
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "current_kmh": cur,
                "free_flow_kmh": free,
                "speed_ratio": round(cur / free, 2),
                "closed": bool(seg.get("roadClosure")),
            }
        )
    slow = [s for s in samples if s["closed"] or s["speed_ratio"] < 0.6]
    return {"available": bool(samples), "source": "TomTom", "samples": samples, "slow_points": len(slow)}


# ---------------------------------------------------------------------------
# The report
# ---------------------------------------------------------------------------


def _camera_view(cam: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": cam.get("id"),
        "name": cam.get("direction_facing") or cam.get("name") or cam.get("source_agency") or "Camera",
        "agency": cam.get("source_agency"),
        "lat": cam.get("lat"),
        "lon": cam.get("lon"),
        "media_url": cam.get("media_url"),
        "media_type": cam.get("media_type") or "image",
        "along_km": cam.get("along_km"),
        "off_route_km": cam.get("off_route_km"),
    }


def _incident_view(inc: dict[str, Any]) -> dict[str, Any]:
    keep = ("id", "rank", "type", "description", "road", "on_route", "severity", "closure", "start", "end", "source", "lat", "lon")
    out = {k: inc.get(k) for k in keep if inc.get(k) not in (None, "", False)}
    out["along_km"] = inc.get("along_km")
    out["off_route_km"] = inc.get("off_route_km")
    return out


def summarize(report: dict[str, Any]) -> str:
    """A short plain-text report, handy for agents and logs."""
    r = report["route"]
    lines = [
        f"{report['from']['name']} to {report['to']['name']}: "
        f"{r['distance_km']:.0f} km ({r['distance_mi']:.0f} mi), about {r['duration_min']:.0f} min without traffic."
    ]
    incs = report["incidents"]
    if incs:
        lines.append(f"{len(incs)} incident(s) or closure(s) near the route:")
        top = sorted(incs, key=lambda i: i.get("rank") or 999)[:8]
        for inc in sorted(top, key=lambda i: i["along_km"]):
            road = f" on {inc['road']}" if inc.get("road") else ""
            desc = str(inc.get("description") or inc.get("type") or "incident")[:140]
            lines.append(f"- at km {inc['along_km']:.0f}{road}: {desc}")
    else:
        lines.append("No reported incidents or closures near the route in the incident feeds.")
    flow = report.get("traffic") or {}
    if flow.get("available"):
        slow = [s for s in flow["samples"] if s["closed"] or s["speed_ratio"] < 0.6]
        if slow:
            lines.append(f"Live traffic: slow or closed at {len(slow)} of {len(flow['samples'])} sampled points.")
        else:
            lines.append(f"Live traffic: moving near normal speed at all {len(flow['samples'])} sampled points.")
    cams = report["cameras"]
    if cams["picked"]:
        lines.append(f"{cams['near_route']} public camera(s) along the route; {len(cams['picked'])} picked to check.")
    return "\n".join(lines)


_CRASH_TYPES = {"crash", "accident", "collision", "stopped vehicle", "obstruction", "animal on road"}
_NO_IMPACT = {"all lanes open", "no impact", "minimal"}


def _road_key(text: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(text or "").lower())


def pick_incidents(near: list[dict[str, Any]], steps: list[dict[str, Any]], limit: int = MAX_INCIDENTS) -> list[dict[str, Any]]:
    """The incidents that matter most for this trip, returned in route order.

    A city route passes many side streets, so each incident is scored: on a
    road the route drives (more if that road carries at least a tenth of the
    trip), crashes and blockages, full closures, and a stated severity count
    up; "all lanes open" counts down. Each kept incident gets ``rank``
    (1 = most important) and ``on_route``.
    """
    total = sum(float(s.get("distance_km") or 0) for s in steps) or 1.0
    road_km: dict[str, float] = {}
    for s in steps:
        for r in s.get("roads") or []:
            k = _road_key(r)
            if len(k) >= 2:
                road_km[k] = road_km.get(k, 0.0) + float(s.get("distance_km") or 0)

    def score(inc: dict[str, Any]) -> tuple[int, bool]:
        k = _road_key(inc.get("road"))
        share = max((km / total for r, km in road_km.items() if k and (r in k or (len(k) >= 3 and k in r))), default=-1.0)
        sev = str(inc.get("severity") or "").lower()
        points = 3 if share >= 0.1 else 2 if share >= 0 else 0
        points += 3 if str(inc.get("type") or "").lower() in _CRASH_TYPES else 0
        points += 2 if inc.get("closure") else 0
        points += 1 if sev and sev != "unknown" and sev not in _NO_IMPACT else 0
        points -= 1 if sev in _NO_IMPACT else 0
        return points, share >= 0

    scored = []
    for inc in near:
        points, on_route = score(inc)
        scored.append((points, {**inc, "on_route": on_route}))
    scored.sort(key=lambda t: (-t[0], t[1].get("off_route_km") or 0))
    kept = [{**inc, "rank": n + 1} for n, (_, inc) in enumerate(scored[:limit])]
    return sorted(kept, key=lambda i: i["along_km"])


def _incident_credits(incidents: Iterable[dict[str, Any]]) -> list[str]:
    try:
        from services.fetchers.traffic_incidents import ATTRIBUTION
    except Exception:
        return []
    families = {str(i.get("source") or "").split("-")[0] for i in incidents}
    return [f"Incidents: {ATTRIBUTION[f]}" for f in sorted(families) if f in ATTRIBUTION]


def build_report(
    start: str,
    destination: str,
    cameras: Iterable[dict[str, Any]],
    incidents: Iterable[dict[str, Any]],
    fetch: Fetch = _default_fetch,
    max_cameras: int = MAX_CAMERAS,
    with_traffic: bool = True,
) -> dict[str, Any]:
    a = geocode(start, fetch)
    b = geocode(destination, fetch)
    if haversine_km(a["lat"], a["lon"], b["lat"], b["lon"]) > MAX_ROUTE_KM:
        raise RouteReportError(f"routes longer than {MAX_ROUTE_KM:.0f} km straight-line are not supported")
    route = find_route(a, b, fetch)
    index = RouteIndex(route["line"])

    near_cams = items_near_route(index, cameras, CAMERA_RADIUS_KM)
    picked = spread_along(near_cams, index.length_km, max(0, min(max_cameras, 20)))
    near_incs = pick_incidents(items_near_route(index, incidents, INCIDENT_RADIUS_KM), route["steps"])

    key = tomtom_key() if with_traffic else ""
    traffic = traffic_flow(index, key, fetch) if key else {
        "available": False,
        "source": None,
        "note": "Live speeds need the operator's own TOMTOM_API_KEY.",
    }

    distance_km = route["distance_km"] or index.length_km
    report = {
        "from": a,
        "to": b,
        "route": {
            "engine": route["engine"],
            "distance_km": round(distance_km, 1),
            "distance_mi": round(distance_km * 0.621371, 1),
            "duration_min": round(route["duration_min"], 1),
            "steps": route["steps"][:MAX_STEPS],
            "geometry": [[round(lon, 5), round(lat, 5)] for lat, lon in thin_line(route["line"], GEOMETRY_POINTS)],
        },
        "incidents": [_incident_view(i) for i in near_incs],
        "cameras": {"near_route": len(near_cams), "picked": [_camera_view(c) for c in picked]},
        "traffic": traffic,
        "attribution": [
            "Routing: Valhalla / OSRM with OpenStreetMap data (ODbL)",
            "Geocoding: Photon by komoot, OpenStreetMap data",
        ]
        + _incident_credits(near_incs),
    }
    report["summary"] = summarize(report)
    return report


# ---------------------------------------------------------------------------
# Using the app's own data, with a small cache and polite pacing
# ---------------------------------------------------------------------------

_CACHE_TTL_S = 300
_MIN_GAP_S = 1.2  # the public routing servers ask for at most one request per second
_cache: dict[tuple[str, str, int, bool], tuple[float, dict[str, Any]]] = {}
_pace_lock = threading.Lock()
_last_call = 0.0


def _store_layers() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    from services.fetchers._store import _data_lock, latest_data

    with _data_lock:
        cams = list(latest_data.get("cctv") or [])
        incs = list(latest_data.get("traffic_incidents") or [])
    if not cams:
        try:
            from services.cctv_pipeline import get_all_cameras

            cams = list(get_all_cameras() or [])
        except Exception:
            cams = []
    return cams, incs


def _incidents_ready() -> bool:
    try:
        from services.fetchers.traffic_incidents import want_for_route

        return want_for_route()
    except Exception:
        return True


def report_from_store(
    start: str, destination: str, max_cameras: int = MAX_CAMERAS, with_traffic: bool = True
) -> dict[str, Any]:
    global _last_call
    key = (start.strip().lower(), destination.strip().lower(), int(max_cameras), bool(with_traffic))
    now = time.time()
    hit = _cache.get(key)
    if hit and now - hit[0] < _CACHE_TTL_S:
        return {**hit[1], "cached": True}
    with _pace_lock:
        wait = _MIN_GAP_S - (time.time() - _last_call)
        if wait > 0:
            time.sleep(wait)
        incidents_ready = _incidents_ready()
        cams, incs = _store_layers()
        try:
            report = build_report(start, destination, cams, incs, max_cameras=max_cameras, with_traffic=with_traffic)
        finally:
            _last_call = time.time()
    if not incidents_ready:
        # first request since start-up: the incident feeds are loading in the
        # background, so say so and do not cache this incomplete report
        note = "The incident feeds are still loading; ask again in a minute to include incidents and closures."
        report["incidents_note"] = note
        report["summary"] = report["summary"] + " " + note
        return report
    _cache[key] = (time.time(), report)
    if len(_cache) > 200:
        for old in sorted(_cache, key=lambda k: _cache[k][0])[:100]:
            _cache.pop(old, None)
    return report

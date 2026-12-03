#!/usr/bin/env python3
"""Route and traffic report for the ShadowBroker skills (standard library only).

Give a start and a destination; get driving directions plus the reported
incidents, closures and public traffic cameras along the way. An agent can
then look at those cameras (``camera_snapshot``) and combine what it sees with
the incident reports.

Network use, all plain HTTPS GETs with no key:
  * Photon by komoot (photon.komoot.io) turns place names into coordinates,
    unless you pass "lat,lon";
  * the FOSSGIS Valhalla server gives the route, or the OSRM demo server if
    Valhalla fails.
Cameras and incidents come from data the caller already has (the public feed's
``cctv`` and ``traffic_incidents`` files). These are free community servers:
one report at a time, please.

The full app builds the same report on its own backend
(backend/services/route_report.py); keep the two in step.
"""

from __future__ import annotations

import json
import math
import re
import time
import urllib.error
import urllib.request
from typing import Any, Iterable
from urllib.parse import quote, urlencode

PHOTON_URL = "https://photon.komoot.io/api/"
VALHALLA_URL = "https://valhalla1.openstreetmap.de/route"
OSRM_URL = "https://router.project-osrm.org/route/v1/driving"
USER_AGENT = "shadowbroker-skill-route/1.0"
MAX_BYTES = 8 * 1024 * 1024

CAMERA_RADIUS_KM = 0.6
INCIDENT_RADIUS_KM = 0.4
MAX_CAMERAS = 8
MAX_INCIDENTS = 40
MAX_STEPS = 200
MAX_ROUTE_KM = 3000.0
INDEX_POINTS = 600
GEOMETRY_POINTS = 400
MIN_GAP_S = 1.2

INCIDENT_CREDITS = {
    "wzdx": "US state DOT work zones (WZDx)",
    "caltrans": "Caltrans lane closures",
    "tfl": "Powered by TfL Open Data",
    "ndw": "NDW (Netherlands) open data",
}

_last_call = 0.0


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect could point anywhere; these servers never need one."""

    def redirect_request(self, *_args: Any, **_kwargs: Any) -> None:
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


class RouteError(ValueError):
    """Something the caller should see: unknown place, no route, ..."""


def _get_json(url: str, timeout: float = 25.0) -> Any:
    if not url.startswith(("https://photon.komoot.io/", "https://valhalla1.openstreetmap.de/", "https://router.project-osrm.org/")):
        raise RouteError("refusing an unexpected address")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with _OPENER.open(req, timeout=timeout) as res:  # fixed https hosts above, redirects refused
        data = res.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise RouteError("the answer was too large")
    return json.loads(data.decode("utf-8"))


# ── Geometry ───────────────────────────────────────────────────────────────


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0088 * math.asin(min(1.0, math.sqrt(a)))


def decode_polyline(encoded: str, precision: int = 6) -> list[tuple[float, float]]:
    factor = 10**precision
    out: list[tuple[float, float]] = []
    index = lat = lon = 0
    while index < len(encoded):
        deltas = []
        for _ in range(2):
            shift = result = 0
            while True:
                if index >= len(encoded):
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
        out.append((lat / factor, lon / factor))
    return out


def thin_line(line: list[tuple[float, float]], max_points: int) -> list[tuple[float, float]]:
    if len(line) <= max_points:
        return list(line)
    step = (len(line) - 1) / (max_points - 1)
    return [line[round(i * step)] for i in range(max_points)]


def parse_latlon(text: str) -> tuple[float, float] | None:
    m = re.fullmatch(r"\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*", text or "")
    if not m:
        return None
    lat, lon = float(m.group(1)), float(m.group(2))
    return (lat, lon) if -90 <= lat <= 90 and -180 <= lon <= 180 else None


class _Line:
    """A route line thinned for matching, with km-along for each vertex."""

    def __init__(self, line: list[tuple[float, float]]):
        self.pts = thin_line(line, INDEX_POINTS)
        self.along = [0.0]
        for a, b in zip(self.pts, self.pts[1:]):
            self.along.append(self.along[-1] + haversine_km(a[0], a[1], b[0], b[1]))
        self.length_km = self.along[-1]
        lats = [p[0] for p in self.pts]
        lons = [p[1] for p in self.pts]
        self.bbox = (min(lats), min(lons), max(lats), max(lons))

    def locate(self, lat: float, lon: float, radius_km: float) -> tuple[float, float] | None:
        pad = radius_km / 111.0
        s, w, n, e = self.bbox
        lon_pad = pad / max(0.05, math.cos(math.radians(lat)))
        if not (s - pad <= lat <= n + pad and w - lon_pad <= lon <= e + lon_pad):
            return None
        kx, ky = 111.32 * math.cos(math.radians(lat)), 110.574
        best = None
        for i in range(len(self.pts) - 1):
            a, b = self.pts[i], self.pts[i + 1]
            ax, ay = (a[1] - lon) * kx, (a[0] - lat) * ky
            bx, by = (b[1] - lon) * kx, (b[0] - lat) * ky
            dx, dy = bx - ax, by - ay
            seg2 = dx * dx + dy * dy
            t = 0.0 if seg2 == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / seg2))
            d = math.hypot(ax + t * dx, ay + t * dy)
            if d <= radius_km and (best is None or d < best[0]):
                best = (d, self.along[i] + t * (self.along[i + 1] - self.along[i]))
        return best


def _near(line: _Line, items: Iterable[Any], radius_km: float) -> list[dict[str, Any]]:
    found = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        try:
            lat = float(item.get("lat", item.get("latitude")))
            lon = float(item.get("lon", item.get("lng", item.get("longitude"))))
        except (TypeError, ValueError):
            continue
        hit = line.locate(lat, lon, radius_km)
        if hit:
            found.append({**item, "off_route_km": round(hit[0], 3), "along_km": round(hit[1], 2)})
    return sorted(found, key=lambda r: r["along_km"])


def spread_along(items: list[dict[str, Any]], length_km: float, limit: int) -> list[dict[str, Any]]:
    if limit <= 0 or not items:
        return []
    if len(items) <= limit:
        return list(items)
    used: set[int] = set()
    for k in range(limit):
        target = (k + 0.5) * length_km / limit
        best = min((i for i in range(len(items)) if i not in used), key=lambda i: abs(items[i]["along_km"] - target))
        used.add(best)
    return [items[i] for i in sorted(used)]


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


# ── Network ───────────────────────────────────────────────────────────────


def geocode(text: str) -> dict[str, Any]:
    text = (text or "").strip()
    if not text:
        raise RouteError("a start and a destination are both needed")
    if len(text) > 200:
        raise RouteError("place name is too long")
    direct = parse_latlon(text)
    if direct:
        return {"name": f"{direct[0]:.5f}, {direct[1]:.5f}", "lat": direct[0], "lon": direct[1]}
    try:
        data = _get_json(f"{PHOTON_URL}?{urlencode({'q': text, 'limit': 1, 'lang': 'en'})}", timeout=15)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        raise RouteError(f"could not look up '{text}' right now") from exc
    feats = (data or {}).get("features") or []
    if not feats:
        raise RouteError(f"no place found for '{text}'")
    lon, lat = ((feats[0].get("geometry") or {}).get("coordinates") or [None, None])[:2]
    if lat is None or lon is None:
        raise RouteError(f"no place found for '{text}'")
    p = feats[0].get("properties") or {}
    name = ", ".join(dict.fromkeys(x for x in (p.get("name"), p.get("city"), p.get("state"), p.get("country")) if x))
    return {"name": name or text, "lat": float(lat), "lon": float(lon)}


def _valhalla(a: dict, b: dict) -> dict[str, Any]:
    body = {
        "locations": [{"lat": a["lat"], "lon": a["lon"]}, {"lat": b["lat"], "lon": b["lon"]}],
        "costing": "auto",
        "units": "kilometers",
        "directions_options": {"units": "kilometers", "language": "en-US"},
    }
    data = _get_json(f"{VALHALLA_URL}?json={quote(json.dumps(body, separators=(',', ':')))}")
    trip = (data or {}).get("trip") or {}
    line: list[tuple[float, float]] = []
    steps = []
    for leg in trip.get("legs") or []:
        pts = decode_polyline(leg.get("shape", ""), 6)
        line.extend(pts if not line else pts[1:])
        for m in leg.get("maneuvers") or []:
            steps.append({"instruction": str(m.get("instruction") or "").strip(), "distance_km": round(float(m.get("length") or 0), 2),
                          "roads": [str(x) for x in (m.get("street_names") or [])][:3]})
    summary = trip.get("summary") or {}
    return {"engine": "valhalla", "line": line, "distance_km": float(summary.get("length") or 0),
            "duration_min": float(summary.get("time") or 0) / 60.0, "steps": steps}


def _osrm(a: dict, b: dict) -> dict[str, Any]:
    data = _get_json(f"{OSRM_URL}/{a['lon']:.6f},{a['lat']:.6f};{b['lon']:.6f},{b['lat']:.6f}?overview=full&geometries=polyline6&steps=true")
    routes = (data or {}).get("routes") or []
    if (data or {}).get("code") != "Ok" or not routes:
        raise RouteError("no driving route found between those places")
    r = routes[0]
    steps = []
    for leg in r.get("legs") or []:
        for s in leg.get("steps") or []:
            man = s.get("maneuver") or {}
            kind = " ".join(x for x in (man.get("type"), man.get("modifier")) if x).capitalize()
            road = s.get("name") or ""
            steps.append({"instruction": f"{kind} onto {road}" if road else kind, "distance_km": round(float(s.get("distance") or 0) / 1000, 2),
                          "roads": [road] if road else []})
    return {"engine": "osrm", "line": decode_polyline(r.get("geometry", ""), 6), "distance_km": float(r.get("distance") or 0) / 1000,
            "duration_min": float(r.get("duration") or 0) / 60.0, "steps": steps}


def find_route(a: dict, b: dict) -> dict[str, Any]:
    last = "no driving route found"
    for engine in (_valhalla, _osrm):
        try:
            route = engine(a, b)
            if len(route["line"]) >= 2:
                return route
        except RouteError as exc:
            last = str(exc)
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            last = "the routing service did not answer"
    raise RouteError(last)


# ── Report ─────────────────────────────────────────────────────────────────


def _camera_view(c: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": c.get("id"),
        "name": c.get("direction_facing") or c.get("name") or c.get("source_agency") or "Camera",
        "agency": c.get("source_agency"),
        "lat": c.get("lat"),
        "lon": c.get("lon", c.get("lng")),
        "media_type": c.get("media_type") or "image",
        "along_km": c["along_km"],
        "off_route_km": c["off_route_km"],
    }


def _incident_view(i: dict[str, Any]) -> dict[str, Any]:
    keep = ("id", "rank", "type", "description", "road", "on_route", "severity", "closure", "start", "end", "source", "lat", "lon")
    out = {k: i.get(k) for k in keep if i.get(k) not in (None, "", False)}
    out.update(along_km=i["along_km"], off_route_km=i["off_route_km"])
    return out


def summarize(report: dict[str, Any]) -> str:
    r = report["route"]
    lines = [f"{report['from']['name']} to {report['to']['name']}: {r['distance_km']:.0f} km ({r['distance_mi']:.0f} mi), "
             f"about {r['duration_min']:.0f} min without traffic."]
    incs = report["incidents"]
    if incs:
        lines.append(f"{len(incs)} incident(s) or closure(s) near the route:")
        top = sorted(incs, key=lambda i: i.get("rank") or 999)[:8]
        for inc in sorted(top, key=lambda i: i["along_km"]):
            road = f" on {inc['road']}" if inc.get("road") else ""
            closed = " [closed]" if inc.get("closure") else ""
            lines.append(f"- at km {inc['along_km']:.0f}{road}{closed}: {str(inc.get('description') or inc.get('type') or 'incident')[:140]}")
    else:
        lines.append("No reported incidents or closures near the route in the incident feeds.")
    cams = report["cameras"]
    if cams["picked"]:
        lines.append(f"{cams['near_route']} public camera(s) along the route; {len(cams['picked'])} picked, spread from start to end. "
                     "Look at them with camera_snapshot (ids in look_next) to see the traffic yourself.")
    lines.append("Live speeds are not included here: they need a TomTom key, so they are only in the full app.")
    return "\n".join(lines)


def build_report(start: str, destination: str, cameras: Any, incidents: Any,
                 max_cameras: int = MAX_CAMERAS, geometry: bool = False) -> dict[str, Any]:
    global _last_call
    wait = MIN_GAP_S - (time.time() - _last_call)
    if wait > 0:
        time.sleep(wait)
    _last_call = time.time()
    a = geocode(start)
    b = geocode(destination)
    if haversine_km(a["lat"], a["lon"], b["lat"], b["lon"]) > MAX_ROUTE_KM:
        raise RouteError(f"routes longer than {MAX_ROUTE_KM:.0f} km straight-line are not supported")
    route = find_route(a, b)
    line = _Line(route["line"])
    near_cams = _near(line, cameras if isinstance(cameras, list) else [], CAMERA_RADIUS_KM)
    picked = spread_along(near_cams, line.length_km, max(0, min(int(max_cameras), 20)))
    near_incs = pick_incidents(_near(line, incidents if isinstance(incidents, list) else [], INCIDENT_RADIUS_KM), route["steps"])
    distance_km = route["distance_km"] or line.length_km
    families = sorted({str(i.get("source") or "").split("-")[0] for i in near_incs} & set(INCIDENT_CREDITS))
    report: dict[str, Any] = {
        "from": a,
        "to": b,
        "route": {
            "engine": route["engine"],
            "distance_km": round(distance_km, 1),
            "distance_mi": round(distance_km * 0.621371, 1),
            "duration_min": round(route["duration_min"], 1),
            "steps": route["steps"][:MAX_STEPS],
        },
        "incidents": [_incident_view(i) for i in near_incs],
        "cameras": {"near_route": len(near_cams), "picked": [_camera_view(c) for c in picked]},
        "traffic": {"available": False, "note": "Live speeds are only in the full app (they need a TomTom key)."},
        "look_next": [{"cmd": "camera_snapshot", "args": {"id": c.get("id")}} for c in picked if c.get("id") is not None],
        "attribution": [
            "Routing: Valhalla (FOSSGIS) / OSRM with OpenStreetMap data (ODbL)",
            "Geocoding: Photon by komoot, OpenStreetMap data",
            *[f"Incidents: {INCIDENT_CREDITS[f]}" for f in families],
        ],
    }
    if geometry:
        report["route"]["geometry"] = [[round(lon, 5), round(lat, 5)] for lat, lon in thin_line(route["line"], GEOMETRY_POINTS)]
    report["summary"] = summarize(report)
    return report

"""Ground elevation near airports, for drawing aircraft heights above the ground.

Aircraft report heights above sea level, while the globe has no terrain: at a high airport
(Denver, 1.6 km) an aircraft on the runway would be drawn 1.6 km up. The airport list gives
each airport's elevation; an aircraft low near airports is given the ground they suggest as ``gnd``.
"""

import math

# How much of the ground elevation is taken off tapers with the aircraft's height above the
# ground (all of it up to 3 km above, none from 6 km), so a climbing aircraft never jumps in
# drawn height and its drawn height always rises as it climbs (the taper's slope is under 1).
_FULL_ABOVE_M = 3000.0
_NONE_ABOVE_M = 6000.0
# The ground under an aircraft is a blend of every airport within 40 nm, the nearer ones
# counting more (inverse square of distance, fading to nothing from 25 to 40 nm), against
# sea level counted as one airport 40 nm off. So a low airport next door outweighs a high
# one in the hills 30 nm away, and the blend changes smoothly as an aircraft flies on.
_FULL_NM = 25.0
_MAX_NM = 40.0
_SEA_WEIGHT = 1.0 / (_MAX_NM**2)
# A moving aircraft (40 kt or more) is airborne unless it is at an airport: away from one
# (from 3 nm, phased in from 1 nm) the ground never takes it below 60 m.
_AIRBORNE_KT = 40.0
_AIRBORNE_FLOOR_M = 60.0

# 1-degree cells -> [(lat, lng, elevation_m)]
_cells: dict[tuple[int, int], list[tuple[float, float, float]]] = {}


def load_airport_elevations(rows) -> int:
    """Index (lat, lng, elevation_ft) rows; returns how many were kept."""
    cells: dict[tuple[int, int], list[tuple[float, float, float]]] = {}
    kept = 0
    for lat, lng, elev_ft in rows:
        try:
            lat_f, lng_f, elev_m = float(lat), float(lng), float(elev_ft) * 0.3048
        except (TypeError, ValueError):
            continue
        if not (-90 <= lat_f <= 90) or not (-180 <= lng_f <= 180) or elev_m != elev_m:
            continue
        # Below sea level (Dead Sea, Death Valley) the globe's surface is still sea level.
        cells.setdefault((math.floor(lat_f), math.floor(lng_f)), []).append((lat_f, lng_f, max(0.0, elev_m)))
        kept += 1
    global _cells
    _cells = cells
    return kept


def _ramp(x: float, full: float, none: float) -> float:
    return 1.0 if x <= full else 0.0 if x >= none else (none - x) / (none - full)


def _ground(lat, lng) -> tuple[float, float]:
    """(blended ground elevation m, distance nm to the nearest airport) within 40 nm."""
    if not _cells:
        return 0.0, math.inf
    try:
        lat_f, lng_f = float(lat), float(lng)
    except (TypeError, ValueError):
        return 0.0, math.inf
    cos_lat = max(0.05, math.cos(math.radians(lat_f)))
    span_lng = min(180, math.ceil((_MAX_NM / 60.0) / cos_lat))
    total_w = _SEA_WEIGHT
    total = 0.0
    nearest = math.inf
    ci, cj = math.floor(lat_f), math.floor(lng_f)
    for i in range(ci - 1, ci + 2):
        for dj in range(-span_lng, span_lng + 1):
            j = (cj + dj + 180) % 360 - 180
            for a_lat, a_lng, elev in _cells.get((i, j), ()):
                d_lng = (a_lng - lng_f + 540) % 360 - 180
                d_nm = math.hypot(a_lat - lat_f, d_lng * cos_lat) * 60.0
                if d_nm >= _MAX_NM:
                    continue
                nearest = min(nearest, d_nm)
                w = _ramp(d_nm, _FULL_NM, _MAX_NM) / max(d_nm, 0.5) ** 2
                total_w += w
                total += w * elev
    return total / total_w, nearest


def ground_elevation_m(lat, lng) -> float:
    """Blended ground elevation (m) from the airports within 40 nm, else 0."""
    return _ground(lat, lng)[0]


def ground_for(lat, lng, alt_m, speed_kt=None) -> float:
    """The ``gnd`` value of an aircraft record: what to take off its height (see above)."""
    if not isinstance(alt_m, (int, float)):
        return 0.0
    elev, nearest_nm = _ground(lat, lng)
    if elev <= 0:
        return 0.0
    gnd = elev * _ramp(alt_m - elev, _FULL_ABOVE_M, _NONE_ABOVE_M)
    if isinstance(speed_kt, (int, float)) and speed_kt >= _AIRBORNE_KT:
        floor = _AIRBORNE_FLOOR_M * (1.0 - _ramp(nearest_nm, 1.0, 3.0))
        gnd = min(gnd, alt_m - floor)
    return float(max(0, round(gnd)))

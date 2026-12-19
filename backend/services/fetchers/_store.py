"""Shared in-memory data store for all fetcher modules.

Central location for latest_data, source_timestamps, and the data lock.
Every fetcher imports from here instead of maintaining its own copy.
"""

import copy
import threading
import logging
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, TypedDict

logger = logging.getLogger("services.data_fetcher")


class DashboardData(TypedDict, total=False):
    """Schema for the in-memory data store. Catches key typos at dev time."""

    last_updated: Optional[str]
    news: List[Dict[str, Any]]
    stocks: Dict[str, Any]
    oil: Dict[str, Any]
    commercial_flights: List[Dict[str, Any]]
    private_flights: List[Dict[str, Any]]
    private_jets: List[Dict[str, Any]]
    flights: List[Dict[str, Any]]
    ships: List[Dict[str, Any]]
    military_flights: List[Dict[str, Any]]
    tracked_flights: List[Dict[str, Any]]
    cctv: List[Dict[str, Any]]
    weather: Optional[Dict[str, Any]]
    earthquakes: List[Dict[str, Any]]
    uavs: List[Dict[str, Any]]
    frontlines: Optional[Any]
    gdelt: List[Dict[str, Any]]
    liveuamap: List[Dict[str, Any]]
    kiwisdr: List[Dict[str, Any]]
    live_tv: List[Dict[str, Any]]
    radio_stations: List[Dict[str, Any]]
    space_weather: Optional[Dict[str, Any]]
    internet_outages: List[Dict[str, Any]]
    firms_fires: List[Dict[str, Any]]
    datacenters: List[Dict[str, Any]]
    airports: List[Dict[str, Any]]
    gps_jamming: List[Dict[str, Any]]
    satellites: List[Dict[str, Any]]
    satellite_source: str
    satellite_analysis: Dict[str, Any]
    prediction_markets: List[Dict[str, Any]]
    sigint: List[Dict[str, Any]]
    sigint_totals: Dict[str, Any]
    mesh_channel_stats: Dict[str, Any]
    meshtastic_map_nodes: List[Dict[str, Any]]
    meshtastic_map_fetched_at: Optional[float]
    weather_alerts: List[Dict[str, Any]]
    air_quality: List[Dict[str, Any]]
    volcanoes: List[Dict[str, Any]]
    fishing_activity: List[Dict[str, Any]]
    satnogs_stations: List[Dict[str, Any]]
    satnogs_observations: List[Dict[str, Any]]
    tinygs_satellites: List[Dict[str, Any]]
    ukraine_alerts: List[Dict[str, Any]]
    power_plants: List[Dict[str, Any]]
    viirs_change_nodes: List[Dict[str, Any]]
    fimi: Dict[str, Any]
    psk_reporter: List[Dict[str, Any]]
    correlations: List[Dict[str, Any]]
    uap_sightings: List[Dict[str, Any]]
    wastewater: List[Dict[str, Any]]
    traffic_incidents: List[Dict[str, Any]]
    crowdthreat: List[Dict[str, Any]]
    sar_scenes: List[Dict[str, Any]]
    sar_anomalies: List[Dict[str, Any]]
    sar_aoi_coverage: List[Dict[str, Any]]
    road_corridor_trends: Dict[str, Any]
    malware_threats: Dict[str, Any]
    ransomware_victims: Dict[str, Any]
    threat_families: Dict[str, Any]
    cyber_threats: Dict[str, Any]
    scm_suppliers: Dict[str, Any]
    telegram_osint: Dict[str, Any]
    gt_risk: Dict[str, Any]


# In-memory store
latest_data: DashboardData = {
    "last_updated": None,
    "news": [],
    "stocks": {},
    "oil": {},
    "flights": [],
    "ships": [],
    "military_flights": [],
    "tracked_flights": [],
    "cctv": [],
    "weather": None,
    "earthquakes": [],
    "uavs": [],
    "frontlines": None,
    "gdelt": [],
    "liveuamap": [],
    "kiwisdr": [],
    "live_tv": [],
    "radio_stations": [],
    "space_weather": None,
    "internet_outages": [],
    "firms_fires": [],
    "datacenters": [],
    "military_bases": [],
    "prediction_markets": [],
    "sigint": [],
    "sigint_totals": {},
    "mesh_channel_stats": {},
    "meshtastic_map_nodes": [],
    "meshtastic_map_fetched_at": None,
    "weather_alerts": [],
    "air_quality": [],
    "volcanoes": [],
    "fishing_activity": [],
    "satnogs_stations": [],
    "satnogs_observations": [],
    "tinygs_satellites": [],
    "ukraine_alerts": [],
    "power_plants": [],
    "viirs_change_nodes": [],
    "fimi": {},
    "psk_reporter": [],
    "correlations": [],
    "uap_sightings": [],
    "wastewater": [],
    "traffic_incidents": [],
    "crowdthreat": [],
    "sar_scenes": [],
    "sar_anomalies": [],
    "sar_aoi_coverage": [],
    "road_corridor_trends": {"updated_at": None, "corridors": []},
    "malware_threats": {"threats": [], "total": 0, "timestamp": None},
    "ransomware_victims": {"victims": [], "total": 0, "timestamp": None},
    "threat_families": {"families": [], "total_iocs": 0, "timestamp": None},
    "cyber_threats": {"threats": [], "stats": {}},
    "scm_suppliers": {"suppliers": [], "total": 0, "critical_count": 0},
    "telegram_osint": {"posts": [], "total": 0, "geolocated": 0, "timestamp": None},
    "gt_risk": {
        "enabled": False,
        "heatmap": {"type": "FeatureCollection", "features": []},
        "clusters": [],
        "processed": 0,
        "timestamp": None,
    },
}

# Per-source freshness timestamps
source_timestamps = {}

# Per-source health/freshness metadata (last ok/error)
source_freshness: dict[str, dict] = {}


# Layers that support row-level live-data deltas (P2).
_DELTA_LAYER_KEYS: frozenset[str] = frozenset(
    {
        "ships",
        "commercial_flights",
        "military_flights",
        "tracked_flights",
        "private_flights",
        "private_jets",
    }
)
# Ring of (layer_version, id→item) snapshots for delta computation.
_LAYER_ID_RING: dict[str, list[tuple[int, dict[str, Any]]]] = {}
_LAYER_ID_RING_MAX = 4


def entity_id_for_layer(layer: str, item: dict) -> str:
    """Stable entity id for delta upsert/delete keys."""
    if not isinstance(item, dict):
        return ""
    if layer == "ships":
        return str(item.get("mmsi") or item.get("id") or "").strip()
    return str(
        item.get("icao24") or item.get("icao") or item.get("id") or item.get("hex") or ""
    ).strip().lower()


def _track_fingerprint(item: dict) -> tuple:
    lng = item.get("lng")
    if lng is None:
        lng = item.get("lon")
    return (
        item.get("lat"),
        lng,
        item.get("heading") or item.get("hdg") or item.get("cog") or item.get("true_track"),
        item.get("speed_knots") or item.get("sog") or item.get("spd"),
        item.get("alt") or item.get("altitude") or item.get("alt_km"),
    )


def _capture_layer_id_map(layer: str, items: list) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for item in items or []:
        if not isinstance(item, dict):
            continue
        eid = entity_id_for_layer(layer, item)
        if eid:
            out[eid] = item
    return out


def _record_delta_layer_snapshot_locked(layer: str) -> None:
    """Caller must hold ``_data_lock``."""
    if layer not in _DELTA_LAYER_KEYS:
        return
    ver = _layer_versions.get(layer, 0)
    val = latest_data.get(layer)
    items = val if isinstance(val, list) else []
    id_map = _capture_layer_id_map(layer, items)
    ring = _LAYER_ID_RING.setdefault(layer, [])
    ring.append((ver, id_map))
    while len(ring) > _LAYER_ID_RING_MAX:
        ring.pop(0)


def compute_layer_row_delta(layer: str, since_version: int) -> dict[str, Any] | None:
    """Build upsert/delete delta vs a prior layer version.

    Returns ``None`` when the base version is no longer in the ring (client
    must take a full snapshot). Returns an empty upsert/delete when unchanged.
    """
    if layer not in _DELTA_LAYER_KEYS:
        return None
    try:
        since = int(since_version)
    except (TypeError, ValueError):
        return None

    with _data_lock:
        current_ver = int(_layer_versions.get(layer, 0) or 0)
        if since == current_ver or since > current_ver:
            return {
                "upsert": [],
                "delete": [],
                "version": current_ver,
                "unchanged": True,
            }
        ring = list(_LAYER_ID_RING.get(layer) or [])
        base_map = None
        for ver, id_map in ring:
            if ver == since:
                base_map = id_map
                break
        if base_map is None:
            # Base version aged out of the ring — full snapshot required.
            return None
        if ring and ring[-1][0] == current_ver:
            cur_map = ring[-1][1]
        else:
            val = latest_data.get(layer)
            items = val if isinstance(val, list) else []
            cur_map = _capture_layer_id_map(layer, items)

    upsert: list[Any] = []
    for eid, item in cur_map.items():
        prev = base_map.get(eid)
        if prev is None or _track_fingerprint(prev) != _track_fingerprint(item):
            upsert.append(item)
    delete = [eid for eid in base_map if eid not in cur_map]
    return {
        "upsert": upsert,
        "delete": delete,
        "version": current_ver,
        "unchanged": not upsert and not delete,
    }


def _mark_fresh(*keys):
    """Record the current UTC time for one or more data source keys."""
    now = datetime.utcnow().isoformat()
    global _data_version
    changed: list[tuple[str, int, int]] = []  # (layer, version, count)
    with _data_lock:
        for k in keys:
            source_timestamps[k] = now
            _layer_versions[k] = _layer_versions.get(k, 0) + 1
            # Grab entity count while we hold the lock (cheap len())
            val = latest_data.get(k)
            count = len(val) if isinstance(val, list) else (1 if val is not None else 0)
            changed.append((k, _layer_versions[k], count))
            _record_delta_layer_snapshot_locked(k)
        # Publish partial fetch progress immediately so the frontend can
        # observe newly available data without waiting for the entire tier.
        _data_version += 1
    # Notify SSE listeners outside the lock to avoid deadlocks
    _notify_layer_change(changed)


# Thread lock for safe reads/writes to latest_data
_data_lock = threading.Lock()

# Monotonic version counter — incremented on each data update cycle.
# Used for cheap ETag generation instead of MD5-hashing the full response.
_data_version: int = 0

# Per-layer version counters — incremented only when that specific layer
# refreshes.  Used by get_layer_slice for per-layer incremental updates
# and by the SSE stream to push targeted layer_changed notifications.
_layer_versions: dict[str, int] = {}


# ---------------------------------------------------------------------------
# Layer-change notification callbacks (thread → async SSE bridge)
# ---------------------------------------------------------------------------
_layer_change_callbacks: list = []
_layer_change_callbacks_lock = threading.Lock()


def register_layer_change_callback(callback) -> None:
    """Register a callback invoked on every _mark_fresh().

    Signature: callback(layer: str, version: int, count: int)
    Called from fetcher threads — must be thread-safe.
    """
    with _layer_change_callbacks_lock:
        _layer_change_callbacks.append(callback)


def unregister_layer_change_callback(callback) -> None:
    """Remove a previously registered callback."""
    with _layer_change_callbacks_lock:
        try:
            _layer_change_callbacks.remove(callback)
        except ValueError:
            pass


def _notify_layer_change(changed: list[tuple[str, int, int]]) -> None:
    """Fire all registered callbacks for each changed layer."""
    with _layer_change_callbacks_lock:
        cbs = list(_layer_change_callbacks)
    for cb in cbs:
        for layer, version, count in changed:
            try:
                cb(layer, version, count)
            except Exception:
                pass


def get_layer_versions() -> dict[str, int]:
    """Return a snapshot of all per-layer version counters."""
    with _data_lock:
        return dict(_layer_versions)


def get_layer_version(layer: str) -> int:
    """Return the version counter for a single layer (0 if never refreshed)."""
    with _data_lock:
        return _layer_versions.get(layer, 0)


def bump_data_version() -> None:
    """Increment the data version counter after a fetch cycle completes."""
    global _data_version
    with _data_lock:
        _data_version += 1


def get_data_version() -> int:
    """Return the current data version (for ETag generation)."""
    with _data_lock:
        return _data_version


_active_layers_version: int = 0


def bump_active_layers_version() -> None:
    """Increment the active-layer version when frontend toggles change response shape."""
    global _active_layers_version
    with _data_lock:
        _active_layers_version += 1


def get_active_layers_version() -> int:
    """Return the current active-layer version (for ETag generation)."""
    with _data_lock:
        return _active_layers_version


def get_latest_data_subset(*keys: str) -> DashboardData:
    """Return a deep snapshot of only the requested top-level keys.

    Grabs references under the lock, then deep-copies outside it so fetcher
    writers are not blocked for the duration of a large clone (#375).
    """
    with _data_lock:
        items = [(key, latest_data.get(key)) for key in keys]
    snap: DashboardData = {}
    for key, value in items:
        snap[key] = copy.deepcopy(value)
    return snap


def get_latest_data_deepcopy_snapshot() -> DashboardData:
    """Deep-copy the full dashboard for callers that need an isolated mutate-safe snap.

    Prefer ``get_latest_data_refs_snapshot`` / ``get_latest_data_subset_refs`` on
    read-only hot paths (legacy ``/api/live-data`` uses refs + compact JSON).

    The per-value deepcopy runs OUTSIDE ``_data_lock`` so a large clone cannot
    block fetcher writers (#375). The store contract is replace-don't-mutate,
    but a writer that mutates a nested object in place (e.g. a live bridge
    updating an entry that is also published in this store) can race the
    deepcopy and raise ``RuntimeError: dictionary changed size during
    iteration`` — surfacing a 500 on the health/live-data path. The racing
    mutation window is tiny, so retry a few times rather than fail; a fresh
    attempt almost always lands on a quiescent moment. Defense-in-depth on top
    of fixing the offending writers, not a substitute for it.
    """
    attempts = 4
    for attempt in range(attempts):
        with _data_lock:
            items = list(latest_data.items())
        try:
            return {key: copy.deepcopy(value) for key, value in items}
        except RuntimeError:
            if attempt == attempts - 1:
                raise


def get_latest_data_subset_refs(*keys: str) -> DashboardData:
    """Return direct top-level references for read-only hot paths.

    Writers replace top-level values under the lock instead of mutating them
    in place, so readers can safely use these references after releasing the
    lock as long as they do not modify them.
    """
    with _data_lock:
        snap: DashboardData = {}
        for key in keys:
            snap[key] = latest_data.get(key)
        return snap


def get_latest_data_refs_snapshot() -> DashboardData:
    """Return a shallow dict of all top-level store refs (read-only callers).

    Copies the mapping under the lock without deep-copying values. Safe for
    JSON serialization and other read-only consumers; callers MUST NOT
    mutate nested objects.
    """
    with _data_lock:
        return {key: value for key, value in latest_data.items()}


def get_source_timestamps_snapshot() -> dict[str, str]:
    """Return a stable copy of per-source freshness timestamps."""
    with _data_lock:
        return dict(source_timestamps)


# ---------------------------------------------------------------------------
# Active layers — frontend POSTs toggles, fetchers check before running.
# Keep these aligned with the dashboard's default layer state so startup does
# not fetch heavyweight feeds the UI starts with disabled.
# ---------------------------------------------------------------------------
active_layers: dict[str, bool] = {
    "flights": True,
    "private": True,
    "jets": True,
    "military": True,
    "tracked": True,
    "satellites": True,
    "ships_military": True,
    "ships_cargo": True,
    "ships_civilian": True,
    "ships_passenger": True,
    "ships_tracked_yachts": True,
    "earthquakes": True,
    "cctv": True,
    "ukraine_frontline": True,
    "global_incidents": True,
    "gps_jamming": True,
    "kiwisdr": True,
    "scanners": True,
    "live_tv": False,
    "radio_stations": False,
    "firms": False,
    "internet_outages": True,
    "datacenters": False,
    "military_bases": True,
    "sigint_meshtastic": True,
    "sigint_aprs": True,
    "weather_alerts": True,
    "air_quality": True,
    "volcanoes": True,
    "fishing_activity": True,
    "satnogs": True,
    "tinygs": True,
    "ukraine_alerts": True,
    "power_plants": False,
    "viirs_nightlights": False,
    "psk_reporter": False,
    "correlations": True,
    "contradictions": True,
    "uap_sightings": True,
    "wastewater": True,
    # off by default; a route report still fetches incidents when asked
    "traffic_incidents": False,
    "ai_intel": True,
    "crowdthreat": False,
    "sar": True,
    "road_corridor_trends": False,
    "malware_c2": False,
    "submarine_cables": False,
    "scm_suppliers": False,
    "cyber_threats": False,
    "ransomware_live": False,
    "threat_families": False,
    "telegram_osint": True,
    "gt_risk": False,
}


# ---------------------------------------------------------------------------
# Layer overrides — additive, agent-driven, never persisted.
# An automation (e.g. a hotspot daemon) can switch an overlay on for a while
# without touching the operator's own toggles. Overrides merge ON TOP of
# active_layers for reads; active_layers itself is only ever written by the
# operator via POST /api/layers. The whole map shares one expiry, evaluated
# lazily on read so no background task is needed. When it lapses the operator's
# own view returns with no save/restore bookkeeping.
# ---------------------------------------------------------------------------
_MAX_OVERRIDE_TTL_S = 3600.0

layer_overrides: dict[str, bool] = {}
_layer_overrides_expires_at: float = 0.0


def get_layer_overrides() -> dict[str, bool]:
    """Return the live overrides, or {} once the TTL has lapsed."""
    global _layer_overrides_expires_at
    if not layer_overrides:
        return {}
    if time.monotonic() >= _layer_overrides_expires_at:
        layer_overrides.clear()
        _layer_overrides_expires_at = 0.0
        bump_active_layers_version()
        return {}
    return dict(layer_overrides)


def set_layer_overrides(overrides: dict[str, bool], ttl_seconds: float) -> dict[str, bool]:
    """Replace the override map, returning the entries that were accepted.

    Keys that are not real layers are dropped so a typo cannot silently do
    nothing — the caller compares the return value against what it sent.
    """
    global _layer_overrides_expires_at
    ttl = max(0.0, min(float(ttl_seconds), _MAX_OVERRIDE_TTL_S))
    accepted = {k: bool(v) for k, v in overrides.items() if k in active_layers}
    layer_overrides.clear()
    layer_overrides.update(accepted)
    _layer_overrides_expires_at = time.monotonic() + ttl if accepted else 0.0
    bump_active_layers_version()
    return accepted


def clear_layer_overrides() -> None:
    """Drop all overrides, restoring the operator's own layer state."""
    global _layer_overrides_expires_at
    if layer_overrides:
        layer_overrides.clear()
        _layer_overrides_expires_at = 0.0
        bump_active_layers_version()


def effective_layers() -> dict[str, bool]:
    """Operator layer state merged with any live overrides."""
    overrides = get_layer_overrides()
    return {**active_layers, **overrides} if overrides else dict(active_layers)


def is_any_active(*layer_names: str) -> bool:
    """Return True if any of the given layer names is currently active."""
    overrides = get_layer_overrides()
    return any(
        overrides.get(name, active_layers.get(name, True))
        for name in layer_names
    )

"""ThreatFox fetcher — abuse.ch IOC exports aggregated by malware family.

abuse.ch began requiring a free Auth-Key for ThreatFox exports in late 2026
(the same change that removed URLhaus from the C2 layer in October 2026).
Set ABUSECH_AUTH_KEY to opt in; without the key the layer stays off and the
endpoint reports the last known state.

Individual IOC rows carry no location and would flood the map, so they are
aggregated per malware family: family, IOC count in the recent export, and
the newest first-seen date. That is the "which family is active right now"
signal the panel-based C2 feeds lack.
"""

from __future__ import annotations

import logging
import os
from collections import Counter
from datetime import datetime, timezone
from typing import Any

from services.fetchers._store import _data_lock, _mark_fresh, is_any_active, latest_data
from services.network_utils import fetch_with_curl

logger = logging.getLogger(__name__)

THREATFOX_URL = "https://threatfox.abuse.ch/export/json/recent/"
THREATFOX_SOURCE = "abuse.ch ThreatFox"
MAX_FAMILIES = 40


def threatfox_enabled() -> bool:
    """True only when the operator has provided an abuse.ch Auth-Key."""
    return bool(os.environ.get("ABUSECH_AUTH_KEY", "").strip())


def aggregate_families(entries: Any) -> list[dict[str, Any]]:
    """Count IOCs per malware family and keep the newest first-seen date.

    ``malware`` is normally a list of family names; a bare string or a
    missing field is tolerated. Families are returned sorted by IOC count.
    """
    if not isinstance(entries, list):
        return []
    counts: Counter[str] = Counter()
    newest: dict[str, str] = {}
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        families = entry.get("malware") or []
        if isinstance(families, str):
            families = [families]
        seen = str(entry.get("first_seen_iso_8601") or entry.get("first_seen") or "")[:10]
        for family in families:
            family = str(family).strip()
            if not family:
                continue
            counts[family] += 1
            if seen and seen > newest.get(family, ""):
                newest[family] = seen
    return [
        {"family": family, "ioc_count": count, "newest_seen": newest.get(family) or None}
        for family, count in counts.most_common(MAX_FAMILIES)
    ]


def fetch_threat_families() -> list[dict[str, Any]]:
    """Fetch the recent ThreatFox export and store a family summary."""
    if not is_any_active("threat_families") or not threatfox_enabled():
        return (latest_data.get("threat_families") or {}).get("families") or []

    payload: dict[str, Any] = {
        "families": [],
        "total_iocs": 0,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source": THREATFOX_SOURCE,
    }
    try:
        resp = fetch_with_curl(
            THREATFOX_URL,
            timeout=30,
            headers={
                "User-Agent": "Shadowbroker/1.0",
                "Accept": "application/json",
                "Auth-Key": os.environ.get("ABUSECH_AUTH_KEY", "").strip(),
            },
        )
        if resp.status_code == 200:
            entries = resp.json()
            families = aggregate_families(entries)
            payload = {
                "families": families,
                "total_iocs": len(entries) if isinstance(entries, list) else 0,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "source": THREATFOX_SOURCE,
            }
        else:
            logger.warning("ThreatFox export returned HTTP %s", resp.status_code)
    except Exception as exc:
        logger.warning("ThreatFox fetch failed: %s", exc)

    with _data_lock:
        latest_data["threat_families"] = payload
    _mark_fresh("threat_families")
    return payload["families"]

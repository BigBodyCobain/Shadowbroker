"""Ransomware.live fetcher — recent ransomware victims by group and country.

Polls the public ransomware.live API (no key required, rate limited) and
normalises the latest disclosed victims into a group/country activity
summary. This is the "what happened last week" layer the C2 panel feeds
cannot provide: which groups are claiming, in which countries, and how
recently.
"""

from __future__ import annotations

import logging
from collections import Counter
from datetime import datetime, timezone
from typing import Any

from services.fetchers._store import _data_lock, _mark_fresh, is_any_active, latest_data
from services.network_utils import fetch_with_curl

logger = logging.getLogger(__name__)

RANSOMWARE_LIVE_URL = "https://api.ransomware.live/v2/recentvictims"
RANSOMWARE_LIVE_SOURCE = "ransomware.live"
MAX_VICTIMS = 200


def normalise_victims(entries: Any) -> list[dict[str, Any]]:
    """Turn raw recentvictims rows into normalised victim records.

    Rows without a victim name or group are dropped; everything else is
    coerced to strings so a malformed upstream field cannot break the
    summary counters.
    """
    if not isinstance(entries, list):
        return []
    out: list[dict[str, Any]] = []
    for entry in entries[:MAX_VICTIMS]:
        if not isinstance(entry, dict):
            continue
        victim = str(entry.get("victim") or "").strip()
        group = str(entry.get("group") or "").strip()
        if not victim and not group:
            continue
        country = str(entry.get("country") or "").strip().upper() or None
        out.append(
            {
                "victim": victim,
                "group": group or "unknown",
                "country": country,
                "sector": str(entry.get("activity") or "").strip() or None,
                "attackdate": entry.get("attackdate"),
                "discovered": entry.get("discovered"),
                "url": entry.get("url"),
                "source": RANSOMWARE_LIVE_SOURCE,
            }
        )
    return out


def fetch_ransomware_victims() -> list[dict[str, Any]]:
    """Fetch the latest disclosed ransomware victims and store a summary."""
    if not is_any_active("ransomware_live"):
        return (latest_data.get("ransomware_victims") or {}).get("victims") or []

    payload: dict[str, Any] = {
        "victims": [],
        "total": 0,
        "groups": {},
        "countries": {},
        "newest_seen": None,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source": RANSOMWARE_LIVE_SOURCE,
    }
    try:
        resp = fetch_with_curl(
            RANSOMWARE_LIVE_URL,
            timeout=15,
            headers={"User-Agent": "Shadowbroker/1.0", "Accept": "application/json"},
        )
        if resp.status_code == 200:
            victims = normalise_victims(resp.json())
            groups = Counter(v["group"] for v in victims)
            countries = Counter(v["country"] for v in victims if v["country"])
            newest = max(
                (str(v["discovered"] or v["attackdate"] or "") for v in victims),
                default="",
            )
            payload = {
                "victims": victims,
                "total": len(victims),
                "groups": dict(groups.most_common(20)),
                "countries": dict(countries.most_common(20)),
                "newest_seen": newest or None,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "source": RANSOMWARE_LIVE_SOURCE,
            }
    except Exception as exc:
        logger.warning("ransomware.live fetch failed: %s", exc)

    with _data_lock:
        latest_data["ransomware_victims"] = payload
    _mark_fresh("ransomware_victims")
    return payload["victims"]

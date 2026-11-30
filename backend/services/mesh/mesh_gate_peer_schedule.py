"""Peer scheduling for the background gate push and pull loops.

The gate loops walk every authenticated push peer one after another with a
long per-request timeout. A node that has learned thousands of peers from
swarm manifests, most of them unreachable, can then spend hours on one pass
and never reach the few peers that would accept its posts.

``GatePeerScheduler`` keeps that bounded:

* peers that answered recently are contacted first, then peers the operator
  added or that the chain sync has reached, then everyone else;
* a peer that fails is skipped for a cooldown that doubles on each failure
  (capped), and one success clears it;
* each pass contacts at most ``max_contacts`` peers, so a pass ends in
  minutes even when most peers are dead, and the next pass starts again
  from the healthy ones.

State is kept in memory only. The peer store file is written by other
loops, so this module only reads it.
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import Callable, Iterable

DEFAULT_BASE_COOLDOWN_S = 30.0
DEFAULT_MAX_COOLDOWN_S = 900.0
DEFAULT_MAX_CONTACTS_PER_PASS = 8

_PREFERRED_SOURCES = {"operator"}
_PREFERRED_ROLES = {"seed"}


@dataclass
class _PeerHealth:
    failures: int = 0
    cooldown_until: float = 0.0
    last_ok_at: float = 0.0


def peer_store_priority() -> dict[str, float]:
    """Return peer_url -> priority hint from the persistent peer store.

    The value is the most recent sync or push success time; operator-added
    and seed peers that never succeeded get a small positive value so they
    still sort ahead of peers nobody has vouched for. Peers missing from the
    result have no hint.
    """
    try:
        from services.mesh.mesh_peer_store import DEFAULT_PEER_STORE_PATH, PeerStore

        records = PeerStore(DEFAULT_PEER_STORE_PATH).load()
    except Exception:
        return {}
    hints: dict[str, float] = {}
    for record in records:
        if not record.enabled:
            continue
        score = float(max(int(record.last_sync_ok_at or 0), int(record.last_push_ok_at or 0)))
        if score <= 0 and (
            str(record.source or "").lower() in _PREFERRED_SOURCES
            or str(record.role or "").lower() in _PREFERRED_ROLES
        ):
            score = 1.0
        if score > 0:
            try:
                from services.mesh.mesh_crypto import normalize_peer_url

                url = normalize_peer_url(record.peer_url) or record.peer_url
            except Exception:
                url = record.peer_url
            hints[url] = max(hints.get(url, 0.0), score)
    return hints


class GatePeerScheduler:
    def __init__(
        self,
        *,
        base_cooldown_s: float = DEFAULT_BASE_COOLDOWN_S,
        max_cooldown_s: float = DEFAULT_MAX_COOLDOWN_S,
        max_contacts: int = DEFAULT_MAX_CONTACTS_PER_PASS,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.base_cooldown_s = float(base_cooldown_s)
        self.max_cooldown_s = float(max_cooldown_s)
        self.max_contacts = max(1, int(max_contacts))
        self._clock = clock
        self._lock = threading.Lock()
        self._health: dict[str, _PeerHealth] = {}

    def order(self, peer_urls: Iterable[str], hints: dict[str, float] | None = None) -> list[str]:
        """Return the peers worth contacting this pass, best first.

        Peers in cooldown are left out. The caller stops after
        ``max_contacts`` peers it actually contacted.
        """
        hints = hints or {}
        now = self._clock()
        ranked: list[tuple[tuple[int, float, int, int], str]] = []
        seen: set[str] = set()
        with self._lock:
            for index, url in enumerate(peer_urls):
                if not url or url in seen:
                    continue
                seen.add(url)
                health = self._health.get(url)
                if health and health.cooldown_until > now:
                    continue
                if health and health.last_ok_at > 0:
                    tier, recency = 0, health.last_ok_at
                elif hints.get(url, 0.0) > 0:
                    tier, recency = 1, hints[url]
                else:
                    tier, recency = 2, 0.0
                failures = health.failures if health else 0
                ranked.append(((tier, -recency, failures, index), url))
        ranked.sort(key=lambda item: item[0])
        return [url for _key, url in ranked]

    def record_success(self, peer_url: str) -> None:
        with self._lock:
            health = self._health.setdefault(peer_url, _PeerHealth())
            health.failures = 0
            health.cooldown_until = 0.0
            health.last_ok_at = self._clock()

    def record_failure(self, peer_url: str) -> float:
        """Put the peer in cooldown and return the cooldown length in seconds."""
        with self._lock:
            health = self._health.setdefault(peer_url, _PeerHealth())
            health.failures += 1
            cooldown = min(
                self.max_cooldown_s,
                self.base_cooldown_s * (2 ** min(health.failures - 1, 16)),
            )
            health.cooldown_until = self._clock() + cooldown
            return cooldown

    def in_cooldown(self, peer_url: str) -> bool:
        with self._lock:
            health = self._health.get(peer_url)
            return bool(health and health.cooldown_until > self._clock())

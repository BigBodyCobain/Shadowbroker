"""Peer scheduling for the background gate push and pull loops.

The gate loops walk every authenticated push peer one after another with a
long per-request timeout. A node that has learned thousands of peers from
swarm manifests, most of them unreachable, can then spend hours on one pass
and never reach the few peers that would accept its posts.

``GatePeerScheduler`` keeps that bounded:

* peers that answered recently are contacted first, then peers the operator
  added, that the chain sync has reached, or that recently reached us with a
  valid peer HMAC, then everyone else;
* peers nobody has vouched for are probed never-tried first, in a fresh
  random order each pass, so a long list is swept instead of the same few
  dead peers being retried forever;
* a peer that fails is skipped for a cooldown that doubles on each failure
  (capped), and one success clears it;
* each pass contacts at most ``max_contacts`` peers, so a pass ends in
  minutes even when most peers are dead, and the next pass starts again
  from the healthy ones.

State is kept in memory only. The peer store file is written by other
loops, so this module only reads it.
"""

from __future__ import annotations

import random
import threading
import time
from dataclasses import dataclass
from typing import Callable, Iterable

DEFAULT_BASE_COOLDOWN_S = 30.0
DEFAULT_MAX_COOLDOWN_S = 900.0
DEFAULT_MAX_CONTACTS_PER_PASS = 8

_PREFERRED_SOURCES = {"operator"}
_INBOUND_TTL_S = 6 * 3600.0
# A success older than this no longer vouches for a peer: long-dead peers
# with old successes would otherwise use up every pass's contact budget.
_STALE_SUCCESS_S = 7 * 86400.0


def _configured_seed_urls() -> set[str]:
    """Seeds from this node's own config. The peer "seed" role is not used
    here because any node can announce itself with it."""
    try:
        from services.config import get_settings
        from services.mesh.mesh_fleet_defaults import (
            configured_bootstrap_seed_peers_with_fleet_default,
        )
        from services.mesh.mesh_router import parse_configured_relay_peers

        raw = str(getattr(get_settings(), "MESH_BOOTSTRAP_SEED_PEERS", "") or "")
        peers = configured_bootstrap_seed_peers_with_fleet_default(parse_configured_relay_peers(raw))
    except Exception:
        return set()
    return {_normalize(peer) for peer in peers if str(peer or "").strip()}

_inbound_lock = threading.Lock()
_inbound_seen_at: dict[str, float] = {}


def note_peer_inbound(peer_url: str, *, now: float | None = None) -> None:
    """Remember that a peer just reached us with a valid peer HMAC.

    A peer that can reach us is very likely reachable in return, so it is
    tried before unknown peers. This only changes ordering: a peer that then
    fails outbound is still put in cooldown.
    """
    url = _normalize(peer_url)
    if not url:
        return
    with _inbound_lock:
        _inbound_seen_at[url] = float(now if now is not None else time.time())


def _recent_inbound(now: float) -> dict[str, float]:
    with _inbound_lock:
        for url, seen_at in list(_inbound_seen_at.items()):
            if now - seen_at > _INBOUND_TTL_S:
                _inbound_seen_at.pop(url, None)
        return dict(_inbound_seen_at)


def _normalize(peer_url: str) -> str:
    try:
        from services.mesh.mesh_crypto import normalize_peer_url

        return normalize_peer_url(peer_url) or str(peer_url or "").strip().rstrip("/")
    except Exception:
        return str(peer_url or "").strip().rstrip("/")


@dataclass
class _PeerHealth:
    failures: int = 0
    cooldown_until: float = 0.0
    last_ok_at: float = 0.0


def peer_store_priority() -> dict[str, float]:
    """Return peer_url -> priority hint from the persistent peer store.

    The value is the most recent sync or push success (or inbound contact)
    time, ignoring successes older than a week. Operator-added peers and the
    seeds in this node's config score as "now" so they come first: they are
    how a node with no history reaches the rest of the network.
    Peers missing from the result have no hint.
    """
    now = time.time()
    hints: dict[str, float] = dict(_recent_inbound(now))
    seeds = _configured_seed_urls()
    try:
        from services.mesh.mesh_peer_store import DEFAULT_PEER_STORE_PATH, PeerStore

        records = PeerStore(DEFAULT_PEER_STORE_PATH).load()
    except Exception:
        return hints
    for record in records:
        if not record.enabled:
            continue
        url = _normalize(record.peer_url)
        score = float(max(int(record.last_sync_ok_at or 0), int(record.last_push_ok_at or 0)))
        if str(record.source or "").lower() in _PREFERRED_SOURCES or url in seeds:
            score = now
        elif now - score > _STALE_SUCCESS_S:
            score = 0.0
        if score > 0:
            hints[url] = max(hints.get(url, 0.0), score)
    return hints


def prioritized_peer_urls(
    peer_urls: Iterable[str],
    *,
    limit: int | None = None,
    hints: dict[str, float] | None = None,
    rng: random.Random | None = None,
) -> list[str]:
    """Order peers for a one-off fan-out: vouched-for peers first (most
    recent first), then the rest in random order; keep at most ``limit``."""
    hints = peer_store_priority() if hints is None else hints
    rng = rng or random.Random()
    ranked: list[tuple[tuple[int, float], str]] = []
    seen: set[str] = set()
    for url in peer_urls:
        if not url or url in seen:
            continue
        seen.add(url)
        hint = hints.get(_normalize(url), 0.0)
        if hint > 0:
            ranked.append(((0, -hint), url))
        else:
            ranked.append(((1, rng.random()), url))
    ranked.sort(key=lambda item: item[0])
    ordered = [url for _key, url in ranked]
    if limit is not None:
        ordered = ordered[: max(0, int(limit))]
    return ordered


class GatePeerScheduler:
    def __init__(
        self,
        *,
        base_cooldown_s: float = DEFAULT_BASE_COOLDOWN_S,
        max_cooldown_s: float = DEFAULT_MAX_COOLDOWN_S,
        max_contacts: int = DEFAULT_MAX_CONTACTS_PER_PASS,
        clock: Callable[[], float] = time.time,
        rng: random.Random | None = None,
    ) -> None:
        self.base_cooldown_s = float(base_cooldown_s)
        self.max_cooldown_s = float(max_cooldown_s)
        self.max_contacts = max(1, int(max_contacts))
        self._clock = clock
        self._rng = rng or random.Random()
        self._lock = threading.Lock()
        self._health: dict[str, _PeerHealth] = {}

    def order(self, peer_urls: Iterable[str], hints: dict[str, float] | None = None) -> list[str]:
        """Return the peers worth contacting this pass, best first.

        Peers in cooldown are left out. The caller stops after
        ``max_contacts`` peers it actually contacted.
        """
        hints = hints or {}
        now = self._clock()
        ranked: list[tuple[tuple[int, float, int, float], str]] = []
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
                # Unknown peers: never-tried first, then in a fresh random
                # order, so every pass probes different ones.
                tiebreak = self._rng.random() if tier == 2 else float(index)
                ranked.append(((tier, -recency, failures, tiebreak), url))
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

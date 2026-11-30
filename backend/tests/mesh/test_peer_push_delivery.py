"""Peer push delivery: per-peer gate bodies, honest RNS fallback, and peer
scheduling that keeps unreachable peers from stalling delivery."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest


def _settings(**overrides):
    base = dict(
        MESH_PEER_PUSH_SECRET="peer-secret",
        MESH_PEER_SECRETS="",
        MESH_RELAY_PUSH_TIMEOUT_S=5,
        MESH_RELAY_MAX_FAILURES=3,
        MESH_RELAY_FAILURE_COOLDOWN_S=120,
    )
    base.update(overrides)
    return SimpleNamespace(**base)


def _gate_envelope():
    from services.mesh.mesh_router import MeshEnvelope

    return MeshEnvelope(
        sender_id="!sb_sender",
        destination="broadcast",
        payload=json.dumps(
            {
                "event_type": "gate_message",
                "timestamp": 1710000000,
                "payload": {"gate": "finance", "ciphertext": "abc123", "format": "mls1"},
            }
        ),
    )


class _Resp:
    def __init__(self, status_code: int):
        self.status_code = status_code


@pytest.fixture
def transport_env(monkeypatch):
    from services import config as config_mod
    import services.mesh.mesh_gate_peer_schedule as schedule_mod

    monkeypatch.setattr(config_mod, "get_settings", lambda: _settings())
    monkeypatch.setattr(schedule_mod, "peer_store_priority", lambda: {})
    calls: list[tuple[str, bytes]] = []
    responses: dict[str, object] = {}

    def fake_post(url, data=None, **_kwargs):
        calls.append((url, data))
        for prefix, outcome in responses.items():
            if url.startswith(prefix):
                if isinstance(outcome, Exception):
                    raise outcome
                return _Resp(int(outcome))
        return _Resp(200)

    import requests

    monkeypatch.setattr(requests, "post", fake_post)
    return SimpleNamespace(calls=calls, responses=responses)


def test_internet_send_builds_a_gate_body_per_peer(monkeypatch, transport_env):
    from services.mesh import mesh_router

    peers = ["https://a.example", "https://b.example"]
    transport = mesh_router.InternetTransport()
    monkeypatch.setattr(transport, "_get_peers", lambda: list(peers))

    result = transport.send(_gate_envelope(), {})

    assert result.ok, result.detail
    assert [url for url, _ in transport_env.calls] == [
        f"{peer}/api/mesh/gate/peer-push" for peer in peers
    ]
    refs = [
        json.loads(body.rstrip(b" ").decode("utf-8"))["events"][0]["payload"]["gate_ref"]
        for _, body in transport_env.calls
    ]
    assert all(refs) and refs[0] != refs[1]


def test_send_tries_recently_working_peer_first_and_caps_contacts(monkeypatch, transport_env):
    from services.mesh import mesh_router

    dead = [f"https://dead{i}.example" for i in range(mesh_router.MAX_PEER_CONTACTS_PER_SEND + 5)]
    live = "https://live.example"
    peers = dead + [live]
    for peer in dead:
        transport_env.responses[peer] = ConnectionError("unreachable")
    transport = mesh_router.InternetTransport()
    monkeypatch.setattr(transport, "_get_peers", lambda: list(peers))

    # First send: store order, capped, so the live peer at the end is not reached.
    first = transport.send(_gate_envelope(), {})
    assert not first.ok
    assert len(transport_env.calls) == mesh_router.MAX_PEER_CONTACTS_PER_SEND

    # Once the live peer has answered once, it goes first.
    transport._reset_peer_failures(live)
    transport_env.calls.clear()
    second = transport.send(_gate_envelope(), {})
    assert second.ok
    assert transport_env.calls[0][0].startswith(live)
    assert len(transport_env.calls) <= mesh_router.MAX_PEER_CONTACTS_PER_SEND


def test_send_prefers_peers_the_store_vouches_for(monkeypatch, transport_env):
    from services.mesh import mesh_router
    import services.mesh.mesh_gate_peer_schedule as schedule_mod

    peers = [f"https://p{i}.example" for i in range(20)] + ["https://pinned.example"]
    monkeypatch.setattr(schedule_mod, "peer_store_priority", lambda: {"https://pinned.example": 1.0})
    transport = mesh_router.InternetTransport()
    monkeypatch.setattr(transport, "_get_peers", lambda: list(peers))

    assert transport.send(_gate_envelope(), {}).ok
    assert transport_env.calls[0][0].startswith("https://pinned.example")


def test_rns_gate_fallback_fails_when_rns_is_off(monkeypatch):
    from services.mesh import mesh_private_dispatcher

    published: list[str] = []
    monkeypatch.setattr("services.mesh.mesh_rns.rns_bridge.enabled", lambda: False)
    monkeypatch.setattr(
        "services.mesh.mesh_rns.rns_bridge.publish_gate_event",
        lambda gate_id, event: published.append(gate_id),
    )

    result = mesh_private_dispatcher._gate_publish_via_rns("finance", {"event_type": "gate_message"})

    assert result["ok"] is False
    assert published == []


def test_rns_gate_fallback_publishes_when_rns_is_ready(monkeypatch):
    from services.mesh import mesh_private_dispatcher

    published: list[str] = []
    monkeypatch.setattr("services.mesh.mesh_rns.rns_bridge.enabled", lambda: True)
    monkeypatch.setattr(
        "services.mesh.mesh_rns.rns_bridge.publish_gate_event",
        lambda gate_id, event: published.append(gate_id),
    )

    result = mesh_private_dispatcher._gate_publish_via_rns("finance", {"event_type": "gate_message"})

    assert result["ok"] is True
    assert published == ["finance"]


class _Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def test_scheduler_orders_live_then_vouched_then_unknown():
    from services.mesh.mesh_gate_peer_schedule import GatePeerScheduler

    clock = _Clock()
    scheduler = GatePeerScheduler(clock=clock)
    scheduler.record_success("https://live.example")

    order = scheduler.order(
        ["https://unknown.example", "https://vouched.example", "https://live.example"],
        {"https://vouched.example": 5.0},
    )

    assert order == ["https://live.example", "https://vouched.example", "https://unknown.example"]


def test_scheduler_cooldown_doubles_and_success_clears_it():
    from services.mesh.mesh_gate_peer_schedule import GatePeerScheduler

    clock = _Clock()
    scheduler = GatePeerScheduler(base_cooldown_s=30, max_cooldown_s=100, clock=clock)
    peer = "https://flaky.example"

    assert scheduler.record_failure(peer) == 30
    assert scheduler.order([peer]) == []
    clock.now += 31
    assert scheduler.order([peer]) == [peer]
    assert scheduler.record_failure(peer) == 60
    assert scheduler.record_failure(peer) == 100  # capped
    assert scheduler.in_cooldown(peer)

    scheduler.record_success(peer)
    assert not scheduler.in_cooldown(peer)
    assert scheduler.order([peer]) == [peer]


def test_scheduler_drops_duplicates_and_keeps_store_order_for_unknowns():
    from services.mesh.mesh_gate_peer_schedule import GatePeerScheduler

    scheduler = GatePeerScheduler(clock=_Clock())
    peers = ["https://c.example", "https://a.example", "https://c.example", "https://b.example"]

    assert scheduler.order(peers) == ["https://c.example", "https://a.example", "https://b.example"]


class _StopAfter:
    """Stands in for main._NODE_SYNC_STOP: lets the loop run ``passes`` times."""

    def __init__(self, passes: int):
        self.passes = passes

    def is_set(self) -> bool:
        return self.passes <= 0

    def wait(self, _timeout=None) -> bool:
        self.passes -= 1
        return self.is_set()


def test_gate_push_loop_skips_dead_peers_and_reaches_live_one(monkeypatch):
    import threading

    import main
    import requests
    from services.mesh import mesh_hashchain
    from services.mesh.mesh_gate_peer_schedule import GatePeerScheduler

    dead = [f"https://dead{i}.example" for i in range(20)]
    live = "https://live.example"
    calls: list[str] = []

    def fake_post(url, **_kwargs):
        calls.append(url)
        if url.startswith(live):
            return _Resp(200)
        raise ConnectionError("unreachable")

    fake_store = SimpleNamespace(
        _lock=threading.Lock(),
        _gates={f"gate{i}": [{"event_id": f"e{i}"}] for i in range(3)},
    )
    scheduler = GatePeerScheduler(max_contacts=8)
    monkeypatch.setattr(requests, "post", fake_post)
    monkeypatch.setattr(mesh_hashchain, "gate_store", fake_store)
    monkeypatch.setattr(main, "_gate_push_scheduler", scheduler)
    monkeypatch.setattr(main, "_gate_push_last_count", {})
    monkeypatch.setattr(main, "_participant_node_enabled", lambda: True)
    monkeypatch.setattr(main, "authenticated_push_peer_urls", lambda *a, **k: dead + [live])
    monkeypatch.setattr(main, "_filter_infonet_peer_urls", lambda peers: peers)
    monkeypatch.setattr(main, "_local_infonet_peer_url", lambda: "https://self.example")
    monkeypatch.setattr(main, "resolve_peer_key_for_url", lambda _url: b"k")
    monkeypatch.setattr(main, "_infonet_peer_requests_proxies", lambda _url: None)
    monkeypatch.setattr(main, "peer_store_priority", lambda: {})

    # Pass 1: capped at 8 peers, one request each (a failure ends that peer's
    # gates instead of waiting out the timeout once per gate).
    monkeypatch.setattr(main, "_NODE_SYNC_STOP", _StopAfter(1))
    main._http_gate_push_loop()
    assert len(calls) == 8
    assert len(set(calls)) == 8

    # Later passes skip the cooled-down peers and get to the live one.
    calls.clear()
    monkeypatch.setattr(main, "_NODE_SYNC_STOP", _StopAfter(3))
    main._http_gate_push_loop()
    live_calls = [url for url in calls if url.startswith(live)]
    assert len(live_calls) == 3  # one per gate
    assert main._gate_push_last_count[live] == {f"gate{i}": 1 for i in range(3)}
    assert not any(url.startswith(dead[0]) for url in calls)

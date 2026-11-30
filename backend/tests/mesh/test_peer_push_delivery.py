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
    assert sorted(url for url, _ in transport_env.calls) == [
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

    # First send: nobody is known yet, so it probes a capped random sample.
    transport.send(_gate_envelope(), {})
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


def test_scheduler_sweeps_unknown_peers_untried_first_in_random_order():
    import random

    from services.mesh.mesh_gate_peer_schedule import GatePeerScheduler

    clock = _Clock()
    scheduler = GatePeerScheduler(clock=clock, rng=random.Random(7))
    peers = [f"https://p{i:02d}.example" for i in range(30)]

    first = scheduler.order(peers + peers[:3])
    assert sorted(first) == sorted(peers)  # duplicates dropped, nobody lost
    assert first != peers  # not stuck in store order

    # Peers that failed and came back from cooldown go behind never-tried ones.
    for url in first[:5]:
        scheduler.record_failure(url)
    clock.now += 10_000
    second = scheduler.order(peers)
    assert set(second[-5:]) == set(first[:5])


def test_inbound_contact_promotes_a_peer(monkeypatch):
    from services.mesh import mesh_gate_peer_schedule as schedule_mod

    monkeypatch.setattr(schedule_mod, "_inbound_seen_at", {})
    peers = [f"https://p{i}.example" for i in range(50)]
    schedule_mod.note_peer_inbound("https://p42.example")
    hints = schedule_mod._recent_inbound(__import__("time").time())

    assert schedule_mod.prioritized_peer_urls(peers, limit=3, hints=hints)[0] == "https://p42.example"
    assert schedule_mod.GatePeerScheduler().order(peers, hints)[0] == "https://p42.example"


def test_inbound_contact_expires(monkeypatch):
    from services.mesh import mesh_gate_peer_schedule as schedule_mod

    monkeypatch.setattr(schedule_mod, "_inbound_seen_at", {})
    schedule_mod.note_peer_inbound("https://old.example", now=1000.0)
    assert schedule_mod._recent_inbound(1000.0 + schedule_mod._INBOUND_TTL_S + 1) == {}


def test_prioritized_peer_urls_caps_and_puts_vouched_first():
    import random

    from services.mesh.mesh_gate_peer_schedule import prioritized_peer_urls

    peers = [f"https://p{i}.example" for i in range(100)]
    hints = {"https://p90.example": 5.0, "https://p99.example": 9.0}
    out = prioritized_peer_urls(peers, limit=8, hints=hints, rng=random.Random(1))

    assert len(out) == 8
    assert out[:2] == ["https://p99.example", "https://p90.example"]


def test_dm_fanout_without_preferred_peer_is_bounded(monkeypatch):
    from services.mesh import mesh_router
    from services.mesh.mesh_dm_relay import dm_relay
    import services.mesh.mesh_gate_peer_schedule as schedule_mod
    import main
    import requests

    peers = [f"https://p{i}.example" for i in range(200)]
    posted: list[str] = []

    def fake_post(url, **_kwargs):
        posted.append(url)
        return _Resp(200)

    monkeypatch.setattr(mesh_router, "authenticated_push_peer_urls", lambda *a, **k: list(peers))
    monkeypatch.setattr(schedule_mod, "peer_store_priority", lambda: {})
    monkeypatch.setattr(main, "_infonet_peer_requests_proxies", lambda _url: None)
    monkeypatch.setattr(requests, "post", fake_post)

    dm_relay._replicate_envelope_to_peers(envelope={"msg_id": "m1"}, preferred_peer_urls=[])

    assert 0 < len(posted) <= mesh_router.MAX_PEER_CONTACTS_PER_SEND


def test_peer_prekey_lookup_tries_a_bounded_number_of_peers(monkeypatch):
    from services.mesh import mesh_wormhole_prekey as prekey_mod
    from services.mesh import mesh_router
    import services.mesh.mesh_gate_peer_schedule as schedule_mod

    peers = [f"https://p{i}.example" for i in range(500)]
    tried: list[str] = []

    def fake_request(method, url, **_kwargs):
        tried.append(url)
        raise OSError("unreachable")

    monkeypatch.setattr(mesh_router, "authenticated_push_peer_urls", lambda *a, **k: list(peers))
    monkeypatch.setattr(schedule_mod, "peer_store_priority", lambda: {})
    monkeypatch.setattr(prekey_mod, "_peer_http_request", fake_request)
    monkeypatch.setattr(
        "services.mesh.mesh_crypto.resolve_peer_key_for_url", lambda _url: b"k"
    )

    result = prekey_mod._fetch_dm_prekey_bundle_from_peer_lookup("token-1")

    assert result["ok"] is False
    assert 0 < len(tried) <= prekey_mod._INVITE_LOOKUP_MAX_PUSH_PEERS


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

    # Pass 1: capped at 8 peers, and a dead peer gets one request (its
    # failure ends its remaining gates instead of waiting out the timeout
    # once per gate).
    monkeypatch.setattr(main, "_NODE_SYNC_STOP", _StopAfter(1))
    main._http_gate_push_loop()
    contacted = {url.split("/api/")[0] for url in calls}
    assert len(contacted) == 8
    dead_calls = [url for url in calls if not url.startswith(live)]
    assert len(dead_calls) == len(set(dead_calls))

    # A few more passes sweep the untried peers and reach the live one,
    # which then gets every gate.
    monkeypatch.setattr(main, "_NODE_SYNC_STOP", _StopAfter(3))
    main._http_gate_push_loop()
    assert main._gate_push_last_count[live] == {f"gate{i}": 1 for i in range(3)}
    assert len([url for url in calls if url.startswith(live)]) == 3
    # Every dead peer was tried at most once: none came back from cooldown.
    dead_calls = [url for url in calls if not url.startswith(live)]
    assert len(dead_calls) == len(set(dead_calls))


def test_swarm_refresh_keeps_operator_pin(tmp_path):
    from services.mesh.mesh_peer_store import PeerStore, make_push_peer_record

    store = PeerStore(tmp_path / "peers.json")
    url = "http://pinned.onion:8000"
    store.upsert(make_push_peer_record(peer_url=url, transport="onion", source="operator", role="relay"))
    merged = store.upsert(make_push_peer_record(peer_url=url, transport="onion", source="swarm", role="participant"))
    assert merged.source == "operator"
    assert merged.role == "relay"

    disabled = make_push_peer_record(peer_url=url, transport="onion", source="operator", role="relay")
    from dataclasses import replace

    store.upsert(replace(disabled, enabled=False))
    after_swarm = store.upsert(make_push_peer_record(peer_url=url, transport="onion", source="swarm"))
    assert after_swarm.enabled is False

    # A swarm peer is still updated normally by later swarm or operator records.
    other = "http://other.onion:8000"
    store.upsert(make_push_peer_record(peer_url=other, transport="onion", source="swarm"))
    assert store.upsert(make_push_peer_record(peer_url=other, transport="onion", source="operator")).source == "operator"


@pytest.mark.parametrize("endpoint", ["pubkey", "prekey_bundle"])
def test_routed_dm_lookup_passes_the_relay_hint_through(monkeypatch, endpoint):
    import asyncio

    import main
    from routers import mesh_dm

    seen: dict[str, str] = {}

    async def fake(request, *, agent_id="", lookup_token="", lookup_peer_url=""):
        seen.update(lookup_token=lookup_token, lookup_peer_url=lookup_peer_url)
        return {"ok": False}

    monkeypatch.setattr(main, f"dm_get_{endpoint}", fake)
    request = main.Request(
        {
            "type": "http",
            "method": "GET",
            "path": f"/api/mesh/dm/{endpoint.replace('_', '-')}",
            "headers": [],
            "client": ("127.0.0.1", 12345),
        }
    )
    handler = getattr(mesh_dm, f"dm_get_{endpoint}")
    asyncio.run(
        handler(request, lookup_token="tok", lookup_peer_url="http://relay.onion:8000")
    )

    assert seen == {"lookup_token": "tok", "lookup_peer_url": "http://relay.onion:8000"}


def test_onion_relay_hint_gets_a_circuit_sized_timeout(monkeypatch):
    from services.mesh import mesh_wormhole_prekey as prekey_mod

    seen: list[object] = []

    def fake_try(peer_url, encoded, *, timeout=None):
        seen.append(timeout)
        return {"ok": False, "detail": "Prekey bundle not found"}

    monkeypatch.setattr(prekey_mod, "_try_public_prekey_lookup_peer", fake_try)
    monkeypatch.setattr(prekey_mod, "_preferred_invite_lookup_peer_urls", lambda _t: [])
    monkeypatch.setattr(prekey_mod, "_prioritized_invite_lookup_peer_urls", lambda preferred=None: list(preferred or []))

    prekey_mod._fetch_dm_prekey_bundle_from_public_lookup(
        "tok", extra_preferred_peer_urls=["http://relay.onion:8000"]
    )

    connect_timeout, _read_timeout = seen[0]
    assert connect_timeout >= 20


def test_peer_store_save_keeps_a_concurrent_operator_pin(tmp_path):
    from services.mesh.mesh_peer_store import PeerStore, make_push_peer_record

    path = tmp_path / "peers.json"
    seed = PeerStore(path)
    seed.upsert(make_push_peer_record(peer_url="http://a.onion:8000", transport="onion", source="swarm"))
    seed.upsert(make_push_peer_record(peer_url="http://pin.onion:8000", transport="onion", source="swarm"))
    seed.save()

    slow = PeerStore(path)  # e.g. a swarm refresh that loaded first
    slow.load()

    operator = PeerStore(path)  # the operator pins a peer meanwhile
    operator.load()
    operator.upsert(make_push_peer_record(peer_url="http://pin.onion:8000", transport="onion", source="operator"))
    operator.upsert(make_push_peer_record(peer_url="http://new.onion:8000", transport="onion", source="operator"))
    operator.save()

    slow.upsert(make_push_peer_record(peer_url="http://pin.onion:8000", transport="onion", source="swarm"))
    slow.upsert(make_push_peer_record(peer_url="http://b.onion:8000", transport="onion", source="swarm"))
    slow.save()

    final = {r.peer_url: r for r in PeerStore(path).load()}
    assert final["http://pin.onion:8000"].source == "operator"
    assert "http://new.onion:8000" in final  # not lost
    assert "http://b.onion:8000" in final
    assert "http://a.onion:8000" in final


def test_peer_store_save_still_applies_our_deletes(tmp_path):
    from services.mesh.mesh_peer_store import PeerStore, make_push_peer_record

    path = tmp_path / "peers.json"
    store = PeerStore(path)
    store.upsert(make_push_peer_record(peer_url="http://gone.onion:8000", transport="onion"))
    store.save()

    store = PeerStore(path)
    store.load()
    store._records.pop(next(iter(store._records)))
    store.save()

    assert PeerStore(path).load() == []


def test_manifest_merge_saves_the_store_once(monkeypatch, tmp_path):
    from services.mesh import mesh_swarm_runtime as swarm
    from services.mesh import mesh_peer_store

    saves: list[int] = []
    original_save = mesh_peer_store.PeerStore.save

    def counting_save(self):
        saves.append(1)
        return original_save(self)

    monkeypatch.setattr(swarm, "DEFAULT_PEER_STORE_PATH", tmp_path / "peers.json")
    monkeypatch.setattr(mesh_peer_store.PeerStore, "save", counting_save)
    monkeypatch.setattr(swarm, "_private_transport_required", lambda: False)
    peers = [
        SimpleNamespace(peer_url=f"http://p{i}.onion:8000", transport="onion", role="participant", label="")
        for i in range(25)
    ]
    manifest = SimpleNamespace(peers=peers, signer_id="signer")

    assert swarm.merge_manifest_into_peer_store(manifest) == 25
    assert len(saves) == 1
    assert len(mesh_peer_store.PeerStore(tmp_path / "peers.json").load()) == 50


def test_connect_contact_runs_the_send_off_the_event_loop(monkeypatch):
    import asyncio

    import main
    from routers import wormhole as wormhole_router
    import services.openclaw_infonet as openclaw_infonet

    seen: dict[str, object] = {}

    def fake_send_contact_request(**kwargs):
        try:
            asyncio.get_running_loop()
            seen["on_loop"] = True
        except RuntimeError:
            seen["on_loop"] = False
        seen.update(kwargs)
        return {"ok": True}

    monkeypatch.setattr(openclaw_infonet, "send_contact_request", fake_send_contact_request)
    request = main.Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/wormhole/dm/connect-contact",
            "headers": [],
            "client": ("127.0.0.1", 12345),
        }
    )
    body = wormhole_router.WormholeDmConnectContactRequest(
        lookup_token="tok", lookup_peer_url="http://relay.onion:8000", note="hi"
    )
    result = asyncio.run(wormhole_router.api_wormhole_dm_connect_contact(request, body))

    assert result == {"ok": True}
    assert seen["on_loop"] is False
    assert seen["lookup_peer_url"] == "http://relay.onion:8000"


def test_router_gate_peer_push_keeps_signed_transport_lock(monkeypatch):
    import asyncio
    import json as _json

    from routers import mesh_peer_sync
    from services.mesh import mesh_hashchain

    captured: dict = {}

    class _FakeGateStore:
        def ingest_peer_events(self, gate_id, items):
            captured["gate_id"] = gate_id
            captured["items"] = items
            return {"accepted": len(items), "duplicates": 0, "rejected": 0}

    monkeypatch.setattr(mesh_peer_sync, "_verify_peer_push_hmac", lambda *_a, **_k: True)
    monkeypatch.setattr(
        "services.mesh.mesh_fleet_defaults.infonet_fleet_join_enabled", lambda: True
    )
    monkeypatch.setattr(mesh_hashchain, "gate_store", _FakeGateStore(), raising=False)

    body = _json.dumps(
        {
            "events": [
                {
                    "event_type": "gate_message",
                    "timestamp": 1.0,
                    "node_id": "!sb_peerpush123456",
                    "sequence": 1,
                    "signature": "deadbeef",
                    "public_key": "dGVzdA==",
                    "public_key_algo": "Ed25519",
                    "protocol_version": "infonet/2",
                    "prev_hash": "ab" * 32,
                    "payload": {
                        "gate": "finance",
                        "ciphertext": "Y3Q=",
                        "format": "mls1",
                        "nonce": "bm9uY2U=",
                        "sender_ref": "ref",
                        "transport_lock": "private_strong",
                    },
                }
            ]
        }
    ).encode("utf-8")

    import main

    async def _receive():
        return {"type": "http.request", "body": body, "more_body": False}

    request = main.Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/mesh/gate/peer-push",
            "headers": [(b"content-type", b"application/json")],
            "client": ("127.0.0.1", 12345),
        },
        _receive,
    )
    result = asyncio.run(mesh_peer_sync.gate_peer_push(request))

    assert result["ok"] is True
    assert captured["items"][0]["payload"]["transport_lock"] == "private_strong"
    assert captured["items"][0]["prev_hash"] == "ab" * 32


def test_immediate_gate_push_carries_every_signed_field(monkeypatch):
    from services import config as config_mod
    from services.mesh.mesh_router import InternetTransport, MeshEnvelope

    monkeypatch.setattr(config_mod, "get_settings", lambda: _settings())
    envelope = MeshEnvelope(
        sender_id="!sb_sender",
        destination="broadcast",
        payload=json.dumps(
            {
                "event_type": "gate_message",
                "timestamp": 1710000000,
                "prev_hash": "cd" * 32,
                "payload": {
                    "gate": "finance",
                    "ciphertext": "abc123",
                    "format": "mls1",
                    "envelope_hash": "eh",
                    "gate_envelope": "ge",
                    "transport_lock": "private_strong",
                    "reply_to": "parent",
                },
            }
        ),
    )
    _endpoint, build_for_peer = InternetTransport()._build_peer_push_request(envelope, "internet")
    payload = json.loads(build_for_peer("https://peer.example").rstrip(b" ").decode("utf-8"))
    sent = payload["events"][0]["payload"]

    assert sent["transport_lock"] == "private_strong"
    assert sent["envelope_hash"] == "eh"
    assert sent["gate_envelope"] == "ge"
    assert sent["reply_to"] == "parent"
    assert "gate" not in sent
    assert payload["events"][0]["prev_hash"] == "cd" * 32


def _signed_private_gate_event():
    import base64

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ed25519

    from services.mesh.mesh_crypto import build_signature_payload, derive_node_id

    private_key = ed25519.Ed25519PrivateKey.generate()
    public_key = base64.b64encode(
        private_key.public_key().public_bytes(
            encoding=serialization.Encoding.Raw,
            format=serialization.PublicFormat.Raw,
        )
    ).decode("ascii")
    node_id = derive_node_id(public_key)
    payload = {
        "gate": "finance",
        "ciphertext": "dGVzdC1jdA==",
        "nonce": "dGVzdC1ub25jZQ==",
        "sender_ref": "transport-ref",
        "format": "mls1",
        "epoch": 3,
        "transport_lock": "private_strong",
    }
    signature = private_key.sign(
        build_signature_payload(
            event_type="gate_message", node_id=node_id, sequence=2, payload=payload
        ).encode("utf-8")
    ).hex()
    return {
        "event_type": "gate_message",
        "timestamp": 1796000000.123456,
        "node_id": node_id,
        "sequence": 2,
        "signature": signature,
        "public_key": public_key,
        "public_key_algo": "Ed25519",
        "protocol_version": "infonet/2",
        "payload": payload,
    }


def test_private_gate_peer_event_accepts_its_ledger_event_id(monkeypatch):
    """Gate posts carry the id the private ledger gave them; a peer must
    accept that id when the ledger link is supplied, and nothing else."""
    from services.mesh import mesh_hashchain

    monkeypatch.setattr(
        mesh_hashchain, "_authorize_private_gate_transport_author", lambda *a, **kw: (True, "ok")
    )
    event = _signed_private_gate_event()
    prev_hash = "ab" * 32
    ledger_id = mesh_hashchain.ChainEvent(
        prev_hash=prev_hash,
        event_type="gate_message",
        node_id=event["node_id"],
        payload=dict(event["payload"]),
        timestamp=event["timestamp"],
        sequence=event["sequence"],
    ).event_id

    with_link = {**event, "event_id": ledger_id, "prev_hash": prev_hash}
    ok, reason, sanitized = mesh_hashchain._verify_private_gate_transport_event("finance", with_link)
    assert ok is True, reason
    assert sanitized["event_id"] == ledger_id

    without_link = {**event, "event_id": ledger_id}
    assert mesh_hashchain._verify_private_gate_transport_event("finance", without_link)[1] == (
        "private gate event_id mismatch"
    )
    wrong_link = {**event, "event_id": ledger_id, "prev_hash": "cd" * 32}
    assert mesh_hashchain._verify_private_gate_transport_event("finance", wrong_link)[1] == (
        "private gate event_id mismatch"
    )
    other_id = {**event, "event_id": "ef" * 32, "prev_hash": prev_hash}
    assert mesh_hashchain._verify_private_gate_transport_event("finance", other_id)[1] == (
        "private gate event_id mismatch"
    )
    tampered = {
        **with_link,
        "payload": {**event["payload"], "ciphertext": "b3RoZXI="},
    }
    assert mesh_hashchain._verify_private_gate_transport_event("finance", tampered)[0] is False


def test_private_gate_wire_events_drop_local_fields_and_add_ledger_link(monkeypatch):
    from services.mesh import mesh_hashchain

    fake_ledger = SimpleNamespace(
        event_index={"e1": 0}, events=[{"event_id": "e1", "prev_hash": "cd" * 32}]
    )
    monkeypatch.setattr(mesh_hashchain, "infonet", fake_ledger)
    stored = [
        {
            "event_id": "e1",
            "payload": {"ciphertext": "x", "_local_plaintext": "secret", "_local_reply_to": "p"},
        },
        {"event_id": "e2", "payload": {"ciphertext": "y"}},
    ]

    wire = mesh_hashchain.private_gate_wire_events(stored)

    assert wire[0]["prev_hash"] == "cd" * 32
    assert wire[0]["payload"] == {"ciphertext": "x"}
    assert "prev_hash" not in wire[1]
    # The stored events are left alone.
    assert stored[0]["payload"]["_local_plaintext"] == "secret"
    assert "prev_hash" not in stored[0]


def test_operator_pins_outrank_stale_successes(monkeypatch):
    """An operator-added peer must sort ahead of peers whose only claim is a
    success weeks ago; otherwise the per-pass cap never reaches it."""
    import time as _time

    from services.mesh import mesh_gate_peer_schedule as schedule_mod
    from services.mesh import mesh_peer_store

    now = _time.time()
    records = [
        SimpleNamespace(
            peer_url=f"http://stale{i}.example", enabled=True, source="swarm", role="relay",
            last_sync_ok_at=int(now - 60 * 86400) + i, last_push_ok_at=0,
        )
        for i in range(10)
    ] + [
        SimpleNamespace(
            peer_url="http://pinned.example", enabled=True, source="operator", role="relay",
            last_sync_ok_at=0, last_push_ok_at=0,
        ),
        SimpleNamespace(
            peer_url="http://seed.example", enabled=True, source="bundle", role="seed",
            last_sync_ok_at=0, last_push_ok_at=0,
        ),
        SimpleNamespace(
            peer_url="http://claims-seed.example", enabled=True, source="swarm", role="seed",
            last_sync_ok_at=0, last_push_ok_at=0,
        ),
        SimpleNamespace(
            peer_url="http://recent.example", enabled=True, source="swarm", role="relay",
            last_sync_ok_at=int(now - 3600), last_push_ok_at=0,
        ),
    ]

    class _FakeStore:
        def __init__(self, *_a, **_k):
            pass

        def load(self):
            return records

    monkeypatch.setattr(mesh_peer_store, "PeerStore", _FakeStore)
    monkeypatch.setattr(schedule_mod, "_inbound_seen_at", {})
    monkeypatch.setattr(
        schedule_mod, "_configured_seed_urls", lambda: {"http://seed.example"}
    )

    hints = schedule_mod.peer_store_priority()
    order = schedule_mod.GatePeerScheduler(max_contacts=8).order(
        [r.peer_url for r in records], hints
    )

    assert set(order[:2]) == {"http://pinned.example", "http://seed.example"}
    assert order[2] == "http://recent.example"
    # Week-old successes and a self-announced "seed" role earn no priority.
    assert not any(url.startswith("http://stale") for url in hints)
    assert "http://claims-seed.example" not in hints


def test_gate_post_relays_through_a_middle_node(monkeypatch, tmp_path):
    """Author -> relay -> reader: the relay is not the author and does not
    have the post in its own ledger, so it must keep the ledger link from
    the author and pass it on, including after a restart."""
    import time as _time

    from services.mesh import mesh_hashchain

    monkeypatch.setattr(
        mesh_hashchain, "_authorize_private_gate_transport_author", lambda *a, **kw: (True, "ok")
    )
    # Neither the relay nor the reader has the post in its own ledger.
    monkeypatch.setattr(mesh_hashchain, "infonet", SimpleNamespace(event_index={}, events=[]))
    event = _signed_private_gate_event()
    event["timestamp"] = _time.time() - 60
    prev_hash = "ab" * 32
    ledger_id = mesh_hashchain.ChainEvent(
        prev_hash=prev_hash,
        event_type="gate_message",
        node_id=event["node_id"],
        payload=dict(event["payload"]),
        timestamp=event["timestamp"],
        sequence=event["sequence"],
    ).event_id
    authored = {**event, "event_id": ledger_id, "prev_hash": prev_hash}

    relay = mesh_hashchain.GateMessageStore(data_dir=str(tmp_path / "relay" / "gates"))
    assert relay.ingest_peer_events("finance", [authored])["accepted"] == 1

    # Restart the relay: the link must survive persistence.
    relay = mesh_hashchain.GateMessageStore(data_dir=str(tmp_path / "relay" / "gates"))
    forwarded = mesh_hashchain.private_gate_wire_events(relay._gates["finance"])
    assert forwarded[0]["prev_hash"] == prev_hash

    reader = mesh_hashchain.GateMessageStore(data_dir=str(tmp_path / "reader" / "gates"))
    result = reader.ingest_peer_events("finance", forwarded)
    assert result["accepted"] == 1, result
    assert reader._gates["finance"][0]["event_id"] == ledger_id


def test_unchecked_ledger_link_is_not_stored(monkeypatch, tmp_path):
    from services.mesh import mesh_hashchain

    monkeypatch.setattr(
        mesh_hashchain, "_authorize_private_gate_transport_author", lambda *a, **kw: (True, "ok")
    )
    event = _signed_private_gate_event()
    ok, reason, sanitized = mesh_hashchain._verify_private_gate_transport_event(
        "finance", {**event, "prev_hash": "ab" * 32}
    )
    assert ok is True, reason
    assert "prev_hash" not in sanitized


def test_fleet_default_seed_counts_as_configured(monkeypatch):
    """Installs that leave MESH_BOOTSTRAP_SEED_PEERS empty still use the
    fleet's default seed, so it must still be put first."""
    from services import config as config_mod
    from services.mesh import mesh_fleet_defaults
    from services.mesh import mesh_gate_peer_schedule as schedule_mod

    monkeypatch.setattr(
        config_mod, "get_settings", lambda: _settings(MESH_BOOTSTRAP_SEED_PEERS="")
    )
    monkeypatch.setattr(
        mesh_fleet_defaults,
        "configured_bootstrap_seed_peers_with_fleet_default",
        lambda peers: list(peers) or ["http://fleet-seed.example"],
    )

    assert schedule_mod._configured_seed_urls() == {"http://fleet-seed.example"}


def test_gate_pull_fetches_posts_when_both_sides_hold_the_same_count(monkeypatch):
    """Two nodes can hold the same number of different posts. The pull must
    use its cursor in the peer's list, not its own count, or it decides there
    is nothing new and never fetches the other node's posts."""
    import json as _json
    import threading

    import main
    import requests
    from services.mesh import mesh_hashchain
    from services.mesh.mesh_gate_peer_schedule import GatePeerScheduler

    remote_events = [{"event_id": f"remote{i}"} for i in range(5)]
    requested_cursors: list[int] = []
    ingested: list[str] = []

    class _JsonResp(_Resp):
        def __init__(self, payload):
            super().__init__(200)
            self._payload = payload

        def json(self):
            return self._payload

    def fake_post(url, data=b"", **_kwargs):
        body = _json.loads(data)
        if not body.get("gate_id"):
            return _JsonResp({"ok": True, "gates": {"general": len(remote_events)}})
        cursor = int(body["after_count"])
        requested_cursors.append(cursor)
        return _JsonResp({"ok": True, "events": remote_events[cursor : cursor + 50]})

    class _FakeStore:
        _lock = threading.Lock()
        # Same count as the peer, different posts.
        _gates = {"general": [{"event_id": f"local{i}"} for i in range(5)]}

        def ingest_peer_events(self, _gate_id, events):
            ingested.extend(evt["event_id"] for evt in events)
            return {"accepted": len(events), "duplicates": 0, "rejected": 0}

    monkeypatch.setattr(requests, "post", fake_post)
    monkeypatch.setattr(mesh_hashchain, "gate_store", _FakeStore())
    monkeypatch.setattr(main, "_gate_pull_scheduler", GatePeerScheduler(max_contacts=8))
    monkeypatch.setattr(main, "_gate_pull_last_count", {})
    monkeypatch.setattr(main, "_participant_node_enabled", lambda: True)
    monkeypatch.setattr(main, "authenticated_push_peer_urls", lambda *a, **k: ["https://seed.example"])
    monkeypatch.setattr(main, "_filter_infonet_peer_urls", lambda peers: peers)
    monkeypatch.setattr(main, "_local_infonet_peer_url", lambda: "https://self.example")
    monkeypatch.setattr(main, "resolve_peer_key_for_url", lambda _url: b"k")
    monkeypatch.setattr(main, "_infonet_peer_requests_proxies", lambda _url: None)
    monkeypatch.setattr(main, "peer_store_priority", lambda: {})
    monkeypatch.setattr(main, "_NODE_SYNC_STOP", _StopAfter(1))

    main._http_gate_pull_loop()

    assert requested_cursors == [0]
    assert ingested == [f"remote{i}" for i in range(5)]
    assert main._gate_pull_last_count["https://seed.example"]["general"] == 5

    # A late post that sorts earlier in the peer's list is still picked up:
    # the cursor steps back instead of starting exactly at the old end.
    remote_events.insert(3, {"event_id": "late"})
    monkeypatch.setattr(main, "_NODE_SYNC_STOP", _StopAfter(1))
    main._http_gate_pull_loop()
    assert requested_cursors[-1] == 0
    assert "late" in ingested
    assert main._gate_pull_last_count["https://seed.example"]["general"] == 6


def test_dm_replicate_push_identifies_the_sender(monkeypatch):
    """Receivers check X-Peer-Url against their own peer list and derive the
    HMAC key from it, so it must be the sending node, not the destination."""
    import hashlib as _hashlib
    import hmac as _hmac

    from services.mesh import mesh_crypto
    from services.mesh.mesh_dm_relay import dm_relay
    import main
    import requests

    sent: list[dict] = []

    def fake_post(url, data=b"", headers=None, **_kwargs):
        sent.append({"url": url, "data": data, "headers": dict(headers or {})})
        return _Resp(200)

    monkeypatch.setattr(main, "_infonet_peer_requests_proxies", lambda _url: None)
    monkeypatch.setattr(main, "_local_infonet_peer_url", lambda: "http://self.example:8000")
    monkeypatch.setattr(mesh_crypto, "resolve_peer_key_for_url", lambda url: f"key:{url}".encode())
    monkeypatch.setattr(requests, "post", fake_post)

    dm_relay._replicate_envelope_to_peers(
        envelope={"msg_id": "m1"}, preferred_peer_urls=["http://seed.example:8000"]
    )

    assert sent, "nothing was pushed"
    headers = sent[0]["headers"]
    assert headers["X-Peer-Url"] == "http://self.example:8000"
    expected = _hmac.new(b"key:http://self.example:8000", sent[0]["data"], _hashlib.sha256).hexdigest()
    assert headers["X-Peer-HMAC"] == expected

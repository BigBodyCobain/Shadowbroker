"""First-contact DM lookup and connect-contact must not stall or crash.

Covers three failures seen between two nodes over Tor:
- the hinted invite lookup gave a slow onion peer too little time and one try;
- the registered GET /api/mesh/dm/prekey-bundle route dropped lookup_peer_url,
  so the UI's lookup fanned out to every known peer instead of the invite owner;
- POST /api/wormhole/dm/connect-contact ran blocking self-HTTP calls on the
  event loop, and the fallback called asyncio.run() inside the running loop.
"""

import asyncio
import threading

from services.mesh import mesh_wormhole_prekey as prekey


ONION_PEER = "http://ownerpeer.onion:8000"


def _patch_peer_lists(monkeypatch, peers: list[str]) -> None:
    monkeypatch.setattr(prekey, "_preferred_invite_lookup_peer_urls", lambda _token: [])
    monkeypatch.setattr(
        prekey,
        "_prioritized_invite_lookup_peer_urls",
        lambda *, preferred: list(preferred) + [p for p in peers if p not in preferred],
    )


def test_hinted_lookup_retries_after_transport_failure(monkeypatch):
    _patch_peer_lists(monkeypatch, [])
    calls: list[tuple[str, object]] = []
    answers = [
        {"ok": False, "detail": "peer prekey lookup unavailable"},
        {"ok": True, "agent_id": "peer-agent"},
    ]

    def _try(peer_url, encoded, *, timeout=None):
        calls.append((peer_url, timeout))
        return answers.pop(0)

    monkeypatch.setattr(prekey, "_try_public_prekey_lookup_peer", _try)

    result = prekey._fetch_dm_prekey_bundle_from_public_lookup(
        "handle-1", extra_preferred_peer_urls=[ONION_PEER]
    )

    assert result == {"ok": True, "agent_id": "peer-agent"}
    assert len(calls) == 2
    # The named onion peer gets a circuit-sized timeout, not the old (5, 20).
    expected = prekey._hinted_lookup_timeout(ONION_PEER)
    assert expected[1] >= 30
    assert all(peer == ONION_PEER and timeout == expected for peer, timeout in calls)


def test_hinted_lookup_does_not_retry_a_definitive_answer(monkeypatch):
    _patch_peer_lists(monkeypatch, [])
    calls: list[str] = []

    def _try(peer_url, encoded, *, timeout=None):
        calls.append(peer_url)
        return {"ok": False, "detail": "Prekey bundle not found"}

    monkeypatch.setattr(prekey, "_try_public_prekey_lookup_peer", _try)

    result = prekey._fetch_dm_prekey_bundle_from_public_lookup(
        "handle-2", extra_preferred_peer_urls=[ONION_PEER]
    )

    assert result == {"ok": False, "detail": "Prekey bundle not found"}
    assert calls == [ONION_PEER]


def test_hinted_lookup_stops_retrying_at_the_deadline(monkeypatch):
    _patch_peer_lists(monkeypatch, [])
    monkeypatch.setattr(prekey, "_INVITE_LOOKUP_MAX_ELAPSED_S", 0)
    calls: list[str] = []

    def _try(peer_url, encoded, *, timeout=None):
        calls.append(peer_url)
        return {"ok": False, "detail": "peer prekey lookup unavailable"}

    monkeypatch.setattr(prekey, "_try_public_prekey_lookup_peer", _try)

    result = prekey._fetch_dm_prekey_bundle_from_public_lookup(
        "handle-3", extra_preferred_peer_urls=[ONION_PEER]
    )

    assert result["ok"] is False
    assert len(calls) <= 1


def test_onion_peer_lookup_uses_onion_timeout(monkeypatch):
    seen: dict[str, object] = {}

    def _request(method, url, *, headers=None, timeout=None, body_bytes=None):
        seen["timeout"] = timeout
        raise OSError("unreachable")

    monkeypatch.setattr(prekey, "_peer_http_request", _request)

    result = prekey._try_public_prekey_lookup_peer(ONION_PEER, "lookup_token=x")

    assert result == {"ok": False, "detail": "peer prekey lookup unavailable"}
    assert seen["timeout"] == prekey._invite_lookup_request_timeout(ONION_PEER)
    assert seen["timeout"][1] >= 30


def _admin_request(method: str, path: str, **kwargs):
    from httpx import ASGITransport, AsyncClient
    import auth
    import main

    async def _run():
        async with AsyncClient(transport=ASGITransport(app=main.app), base_url="http://test") as ac:
            response = await ac.request(
                method,
                path,
                headers={"X-Admin-Key": auth._current_admin_key()},
                **kwargs,
            )
            return response.status_code, response.json()

    return asyncio.run(_run())


def test_prekey_bundle_route_forwards_lookup_peer_url(monkeypatch):
    import main

    seen: dict[str, object] = {}

    def _fetch(*, agent_id="", lookup_token="", lookup_peer_urls=None, **_kwargs):
        seen["lookup_token"] = lookup_token
        seen["lookup_peer_urls"] = lookup_peer_urls
        return {"ok": False, "detail": "Prekey bundle not found"}

    monkeypatch.setattr(main, "fetch_dm_prekey_bundle", _fetch)

    status, _body = _admin_request(
        "GET",
        "/api/mesh/dm/prekey-bundle",
        params={"lookup_token": "handle-4", "lookup_peer_url": ONION_PEER + "/"},
    )

    assert status == 200
    assert seen["lookup_token"] == "handle-4"
    assert seen["lookup_peer_urls"] == [ONION_PEER]


def test_connect_contact_runs_off_the_event_loop(client, monkeypatch):
    from services import openclaw_infonet

    seen: dict[str, object] = {}

    def _send_contact_request(**kwargs):
        try:
            asyncio.get_running_loop()
            seen["on_loop"] = True
        except RuntimeError:
            seen["on_loop"] = False
        seen["thread"] = threading.current_thread().name
        seen["lookup_peer_url"] = kwargs.get("lookup_peer_url")
        return {"ok": True, "detail": "sent"}

    monkeypatch.setattr(openclaw_infonet, "send_contact_request", _send_contact_request)

    response = client.post(
        "/api/wormhole/dm/connect-contact",
        json={"lookup_token": "handle-5", "lookup_peer_url": ONION_PEER, "note": "hi"},
    )
    body = response.json()

    assert response.status_code == 200, body
    assert body == {"ok": True, "detail": "sent"}
    assert seen["on_loop"] is False
    assert seen["lookup_peer_url"] == ONION_PEER


def test_run_async_works_inside_a_running_loop():
    from services.openclaw_infonet import _run_async

    async def _value():
        return 42

    async def _caller():
        return _run_async(_value())

    assert _run_async(_value()) == 42
    assert asyncio.run(_caller()) == 42

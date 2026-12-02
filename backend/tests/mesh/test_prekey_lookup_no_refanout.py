"""A DM key lookup from another node is answered locally, never re-fanned out."""

import asyncio

import main
from services.mesh import mesh_wormhole_prekey as prekey


def _request(headers: dict[str, str]):
    from starlette.requests import Request

    return Request(
        {
            "type": "http",
            "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
            "client": ("test", 12345),
            "method": "GET",
            "path": "/api/mesh/dm/prekey-bundle",
            "query_string": b"",
        }
    )


def test_peer_lookups_are_recognised():
    assert prekey.is_peer_originated_lookup({prekey.PEER_LOOKUP_HEADER: "1"})
    assert prekey.is_peer_originated_lookup({"user-agent": prekey._fleet_peer_lookup_user_agent()})
    assert prekey.is_peer_originated_lookup({"user-agent": "Mozilla/5.0 (compatible; ShadowbrokerMesh/1.0)"})
    assert not prekey.is_peer_originated_lookup({"user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0"})
    assert not prekey.is_peer_originated_lookup({})


def _capture(monkeypatch):
    captured = {}

    def _fetch(**kwargs):
        captured.update(kwargs)
        return {"ok": False, "detail": "Prekey bundle not found"}

    monkeypatch.setattr(main, "fetch_dm_prekey_bundle", _fetch)
    monkeypatch.setattr(main, "_check_scoped_auth", lambda *_a, **_k: (False, "no"))
    monkeypatch.setattr(main, "_is_debug_test_request", lambda *_a, **_k: False)
    return captured


def test_prekey_bundle_route_does_not_search_for_another_node(monkeypatch):
    captured = _capture(monkeypatch)
    asyncio.run(
        main.dm_get_prekey_bundle(
            _request({"User-Agent": prekey._fleet_peer_lookup_user_agent(), prekey.PEER_LOOKUP_HEADER: "1"}),
            lookup_token="tok",
        )
    )
    assert captured["allow_peer_lookup"] is False


def test_prekey_bundle_route_still_searches_for_the_local_user(monkeypatch):
    captured = _capture(monkeypatch)
    asyncio.run(
        main.dm_get_prekey_bundle(
            _request({"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0"}),
            lookup_token="tok",
        )
    )
    assert captured["allow_peer_lookup"] is True


def test_outgoing_fleet_lookup_marks_itself(monkeypatch):
    sent = {}

    class _Resp:
        content = b'{"ok": false, "detail": "Prekey bundle not found"}'

    def _http(method, url, headers=None, timeout=None):
        sent.update(headers or {})
        return _Resp()

    monkeypatch.setattr(prekey, "_peer_http_request", _http)
    prekey._try_public_prekey_lookup_peer("http://peer.example:8000", "lookup_token=tok", timeout=(1, 1))
    assert sent[prekey.PEER_LOOKUP_HEADER] == "1"

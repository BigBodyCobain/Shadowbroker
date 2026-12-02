"""The operator's own UI sees whether the private DM route is ready.

The Messages view waits for transport_tier before it polls or sends. The
status routes hid every field but a few from callers without the admin key,
so the UI (which reaches the backend through its proxy, without the key)
never saw the tier and said "connecting" forever. The proxy's operator-client
token now counts as the operator for these status views only.
"""

import asyncio

import pytest
from starlette.requests import Request

import auth
import main

ADMIN_KEY = "test-admin-key-for-status"


def _request(path: str, token: str = "") -> Request:
    headers = [(auth.OPERATOR_CLIENT_HEADER.lower().encode(), token.encode())] if token else []
    return Request(
        {
            "type": "http",
            "headers": headers,
            "client": ("203.0.113.9", 50000),
            "method": "GET",
            "path": path,
            "query_string": b"",
        }
    )


@pytest.fixture(autouse=True)
def _state(monkeypatch):
    monkeypatch.setattr(auth, "_current_admin_key", lambda: ADMIN_KEY)
    monkeypatch.setattr(main, "_check_scoped_auth", lambda *_a, **_k: (False, "no"))
    monkeypatch.setattr(main, "_is_debug_test_request", lambda *_a, **_k: False)
    monkeypatch.setattr(
        main,
        "get_wormhole_state",
        lambda: {"configured": True, "ready": True, "running": True, "arti_ready": True, "rns_ready": False},
    )
    monkeypatch.setattr(main, "_current_private_lane_tier", lambda *_a, **_k: "private_strong")


@pytest.mark.parametrize("route", ["api_wormhole_status", "api_wormhole_health", "api_get_wormhole_status"])
def test_operator_ui_sees_the_transport_tier(route):
    handler = getattr(main, route)
    token = auth.operator_client_token(ADMIN_KEY)
    result = asyncio.run(handler(_request("/api/wormhole/status", token)))
    assert result["transport_tier"] == "private_strong"


@pytest.mark.parametrize("route", ["api_wormhole_status", "api_wormhole_health", "api_get_wormhole_status"])
@pytest.mark.parametrize("token", ["", "0" * 64])
def test_others_still_get_the_redacted_view(route, token):
    handler = getattr(main, route)
    result = asyncio.run(handler(_request("/api/wormhole/status", token)))
    assert "transport_tier" not in result


def test_token_is_ignored_in_lan_mode(monkeypatch):
    monkeypatch.setattr(auth, "_lan_mode_enabled", lambda: True)
    token = auth.operator_client_token(ADMIN_KEY)
    result = asyncio.run(main.api_wormhole_status(_request("/api/wormhole/status", token)))
    assert "transport_tier" not in result

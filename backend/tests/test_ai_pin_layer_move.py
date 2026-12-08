"""Pins can be moved between pin layers after they are created (issue #782)."""

import os

import pytest

from services import ai_pin_store as store


@pytest.fixture()
def pin_store(monkeypatch):
    """An empty in-memory pin store that never writes pin_layers.json."""
    monkeypatch.setattr(store, "_pins", [])
    monkeypatch.setattr(store, "_layers", [])
    monkeypatch.setattr(store, "_save_to_disk", lambda: None)
    return store


def test_pin_moves_into_a_layer_and_back_to_ungrouped(pin_store):
    layer = pin_store.create_layer("Watch list")
    pin = pin_store.create_pin(10.0, 20.0, "Site A", source="user")
    assert pin["layer_id"] == ""

    moved = pin_store.update_pin(pin["id"], layer_id=layer["id"])
    assert moved["layer_id"] == layer["id"]
    counts = {item["id"]: item["pin_count"] for item in pin_store.get_layers()}
    assert counts[layer["id"]] == 1

    back = pin_store.update_pin(pin["id"], layer_id="")
    assert back["layer_id"] == ""
    counts = {item["id"]: item["pin_count"] for item in pin_store.get_layers()}
    assert counts[layer["id"]] == 0


def test_other_edits_leave_the_layer_alone(pin_store):
    layer = pin_store.create_layer("Watch list")
    pin = pin_store.create_pin(10.0, 20.0, "Site A", layer_id=layer["id"])
    edited = pin_store.update_pin(pin["id"], label="Site B")
    assert edited["label"] == "Site B"
    assert edited["layer_id"] == layer["id"]


def test_unknown_layer_is_refused_and_pin_is_unchanged(pin_store):
    pin = pin_store.create_pin(10.0, 20.0, "Site A")
    with pytest.raises(pin_store.PinLayerError, match="not found"):
        pin_store.update_pin(pin["id"], label="changed", layer_id="no-such-layer")
    assert pin_store.get_pin(pin["id"])["label"] == "Site A"
    assert pin_store.get_pin(pin["id"])["layer_id"] == ""


def test_feed_layer_is_refused(pin_store):
    feed = pin_store.create_layer("Feed", feed_url="https://example.invalid/feed.geojson")
    pin = pin_store.create_pin(10.0, 20.0, "Site A")
    with pytest.raises(pin_store.PinLayerError, match="feed"):
        pin_store.update_pin(pin["id"], layer_id=feed["id"])


def test_missing_pin_still_returns_none(pin_store):
    assert pin_store.update_pin("no-such-pin", layer_id="") is None


def _patch(client, url, body):
    from httpx import AsyncClient

    async def go():
        async with AsyncClient(
            transport=client._transport,
            base_url="http://test",
            headers={"X-Admin-Key": os.environ.get("ADMIN_KEY", "")},
        ) as ac:
            return await ac.patch(url, json=body)

    return client._loop.run_until_complete(go())


def test_patch_route_moves_pin_and_rejects_bad_layer(client, pin_store):
    layer = pin_store.create_layer("Watch list")
    pin = pin_store.create_pin(10.0, 20.0, "Site A")

    ok = _patch(client, f"/api/ai/pins/{pin['id']}", {"layer_id": layer["id"]})
    assert ok.status_code == 200, ok.text
    assert ok.json()["pin"]["layer_id"] == layer["id"]

    bad = _patch(client, f"/api/ai/pins/{pin['id']}", {"layer_id": "no-such-layer"})
    assert bad.status_code == 400
    assert "not found" in bad.json()["detail"]

    missing = _patch(client, "/api/ai/pins/no-such-pin", {"layer_id": ""})
    assert missing.status_code == 404

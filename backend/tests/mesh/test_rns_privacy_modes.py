"""Normal mode, maximum privacy, and the Tor-down Reticulum consent."""

import pytest

from services.mesh import mesh_privacy_policy as policy

TOR_DOWN = {"rns_enabled": True, "arti_ready": False, "rns_hub_link": "down", "rns_direct_fallback": "ask"}


def test_normal_mode_needs_tor_only_even_with_reticulum_on():
    state = {"rns_enabled": True, "arti_ready": True}
    assert policy.release_lane_required_tier("dm", wormhole_state=state) == "private_transitional"
    assert policy.release_lane_required_tier("gate", wormhole_state=state) == "private_transitional"


def test_max_privacy_needs_tor_and_reticulum():
    state = {"rns_enabled": True, "arti_ready": True, "max_privacy": True}
    assert policy.release_lane_required_tier("dm", wormhole_state=state) == "private_strong"
    decision = policy.evaluate_network_release("gate", "private_transitional", wormhole_state=state)
    assert decision.allowed is False
    assert decision.reason_code == "gate_release_waiting_for_private_strong"
    assert policy.evaluate_network_release("gate", "private_strong", wormhole_state=state).allowed


def test_tor_up_releases_without_asking():
    state = {"rns_enabled": True, "arti_ready": True, "rns_hub_link": "tor"}
    decision = policy.evaluate_network_release("dm", "private_transitional", wormhole_state=state)
    assert decision.allowed is True
    assert decision.reason_code == "release_floor_satisfied"


@pytest.mark.parametrize("lane", ["dm", "gate"])
def test_tor_down_waits_for_consent(lane):
    decision = policy.evaluate_network_release(lane, "private_control_only", wormhole_state=TOR_DOWN)
    assert decision.allowed is False
    assert decision.reason_code == f"{lane}_release_waiting_tor_down"
    # Even when Reticulum is up some other way (LAN), no consent = no send.
    decision = policy.evaluate_network_release(lane, "private_transitional", wormhole_state=TOR_DOWN)
    assert decision.allowed is False


def test_tor_down_after_consent_opens_link_then_sends():
    opening = policy.evaluate_network_release("dm", "private_control_only", relay_approved=True, wormhole_state=TOR_DOWN)
    assert opening.allowed is False
    assert opening.reason_code == "dm_release_opening_reticulum_direct"
    sent = policy.evaluate_network_release("dm", "private_transitional", relay_approved=True, wormhole_state=TOR_DOWN)
    assert sent.allowed is True
    assert sent.reason_code == "released_over_reticulum_without_tor"
    assert "IP address" in sent.plain_reason


def test_dont_ask_again_sends_without_item_approval():
    state = {**TOR_DOWN, "rns_direct_fallback": "always"}
    assert policy.evaluate_network_release("gate", "private_transitional", wormhole_state=state).allowed


def test_reticulum_still_over_tor_needs_no_consent():
    # Tor health checks failing while the hub tunnel still works over Tor.
    state = {**TOR_DOWN, "rns_hub_link": "tor"}
    assert policy.tor_down_needs_consent(state) is False


def test_max_privacy_never_offers_the_direct_link():
    state = {**TOR_DOWN, "max_privacy": True, "rns_direct_fallback": "always"}
    assert policy.tor_down_needs_consent(state) is False
    decision = policy.evaluate_network_release("dm", "private_transitional", wormhole_state=state)
    assert decision.allowed is False


def test_tor_down_overlay_asks_at_once_with_confirmed_always(tmp_path, monkeypatch):
    from services.mesh import mesh_private_outbox as outbox_mod

    outbox = outbox_mod.PrivateOutbox()
    monkeypatch.setattr(outbox, "_release_approval_enabled", lambda: True)
    outbox._items["i1"] = {"id": "i1", "lane": "gate", "release_state": "queued"}
    outbox.note_release_revalidation_failure("i1", reason_code="gate_release_waiting_tor_down", immediate=True)
    overlay = outbox._approval_overlay(outbox._items["i1"])
    assert overlay["required"] is True
    assert "IP address" in overlay["detail"]
    codes = [action["code"] for action in overlay["actions"]]
    assert codes == ["wait", "relay", "relay_always"]
    always = overlay["actions"][2]
    assert always["label"] == "Don't ask me again"
    assert always["confirm"].startswith("Are you sure?")


def test_settings_keep_new_keys_and_reject_unknown_fallback(tmp_path, monkeypatch):
    from services import wormhole_settings as ws

    monkeypatch.setattr(ws, "DATA_DIR", tmp_path)
    monkeypatch.setattr(ws, "WORMHOLE_FILE", tmp_path / "wormhole.json")
    monkeypatch.setattr(ws, "_cache", None)
    assert ws.read_wormhole_settings()["rns_direct_fallback"] == "ask"
    saved = ws.write_wormhole_settings(max_privacy=True, rns_direct_fallback="always")
    assert saved["max_privacy"] is True and saved["rns_direct_fallback"] == "always"
    # A later unrelated write keeps them.
    assert ws.write_wormhole_settings(anonymous_mode=True)["rns_direct_fallback"] == "always"
    assert ws.write_wormhole_settings(rns_direct_fallback="sometimes")["rns_direct_fallback"] == "ask"


class _Bridge:
    def __init__(self):
        self.active = False
        self.calls = []

    def direct_hub_active(self):
        return self.active

    def set_direct_hub(self, active):
        self.calls.append(active)
        self.active = active
        return active


def _worker_with_state(monkeypatch, state, approved_ids=()):
    from services import wormhole_supervisor
    from services.mesh import mesh_private_release_worker as worker_mod
    from services.mesh import mesh_rns

    bridge = _Bridge()
    monkeypatch.setattr(mesh_rns, "rns_bridge", bridge)
    monkeypatch.setattr(wormhole_supervisor, "get_wormhole_state", lambda: dict(state))
    worker = worker_mod.PrivateReleaseWorker()
    monkeypatch.setattr(worker, "_weaker_privacy_approved", lambda item_id, lane: item_id in approved_ids)
    return worker, bridge


def test_direct_link_opens_only_after_consent_and_closes_when_tor_returns(monkeypatch):
    items = [{"id": "a", "lane": "dm"}]
    worker, bridge = _worker_with_state(monkeypatch, TOR_DOWN)
    worker._sync_reticulum_direct_link(items)
    assert bridge.calls == []  # nobody agreed yet

    worker, bridge = _worker_with_state(monkeypatch, TOR_DOWN, approved_ids={"a"})
    worker._sync_reticulum_direct_link(items)
    assert bridge.calls == [True]

    # Tor is back: close it.
    from services import wormhole_supervisor

    monkeypatch.setattr(wormhole_supervisor, "get_wormhole_state", lambda: {**TOR_DOWN, "arti_ready": True})
    worker._sync_reticulum_direct_link(items)
    assert bridge.calls == [True, False]


def test_direct_link_with_dont_ask_again_needs_no_item(monkeypatch):
    worker, bridge = _worker_with_state(monkeypatch, {**TOR_DOWN, "rns_direct_fallback": "always"})
    worker._sync_reticulum_direct_link([])
    assert bridge.calls == [True]


def test_dms_use_tor_relay_in_normal_mode(monkeypatch):
    from services import wormhole_supervisor
    from services.mesh import mesh_private_dispatcher as dispatcher

    monkeypatch.setattr(dispatcher, "_max_privacy_enabled", lambda: False)
    monkeypatch.setattr(wormhole_supervisor, "get_wormhole_state", lambda: {"arti_ready": True})
    assert dispatcher._reticulum_carries_private_lanes() is False
    monkeypatch.setattr(wormhole_supervisor, "get_wormhole_state", lambda: dict(TOR_DOWN))
    assert dispatcher._reticulum_carries_private_lanes() is True
    monkeypatch.setattr(dispatcher, "_max_privacy_enabled", lambda: True)
    monkeypatch.setattr(wormhole_supervisor, "get_wormhole_state", lambda: {"arti_ready": True})
    assert dispatcher._reticulum_carries_private_lanes() is True


def test_max_privacy_gate_posts_are_not_served_over_tor(monkeypatch):
    from services.mesh import mesh_private_dispatcher as dispatcher
    from services.mesh.mesh_hashchain import private_gate_wire_events

    dispatcher._withheld_gate_event_ids.clear()
    dispatcher._withhold_gate_event("mine")
    try:
        wire = private_gate_wire_events([{"event_id": "mine"}, {"event_id": "relayed"}])
        assert [event["event_id"] for event in wire] == ["relayed"]
    finally:
        dispatcher._withheld_gate_event_ids.clear()


def _anon_dm_release(monkeypatch, *, rns_ready, hub_link):
    import copy

    from services.mesh import mesh_private_dispatcher as dispatcher
    from services.mesh.mesh_private_dispatcher import attempt_private_release

    direct, deposits = [], []
    monkeypatch.setattr(dispatcher, "_max_privacy_enabled", lambda: True)
    monkeypatch.setattr(
        "services.mesh.mesh_rns.rns_bridge.status", lambda: {"hub_link": hub_link, "private_dm_direct_ready": rns_ready}
    )
    monkeypatch.setattr(
        "services.mesh.mesh_rns.rns_bridge.send_private_dm",
        lambda **kwargs: direct.append(copy.deepcopy(kwargs)) or True,
    )
    monkeypatch.setattr(
        "services.mesh.mesh_dm_relay.dm_relay.deposit",
        lambda **kwargs: deposits.append(kwargs) or {"ok": True, "msg_id": kwargs["msg_id"]},
    )
    result = attempt_private_release(
        lane="dm",
        current_tier="private_strong",
        payload={
            "msg_id": "dm-max-anon",
            "sender_id": "alice",
            "recipient_id": "bob",
            "delivery_class": "request",
            "ciphertext": "ciphertext",
            "timestamp": 1,
        },
        secure_dm_enabled=lambda: True,
        rns_private_dm_ready=lambda: rns_ready,
        anonymous_dm_hidden_transport_enforced=lambda: True,
        anonymous_dm_hidden_transport_requested=lambda: True,
        apply_dm_relay_jitter=lambda: None,
    )
    return result, direct, deposits


def test_max_privacy_in_anonymous_mode_sends_dms_over_reticulum_inside_tor(monkeypatch):
    result, direct, deposits = _anon_dm_release(monkeypatch, rns_ready=True, hub_link="tor")
    assert result["ok"] is True
    assert result["selected_transport"] == "reticulum"
    assert len(direct) == 1 and deposits == []


def test_max_privacy_in_anonymous_mode_waits_instead_of_using_the_relay(monkeypatch):
    for ready, link in ((False, "tor"), (True, "direct")):
        result, direct, deposits = _anon_dm_release(monkeypatch, rns_ready=ready, hub_link=link)
        assert result["ok"] is False
        assert result["dispatch_reason"] == "max_privacy_waiting_for_reticulum"
        assert direct == [] and deposits == []

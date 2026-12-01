"""Reticulum transport: generated config, discovery, gossip and mailboxes."""

import json
import socket
import threading

from services.mesh import mesh_rns_transport as transport
from services.mesh.mesh_rns import RNSBridge, RNSMessage


def test_parse_host_port():
    assert transport.parse_host_port("abc.onion:4242") == ("abc.onion", 4242)
    assert transport.parse_host_port("tcp://node.example:5000/") == ("node.example", 5000)
    assert transport.parse_host_port("node.example") == ("node.example", 4242)
    assert transport.parse_host_port("") is None
    assert transport.parse_host_port("host:99999") is None


def test_node_config_links_hub_through_local_tunnel_only():
    text = transport.build_reticulum_config(hub_tunnel_port=40123)
    assert transport.CONFIG_MARKER in text
    assert "enable_transport = No" in text
    assert "target_host = 127.0.0.1" in text
    assert "target_port = 40123" in text
    # No LAN discovery and no listener unless asked for.
    assert "AutoInterface" not in text
    assert "TCPServerInterface" not in text


def test_hub_config_listens_and_forwards():
    text = transport.build_reticulum_config(hub_listen_port=4242)
    assert "enable_transport = Yes" in text
    assert "TCPServerInterface" in text
    assert "listen_port = 4242" in text
    assert "TCPClientInterface" not in text


def test_operator_config_is_left_alone(tmp_path):
    (tmp_path / "config").write_text("[reticulum]\n# mine\n", encoding="utf-8")
    assert transport.write_reticulum_config(tmp_path, "generated") is False
    assert (tmp_path / "config").read_text(encoding="utf-8") == "[reticulum]\n# mine\n"
    (tmp_path / "config").write_text(transport.CONFIG_MARKER + "\nold", encoding="utf-8")
    assert transport.write_reticulum_config(tmp_path, "new text") is True
    assert (tmp_path / "config").read_text(encoding="utf-8") == "new text"


def test_peer_directory_orders_expires_and_caps():
    directory = transport.PeerDirectory(max_peers=3, ttl_s=100)
    assert directory.note("aa" * 16, now=10) is True
    assert directory.note("aa" * 16, now=11) is False
    directory.note("bb" * 16, now=20)
    directory.note("cc" * 16, now=30)
    directory.note("dd" * 16, now=40)  # evicts the oldest
    assert directory.peers(now=41) == ["dd" * 16, "cc" * 16, "bb" * 16]
    assert directory.peers(now=125) == ["dd" * 16, "cc" * 16]
    assert directory.note("not-hex", now=1) is False


def test_announce_handler_only_accepts_this_network():
    found = []
    handler = transport.AnnounceHandler("shadowbroker.infonet", b"shadowbroker:net-a", found.append)
    handler.received_announce(bytes.fromhex("11" * 16), None, b"shadowbroker:net-b")
    handler.received_announce(bytes.fromhex("22" * 16), None, b"shadowbroker:net-a")
    assert found == ["22" * 16]


def test_tor_tunnel_pipes_through_the_upstream(monkeypatch):
    echo = socket.socket()
    echo.bind(("127.0.0.1", 0))
    echo.listen(1)

    def _echo():
        conn, _ = echo.accept()
        conn.sendall(conn.recv(100).upper())
        conn.close()

    threading.Thread(target=_echo, daemon=True).start()
    tunnel = transport.TorTunnel("hub.onion", 4242)
    monkeypatch.setattr(tunnel, "_open_upstream", lambda: socket.create_connection(echo.getsockname()))
    port = tunnel.start()
    try:
        client = socket.create_connection(("127.0.0.1", port), timeout=5)
        client.sendall(b"hello")
        assert client.recv(100) == b"HELLO"
        assert tunnel.last_connect_ok > 0
        client.close()
    finally:
        tunnel.stop()
        echo.close()


def _bridge_with_peers(peers):
    bridge = RNSBridge()
    bridge._enabled = True
    bridge._ready = True
    bridge._reticulum = object()
    for peer in peers:
        bridge._peer_dir.note(peer)
    return bridge


def test_discovered_peers_are_used_and_own_hash_excluded(monkeypatch):
    bridge = _bridge_with_peers(["aa" * 16, "bb" * 16])
    monkeypatch.setattr(bridge, "_local_hash", lambda: "bb" * 16)
    assert bridge._parse_peers() == ["aa" * 16]


def test_diffuse_sends_to_a_few_peers_not_everyone(monkeypatch):
    peers = [f"{i:02x}" * 16 for i in range(20)]
    bridge = _bridge_with_peers(peers)
    sent = []
    monkeypatch.setattr(bridge, "_send_to_peer", lambda peer, payload: sent.append(peer) or True)
    assert bridge._send_diffuse(b"x") == 3
    assert len(set(sent)) == 3


def test_gossip_passes_new_messages_on_with_a_shorter_ttl(monkeypatch):
    bridge = _bridge_with_peers(["aa" * 16, "bb" * 16, "cc" * 16, "dd" * 16])
    sent = []
    monkeypatch.setattr(bridge, "_send_to_peer", lambda peer, payload: sent.append(json.loads(payload)) or True)
    envelope = {"msg_id": "m1", "ciphertext": "c", "timestamp": 1}
    message = RNSMessage(
        msg_type="private_dm",
        body={"mailbox_key": "k1", "envelope": envelope},
        meta={"message_id": "private_dm:m1", "dandelion": {"phase": "diffuse"}, "ttl": 2},
    ).encode()
    bridge._on_packet(message)
    assert len(sent) == 3
    assert all(item["meta"]["ttl"] == 1 for item in sent)
    # The same message again is not passed on twice.
    bridge._on_packet(message)
    assert len(sent) == 3
    # ttl 0 is stored but not passed on.
    sent.clear()
    last_hop = RNSMessage(
        msg_type="private_dm",
        body={"mailbox_key": "k2", "envelope": {**envelope, "msg_id": "m2"}},
        meta={"message_id": "private_dm:m2", "dandelion": {"phase": "diffuse"}, "ttl": 0},
    ).encode()
    bridge._on_packet(last_hop)
    assert sent == []
    assert bridge._dm_mailboxes["k2"][0]["msg_id"] == "m2"


def test_mailbox_request_serves_stored_dms():
    bridge = _bridge_with_peers([])
    bridge._store_private_dm("k1", {"msg_id": "m1", "ciphertext": "c", "timestamp": 9e9})
    response = json.loads(bridge._mailbox_request("/mailbox", json.dumps({"keys": ["k1", "k9"]}).encode(), 0, 0, None, 0))
    assert [item["msg_id"] for item in response["items"]["k1"]] == ["m1"]
    assert "k9" not in response["items"]


def test_pulled_dm_is_not_delivered_twice(monkeypatch):
    from services.mesh.mesh_rns import _blind_mailbox_key

    bridge = _bridge_with_peers(["aa" * 16])
    blinded = _blind_mailbox_key("mailbox-secret")
    bridge._store_private_dm(blinded, {"msg_id": "m1", "ciphertext": "c", "timestamp": 9e9})
    items, _more = bridge.collect_private_dm(["mailbox-secret"])
    assert [item["msg_id"] for item in items] == ["m1"]
    assert blinded in bridge._watched_mailboxes

    class _Sender:
        def request(self, peer, path, data, timeout_s=0):
            assert json.loads(data)["keys"] == [blinded]
            return json.dumps(
                {"items": {blinded: [{"msg_id": "m1", "ciphertext": "c", "timestamp": 9e9},
                                     {"msg_id": "m2", "ciphertext": "c", "timestamp": 9e9}]}}
            ).encode()

    bridge._sender = _Sender()
    monkeypatch.setattr(bridge, "network_ready", lambda: True)
    assert bridge._pull_mailboxes() == 1
    items, _more = bridge.collect_private_dm(["mailbox-secret"])
    assert [item["msg_id"] for item in items] == ["m2"]


def test_status_ready_means_network_reachable(monkeypatch):
    bridge = _bridge_with_peers([])
    monkeypatch.setattr(bridge, "_online_interfaces", lambda: [object()])
    assert bridge.status()["ready"] is False  # linked, but no peers known yet
    bridge._peer_dir.note("aa" * 16)
    status = bridge.status()
    assert status["ready"] is True
    assert status["private_dm_direct_ready"] is True
    monkeypatch.setattr(bridge, "_online_interfaces", lambda: [])
    assert bridge.status()["ready"] is False


def test_rns_gate_publish_carries_the_ledger_link(monkeypatch):
    from services.mesh import mesh_hashchain

    bridge = _bridge_with_peers([])
    sent = []
    monkeypatch.setattr(bridge, "_seen", lambda _message_id: False)
    monkeypatch.setattr(bridge, "_maybe_rotate_session", lambda: None)
    monkeypatch.setattr(bridge, "_local_hash", lambda: "abcd1234")
    monkeypatch.setattr(bridge, "_pick_stem_peer", lambda: None)
    monkeypatch.setattr(bridge, "_send_diffuse", lambda payload, exclude=None: sent.append(payload) or 1)
    monkeypatch.setattr(mesh_hashchain, "build_gate_wire_ref", lambda gate_id, event, peer_url="": "ref")
    event = {
        "event_id": "a" * 64,
        "prev_hash": "c" * 64,
        "timestamp": 1.0,
        "node_id": "!sb_sender",
        "sequence": 3,
        "signature": "b" * 128,
        "payload": {"gate": "general-talk", "ciphertext": "x", "format": "mls1"},
    }
    bridge._publish_gate_event_now("general-talk", event)
    assert json.loads(sent[0])["body"]["event"]["prev_hash"] == "c" * 64


def test_ledger_append_does_not_send_or_consume_a_gate_post(monkeypatch):
    bridge = _bridge_with_peers(["aa" * 16])
    sent = []
    monkeypatch.setattr(bridge, "_publish_now", lambda event, message_id: sent.append(message_id))
    monkeypatch.setattr(bridge, "_queue_event", lambda event: sent.append(event.get("event_id")))
    gate_event = {"event_id": "e" * 64, "event_type": "gate_message", "payload": {"gate": "g"}}
    bridge.publish_event(gate_event)
    assert sent == []
    # The release worker's later gate publish is not mistaken for a duplicate.
    assert bridge._seen("e" * 64) is False
    bridge.publish_event({"event_id": "f" * 64, "event_type": "message", "payload": {}})
    assert sent


def test_rns_gate_post_keeps_the_ledger_event_id_checkable(monkeypatch):
    from services.mesh import mesh_hashchain
    from services.mesh.mesh_hashchain import ChainEvent, NETWORK_ID, _private_gate_chain_event_id
    from services.mesh.mesh_protocol import normalize_payload

    payload = normalize_payload(
        "gate_message",
        {"gate": "general-talk", "ciphertext": "c1", "format": "mls1", "transport_lock": "private_strong"},
    )
    assert payload["nonce"] == "" and payload["sender_ref"] == ""  # empty fields are hashed too
    ledger = ChainEvent(
        prev_hash="c" * 64,
        event_type="gate_message",
        node_id="!sb_sender",
        payload=payload,
        timestamp=1700000000.0,
        sequence=4,
        network_id=NETWORK_ID,
    )
    event = {**ledger.to_dict(), "payload": {**payload, "_local_plaintext": "secret"}}

    bridge = _bridge_with_peers([])
    sent = []
    monkeypatch.setattr(bridge, "_seen", lambda _message_id: False)
    monkeypatch.setattr(bridge, "_maybe_rotate_session", lambda: None)
    monkeypatch.setattr(bridge, "_local_hash", lambda: "abcd1234")
    monkeypatch.setattr(bridge, "_pick_stem_peer", lambda: None)
    monkeypatch.setattr(bridge, "_send_diffuse", lambda payload, exclude=None: sent.append(payload) or 1)
    monkeypatch.setattr(mesh_hashchain, "build_gate_wire_ref", lambda gate_id, event, peer_url="": "ref")
    bridge._publish_gate_event_now("general-talk", event)

    wire = json.loads(sent[0])["body"]["event"]
    assert "gate" not in wire["payload"] and "_local_plaintext" not in wire["payload"]
    # What the receiver rebuilds before storing (see _on_packet); it keeps
    # gate_ref, which the ledger id check ignores.
    received = dict(wire)
    received_payload = dict(wire["payload"])
    assert received_payload["gate_ref"] == "ref"
    received_payload["gate"] = "general-talk"
    received["payload"] = received_payload
    assert _private_gate_chain_event_id(received) == ledger.event_id


def test_new_hub_tunnel_connection_triggers_a_fresh_announce(monkeypatch):
    from types import SimpleNamespace

    from services.mesh import mesh_rns

    bridge = _bridge_with_peers([])
    clock = {"now": 1000.0}
    announces = []
    sleeps = {"n": 0}

    class _Stop(Exception):
        pass

    def _sleep(_seconds):
        sleeps["n"] += 1
        clock["now"] += 5.0
        if sleeps["n"] == 3:
            # The hub restarted: the tunnel reconnects while the interface
            # never looked offline to the loop.
            bridge._tunnel.last_connect_ok = clock["now"]
        if sleeps["n"] > 20:
            raise _Stop()

    def _announce():
        announces.append(clock["now"])
        bridge._last_announce = clock["now"]

    bridge._tunnel = SimpleNamespace(last_connect_ok=900.0)
    monkeypatch.setattr(mesh_rns.time, "time", lambda: clock["now"])
    monkeypatch.setattr(mesh_rns.time, "sleep", _sleep)
    monkeypatch.setattr(bridge, "_online_interfaces", lambda: [object()])
    monkeypatch.setattr(bridge, "_announce", _announce)
    monkeypatch.setattr(bridge, "_pull_mailboxes", lambda: 0)
    try:
        bridge._network_loop()
    except _Stop:
        pass
    # One announce when the link first came up, one after the reconnect
    # (held to the 30 s floor), none in between from the 900 s timer.
    assert len(announces) == 2
    assert announces[1] - announces[0] >= 30.0

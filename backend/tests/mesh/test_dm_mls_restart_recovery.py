"""Secure mail keeps working across backend restarts.

- The receiver restarts after publishing its key package but before the
  sender's welcome arrives: it still joins and reads the message.
- The sender restarts with a session the peer has not answered yet: later
  mail still reaches the peer.
- A peer that did lose the key package (older build, wiped data) publishes a
  new one; the sender starts over from it and the peer rejoins, even if it
  had joined the old session. A replayed old welcome cannot roll it back.
- Resetting one contact clears its MLS session.
"""

import pytest

from tests.mesh.test_dm_mls_durable_state import _fresh_dm_mls_state


def _restart(dm_mls):
    dm_mls.reset_dm_mls_state(clear_privacy_core=True, clear_persistence=False)


def _requires_key_package_persistence(dm_mls):
    if not hasattr(dm_mls._privacy_client()._library, "privacy_core_export_dm_state_with_identities"):
        pytest.skip("privacy-core build predates key package persistence")


def test_receiver_restart_between_publish_and_welcome(tmp_path, monkeypatch):
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    _requires_key_package_persistence(dm_mls)
    bob_bundle = dm_mls.export_dm_key_package_for_alias("bob")
    assert bob_bundle["ok"] is True

    _restart(dm_mls)  # bob's node restarts; his bundle is still published

    initiated = dm_mls.initiate_dm_session("alice", "bob", bob_bundle)
    assert initiated["ok"] is True
    encrypted = dm_mls.encrypt_dm("alice", "bob", "sent while bob restarted")
    assert encrypted["ok"] is True

    _restart(dm_mls)  # and once more before he reads it

    accepted = dm_mls.accept_dm_session("bob", "alice", initiated["welcome"])
    assert accepted["ok"] is True
    decrypted = dm_mls.decrypt_dm("bob", "alice", encrypted["ciphertext"], encrypted["nonce"])
    assert decrypted["ok"] is True
    assert decrypted["plaintext"] == "sent while bob restarted"


def test_sender_restart_before_peer_answers(tmp_path, monkeypatch):
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    bob_bundle = dm_mls.export_dm_key_package_for_alias("bob")
    initiated = dm_mls.initiate_dm_session("alice", "bob", bob_bundle)
    first = dm_mls.encrypt_dm("alice", "bob", "first")
    assert first["ok"] is True

    _restart(dm_mls)

    assert dm_mls.session_awaiting_peer("alice", "bob") is True
    second = dm_mls.encrypt_dm("alice", "bob", "second")
    assert second["ok"] is True
    welcome = dm_mls.pending_session_welcome("alice", "bob", bob_bundle["welcome_dh_pub"])
    assert welcome
    assert dm_mls.accept_dm_session("bob", "alice", welcome)["ok"] is True
    for message, expected in ((first, "first"), (second, "second")):
        out = dm_mls.decrypt_dm("bob", "alice", message["ciphertext"], message["nonce"])
        assert out["ok"] is True
        assert out["plaintext"] == expected
    assert initiated["ok"] is True


def test_session_joined_as_dm_identity_survives_restart(tmp_path, monkeypatch):
    # The receiver joins as its node's DM identity ("bob-root") while the
    # session is keyed by the per-contact alias ("bob"). Loading used to
    # keep only sessions whose local alias had its own identity, so this one
    # vanished on restart and the next reply had to start a new session.
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    bundle = dm_mls.export_dm_key_package_for_alias("bob-root")
    initiated = dm_mls.initiate_dm_session("alice", "bob", bundle)
    root_secret = dm_mls._seal_keypair_for_alias("bob-root")["private_key"]
    accepted = dm_mls.accept_dm_session(
        "bob", "alice", initiated["welcome"], local_dh_secret=root_secret, identity_alias="bob-root"
    )
    assert accepted["ok"] is True
    first = dm_mls.encrypt_dm("alice", "bob", "before restart")
    assert dm_mls.decrypt_dm("bob", "alice", first["ciphertext"], first["nonce"])["ok"] is True

    _restart(dm_mls)

    assert dm_mls.has_dm_session("bob", "alice")["exists"] is True
    reply = dm_mls.encrypt_dm("bob", "alice", "reply after restart")
    assert reply["ok"] is True
    out = dm_mls.decrypt_dm("alice", "bob", reply["ciphertext"], reply["nonce"])
    assert out["ok"] is True
    assert out["plaintext"] == "reply after restart"


def test_rereading_an_old_message_after_restart_keeps_the_session(tmp_path, monkeypatch):
    # The mailbox still holds mail already read; after a restart the client
    # reads it again. MLS refuses (its key is spent), which used to be taken
    # as a stale restored session and wiped the conversation.
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    bundle = dm_mls.export_dm_key_package_for_alias("bob")
    initiated = dm_mls.initiate_dm_session("alice", "bob", bundle)
    assert dm_mls.accept_dm_session("bob", "alice", initiated["welcome"])["ok"] is True
    old = dm_mls.encrypt_dm("alice", "bob", "already read")
    assert dm_mls.decrypt_dm("bob", "alice", old["ciphertext"], old["nonce"])["ok"] is True

    _restart(dm_mls)

    again = dm_mls.decrypt_dm("bob", "alice", old["ciphertext"], old["nonce"])
    assert again["ok"] is False
    assert again["detail"] == "dm_mls_decrypt_failed"
    assert dm_mls.has_dm_session("bob", "alice")["exists"] is True
    fresh = dm_mls.encrypt_dm("alice", "bob", "new mail")
    out = dm_mls.decrypt_dm("bob", "alice", fresh["ciphertext"], fresh["nonce"])
    assert out["ok"] is True
    assert out["plaintext"] == "new mail"

    # And it survives the next restart too.
    _restart(dm_mls)
    reply = dm_mls.encrypt_dm("bob", "alice", "reply")
    assert dm_mls.decrypt_dm("alice", "bob", reply["ciphertext"], reply["nonce"])["plaintext"] == "reply"


def test_new_peer_key_package_restarts_session_and_peer_rejoins(tmp_path, monkeypatch):
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    first_bundle = dm_mls.export_dm_key_package_for_alias("bob")
    first_init = dm_mls.initiate_dm_session("alice", "bob", first_bundle)
    assert dm_mls.accept_dm_session("bob", "alice", first_init["welcome"])["ok"] is True
    one = dm_mls.encrypt_dm("alice", "bob", "one")
    assert dm_mls.decrypt_dm("bob", "alice", one["ciphertext"], one["nonce"])["plaintext"] == "one"

    # Same key package: nothing to do.
    assert dm_mls.initiator_session_needs_rekey("alice", "bob", first_bundle["mls_key_package"]) is False

    # Bob now publishes a different key package and never answered alice.
    second_bundle = dm_mls.export_dm_key_package_for_alias("bob")
    assert dm_mls.initiator_session_needs_rekey("alice", "bob", second_bundle["mls_key_package"]) is True
    assert dm_mls.drop_dm_session("alice", "bob") is True
    second_init = dm_mls.initiate_dm_session("alice", "bob", second_bundle)
    assert second_init["ok"] is True
    two = dm_mls.encrypt_dm("alice", "bob", "two")

    # Bob's old session cannot read it; the welcome riding along rejoins him.
    assert dm_mls.decrypt_dm("bob", "alice", two["ciphertext"], two["nonce"])["ok"] is False
    rejoined = dm_mls.rejoin_dm_session_from_welcome(
        "bob", "alice", second_init["welcome"], two["ciphertext"], two["nonce"]
    )
    assert rejoined["ok"] is True
    assert rejoined["plaintext"] == "two"

    three = dm_mls.encrypt_dm("alice", "bob", "three")
    assert dm_mls.decrypt_dm("bob", "alice", three["ciphertext"], three["nonce"])["plaintext"] == "three"

    # Replaying either welcome cannot move bob back to another session.
    for welcome in (first_init["welcome"], second_init["welcome"]):
        replay = dm_mls.rejoin_dm_session_from_welcome("bob", "alice", welcome, one["ciphertext"])
        assert replay["ok"] is False
    four = dm_mls.encrypt_dm("alice", "bob", "four")
    assert dm_mls.decrypt_dm("bob", "alice", four["ciphertext"], four["nonce"])["plaintext"] == "four"


def test_answered_session_is_never_rekeyed(tmp_path, monkeypatch):
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    first_bundle = dm_mls.export_dm_key_package_for_alias("bob")
    init = dm_mls.initiate_dm_session("alice", "bob", first_bundle)
    assert dm_mls.accept_dm_session("bob", "alice", init["welcome"])["ok"] is True
    reply = dm_mls.encrypt_dm("bob", "alice", "hi alice")
    assert dm_mls.decrypt_dm("alice", "bob", reply["ciphertext"], reply["nonce"])["ok"] is True

    newer = dm_mls.export_dm_key_package_for_alias("bob")
    assert dm_mls.session_awaiting_peer("alice", "bob") is False
    assert dm_mls.initiator_session_needs_rekey("alice", "bob", newer["mls_key_package"]) is False


def test_session_saved_before_digests_is_rekeyed_once(tmp_path, monkeypatch):
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    bundle = dm_mls.export_dm_key_package_for_alias("bob")
    dm_mls.initiate_dm_session("alice", "bob", bundle)
    dm_mls._SESSIONS[dm_mls._session_id("alice", "bob")].peer_key_package_digest = ""
    assert dm_mls.initiator_session_needs_rekey("alice", "bob", bundle["mls_key_package"]) is True


def test_rekey_lookup_is_rate_limited(tmp_path, monkeypatch):
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    assert dm_mls.rekey_check_due("alice", "bob") is True
    assert dm_mls.rekey_check_due("alice", "bob") is False
    assert dm_mls.rekey_check_due("alice", "carol") is True


def test_contact_reset_clears_mls_session(tmp_path, monkeypatch):
    dm_mls, _ = _fresh_dm_mls_state(tmp_path, monkeypatch)
    import main

    bundle = dm_mls.export_dm_key_package_for_alias("bob")
    assert dm_mls.initiate_dm_session("alice", "bob", bundle)["ok"] is True
    monkeypatch.setattr(main, "_resolve_dm_aliases", lambda **_kwargs: ("alice", "bob"))
    monkeypatch.setattr(main, "reset_wormhole_dm_ratchet", lambda peer_id=None: {"ok": True})

    result = main._reset_wormhole_dm_contact("!sb_peer")

    assert result == {"ok": True, "mls_session_cleared": True}
    assert dm_mls.has_dm_session("alice", "bob")["exists"] is False
    assert main._reset_wormhole_dm_contact("") == {"ok": True}

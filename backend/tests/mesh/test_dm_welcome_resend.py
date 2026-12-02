"""Mail on a session we started carries its welcome until the peer answers.

The MLS welcome used to ride only on the very first message. When that send
failed after sealing (peer offline, relay refused), every later message went
out without it, and the peer could never join the session to read any of
them.
"""

from unittest.mock import patch

import pytest

from services.mesh import mesh_dm_mls as mls


class _Client:
    def dm_session_welcome(self, handle):
        return b"welcome-for-%d" % handle

    def dm_decrypt(self, handle, ciphertext):
        return ciphertext


@pytest.fixture
def session(monkeypatch):
    binding = mls._SessionBinding(
        session_id=mls._session_id("me", "peer"),
        local_alias="me",
        remote_alias="peer",
        role="initiator",
        session_handle=7,
        created_at=1,
    )
    monkeypatch.setattr(mls, "_SESSIONS", {binding.session_id: binding})
    monkeypatch.setattr(mls, "_load_state", lambda: None)
    monkeypatch.setattr(mls, "_save_state", lambda: None)
    monkeypatch.setattr(mls, "_privacy_client", lambda: _Client())
    monkeypatch.setattr(mls, "_seal_welcome_for_public_key", lambda payload, pub: b"sealed:" + payload)
    monkeypatch.setattr(mls, "_require_private_transport", lambda: (True, ""))
    monkeypatch.setattr(mls, "_unpad_plaintext", lambda data: data)
    monkeypatch.setattr(mls, "_lock_dm_format", lambda *a, **k: None)
    return binding


def test_initiator_resends_welcome_until_the_peer_answers(session):
    welcome = mls.pending_session_welcome("me", "peer", "peer-dh")
    assert mls._unb64(welcome) == b"sealed:welcome-for-7"

    assert mls.decrypt_dm("me", "peer", mls._b64(b"hi"), "")["ok"] is True
    assert session.peer_confirmed is True
    assert mls.pending_session_welcome("me", "peer", "peer-dh") == ""


def test_no_welcome_from_the_joining_side_or_without_a_key(session):
    assert mls.pending_session_welcome("me", "peer", "") == ""
    session.role = "responder"
    assert mls.pending_session_welcome("me", "peer", "peer-dh") == ""
    assert mls.pending_session_welcome("me", "stranger", "peer-dh") == ""


def test_confirmation_survives_a_restart(session):
    session.peer_confirmed = True
    assert mls._serialize_session(session)["peer_confirmed"] is True

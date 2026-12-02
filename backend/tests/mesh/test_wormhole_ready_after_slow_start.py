"""A wormhole child that answers after connect_wormhole stopped waiting is ready."""

from services import wormhole_supervisor as sup


class _Alive:
    pid = 4242

    def poll(self):
        return None


def test_child_that_answers_late_is_ready(monkeypatch):
    status = {"ready": False, "pid": 4242, "transport_active": "tor_arti"}
    written = {}
    monkeypatch.setattr(sup, "_PROCESS", _Alive())
    monkeypatch.setattr(sup, "read_wormhole_settings", lambda: {"enabled": True, "transport": "tor_arti"})
    monkeypatch.setattr(sup, "read_wormhole_status", lambda: dict(status))
    monkeypatch.setattr(sup, "write_wormhole_status", lambda **kw: written.update(kw))
    monkeypatch.setattr(sup, "_probe_ready", lambda timeout_s=1.5: True)

    state = sup._current_runtime_state()

    assert state["running"] is True
    assert state["ready"] is True
    assert written.get("ready") is True


def test_child_that_never_answers_stays_not_ready(monkeypatch):
    status = {"ready": False, "pid": 4242}
    written = {}
    monkeypatch.setattr(sup, "_PROCESS", _Alive())
    monkeypatch.setattr(sup, "read_wormhole_settings", lambda: {"enabled": True})
    monkeypatch.setattr(sup, "read_wormhole_status", lambda: dict(status))
    monkeypatch.setattr(sup, "write_wormhole_status", lambda **kw: written.update(kw))
    monkeypatch.setattr(sup, "_probe_ready", lambda timeout_s=1.5: False)

    state = sup._current_runtime_state()

    assert state["running"] is True
    assert state["ready"] is False
    assert written.get("ready") is False

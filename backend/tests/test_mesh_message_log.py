"""Opt-in Meshtastic message history (#786)."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from services import mesh_message_log
from services.config import get_settings
from services.mesh_message_log import MeshMessageLog, create_message_log


def _msg(text, *, to="broadcast", age_hours=0.0):
    sent = datetime.now(timezone.utc) - timedelta(hours=age_hours)
    return {"from": "!aabbccdd", "to": to, "text": text, "timestamp": sent.isoformat().replace("+00:00", "Z")}


def _texts(log):
    return [m["text"] for m in log]


@pytest.fixture
def path(tmp_path):
    return tmp_path / "data" / "mesh_messages.jsonl"


@pytest.fixture
def settings_env(monkeypatch, tmp_path):
    monkeypatch.setenv("SB_DATA_DIR", str(tmp_path))
    get_settings.cache_clear()
    yield monkeypatch
    monkeypatch.undo()
    get_settings.cache_clear()


def test_off_by_default_and_writes_nothing(settings_env, tmp_path):
    settings_env.delenv("MESH_MESSAGE_HISTORY_ENABLED", raising=False)
    log = create_message_log()
    log.appendleft(_msg("hello"))
    assert log.maxlen == 500
    assert _texts(log) == ["hello"]
    assert list(tmp_path.iterdir()) == []


def test_enabled_bridge_shows_the_same_history_after_a_restart(settings_env, tmp_path):
    from services.sigint_bridge import MeshtasticBridge

    settings_env.setenv("MESH_MESSAGE_HISTORY_ENABLED", "true")
    settings_env.setenv("MESH_MESSAGE_HISTORY_MAX", "3")
    bridge = MeshtasticBridge()
    for text in ("one", "two", "three", "four"):
        assert bridge.append_text_message(_msg(text))
    assert _texts(MeshtasticBridge().messages) == ["four", "three", "two"]
    assert (tmp_path / mesh_message_log.HISTORY_FILENAME).is_file()


def test_direct_messages_are_never_written(path):
    log = MeshMessageLog(10, path=path)
    log.appendleft(_msg("secret", to="!11223344"))
    log.appendleft(_msg("public"))
    assert _texts(log) == ["public", "secret"]
    assert "secret" not in path.read_text(encoding="utf-8")
    assert _texts(MeshMessageLog(10, path=path)) == ["public"]


def test_direct_messages_stay_out_of_the_file_when_it_is_compacted(path):
    log = MeshMessageLog(2, path=path)
    for i in range(4):
        log.appendleft(_msg(f"m{i}"))
    log.appendleft(_msg("secret", to="!11223344"))
    log.appendleft(_msg("last"))
    assert [json.loads(line)["text"] for line in path.read_text(encoding="utf-8").splitlines()] == ["last"]


def test_expired_messages_are_dropped_on_load_and_while_running(path):
    log = MeshMessageLog(10, path=path)
    log.appendleft(_msg("old", age_hours=30))
    log.appendleft(_msg("recent", age_hours=1))
    aged = MeshMessageLog(10, max_age_hours=24, path=path)
    assert _texts(aged) == ["recent"]
    assert "old" not in path.read_text(encoding="utf-8")

    running = MeshMessageLog(10, max_age_hours=24)
    running.appendleft(_msg("old", age_hours=30))
    running.appendleft(_msg("new"))
    assert _texts(running) == ["new"]


def test_file_stays_bounded(path):
    log = MeshMessageLog(5, path=path)
    for i in range(200):
        log.appendleft(_msg(f"m{i}"))
        assert len(path.read_text(encoding="utf-8").splitlines()) <= 10
    assert _texts(MeshMessageLog(5, path=path)) == [f"m{i}" for i in range(199, 194, -1)]


def test_damaged_lines_are_skipped(path):
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(_msg("good")) + '\n[1]\n{"from": "!aa', encoding="utf-8")
    log = MeshMessageLog(5, path=path)
    log.appendleft(_msg("olá 📡"))
    assert _texts(MeshMessageLog(5, path=path)) == ["olá 📡", "good"]


def test_a_write_failure_keeps_the_feed_and_warns_once(tmp_path, caplog):
    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    log = MeshMessageLog(5, path=blocker / "mesh_messages.jsonl")
    caplog.clear()
    log.appendleft(_msg("a"))
    log.appendleft(_msg("b"))
    assert _texts(log) == ["b", "a"]
    assert len([r for r in caplog.records if "not saved" in r.message]) == 1


@pytest.mark.parametrize("configured,expected", [("0", 1), ("-5", 1), ("999999999", 20_000)])
def test_message_limit_is_clamped(settings_env, configured, expected):
    settings_env.setenv("MESH_MESSAGE_HISTORY_MAX", configured)
    assert create_message_log().maxlen == expected

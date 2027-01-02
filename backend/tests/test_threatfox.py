"""ThreatFox layer: family aggregation and Auth-Key gating."""

import pytest

from services.fetchers import threatfox as tf


class _Resp:
    def __init__(self, status_code, payload=None):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        return self._payload


ENTRIES = [
    {"malware": ["Amadey"], "first_seen_iso_8601": "2026-12-18T10:00:00.000000Z"},
    {"malware": ["Amadey", "QakBot"], "first_seen_iso_8601": "2026-12-19T08:00:00.000000Z"},
    {"malware": "Lumma", "first_seen_iso_8601": "2026-12-17T08:00:00.000000Z"},
    {"malware": [], "first_seen_iso_8601": "2026-12-19T09:00:00.000000Z"},
    {"no_malware": True},
    "garbage",
]


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    monkeypatch.setitem(tf.latest_data, "threat_families", {})
    monkeypatch.setattr(tf, "is_any_active", lambda *_: True)
    monkeypatch.setenv("ABUSECH_AUTH_KEY", "test-key")


def test_aggregate_counts_and_newest_seen():
    families = tf.aggregate_families(ENTRIES)
    by_family = {f["family"]: f for f in families}
    assert by_family["Amadey"]["ioc_count"] == 2
    assert by_family["Amadey"]["newest_seen"] == "2026-12-19"
    assert by_family["QakBot"]["ioc_count"] == 1
    assert by_family["Lumma"]["newest_seen"] == "2026-12-17"
    assert families[0]["family"] == "Amadey"


def test_aggregate_tolerates_non_list():
    assert tf.aggregate_families(None) == []


def test_fetch_stores_summary(monkeypatch):
    captured = []

    def fake(url, *args, **kwargs):
        captured.append((url, kwargs.get("headers")))
        return _Resp(200, ENTRIES)

    monkeypatch.setattr(tf, "fetch_with_curl", fake)
    families = tf.fetch_threat_families()
    assert {f["family"] for f in families} == {"Amadey", "QakBot", "Lumma"}
    payload = tf.latest_data["threat_families"]
    assert payload["total_iocs"] == len(ENTRIES)
    assert captured[0][1]["Auth-Key"] == "test-key"


def test_missing_key_disables_fetch(monkeypatch):
    monkeypatch.delenv("ABUSECH_AUTH_KEY")
    called = []
    monkeypatch.setattr(tf, "fetch_with_curl", lambda *a, **k: called.append(a))
    assert tf.fetch_threat_families() == []
    assert called == []


def test_http_error_keeps_empty_summary(monkeypatch):
    monkeypatch.setattr(tf, "fetch_with_curl", lambda *a, **k: _Resp(401))
    assert tf.fetch_threat_families() == []
    payload = tf.latest_data["threat_families"]
    assert payload["families"] == []
    assert payload["total_iocs"] == 0

"""ransomware.live layer: victim normalisation and group/country summary."""

import pytest

from services.fetchers import ransomware_live as rl


class _Resp:
    def __init__(self, status_code, payload=None):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        return self._payload


ENTRIES = [
    {"victim": "Banlaw", "group": "EndZone", "country": "au",
     "activity": "Professional Services",
     "attackdate": "2026-12-19T02:52:17+00:00", "discovered": "2026-12-19T02:52:18+00:00",
     "url": "https://www.ransomware.live/id/x"},
    {"victim": "Acme", "group": "LockBit", "country": "US", "activity": None,
     "attackdate": "2026-12-18T00:00:00+00:00", "discovered": "2026-12-18T12:00:00+00:00",
     "url": "https://www.ransomware.live/id/y"},
    {"victim": "", "group": "", "country": "XX"},
    "garbage",
    {"victim": "Solo", "group": "", "country": "de"},
]


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    monkeypatch.setitem(rl.latest_data, "ransomware_victims", {})
    monkeypatch.setattr(rl, "is_any_active", lambda *_: True)


def test_normalise_drops_nameless_rows_and_uppercases_countries():
    victims = rl.normalise_victims(ENTRIES)
    assert [v["victim"] for v in victims] == ["Banlaw", "Acme", "Solo"]
    assert victims[0]["country"] == "AU"
    assert victims[2]["group"] == "unknown"
    assert all(v["source"] == "ransomware.live" for v in victims)


def test_normalise_tolerates_non_list():
    assert rl.normalise_victims(None) == []
    assert rl.normalise_victims({"a": 1}) == []


def test_fetch_stores_summary(monkeypatch):
    monkeypatch.setattr(rl, "fetch_with_curl", lambda *a, **k: _Resp(200, ENTRIES))
    victims = rl.fetch_ransomware_victims()
    assert len(victims) == 3
    payload = rl.latest_data["ransomware_victims"]
    assert payload["total"] == 3
    assert payload["groups"] == {"EndZone": 1, "LockBit": 1, "unknown": 1}
    assert payload["countries"] == {"AU": 1, "US": 1, "DE": 1}
    assert payload["newest_seen"] == "2026-12-19T02:52:18+00:00"
    assert payload["source"] == "ransomware.live"


def test_fetch_failure_keeps_empty_summary(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("upstream down")

    monkeypatch.setattr(rl, "fetch_with_curl", boom)
    victims = rl.fetch_ransomware_victims()
    assert victims == []
    payload = rl.latest_data["ransomware_victims"]
    assert payload["total"] == 0
    assert payload["source"] == "ransomware.live"


def test_inactive_layer_skips_fetch(monkeypatch):
    monkeypatch.setattr(rl, "is_any_active", lambda *_: False)
    called = []
    monkeypatch.setattr(rl, "fetch_with_curl", lambda *a, **k: called.append(a))
    assert rl.fetch_ransomware_victims() == []
    assert called == []

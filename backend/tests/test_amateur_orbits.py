"""The amateur-satellite (TinyGS) layer reads one published orbit file and computes positions itself."""

import math
from datetime import datetime, timedelta, timezone

import pytest
from sgp4.api import WGS72, Satrec, jday
from sgp4.exporter import export_tle

from services import tinygs_fetcher


def _tle(norad: int, days_old: float = 0.5, incl: float = 97.5, raan: float = 40.0, ma: float = 10.0):
    """A sun-synchronous ~550 km orbit with its epoch ``days_old`` days ago."""
    epoch = datetime.now(timezone.utc) - timedelta(days=days_old)
    jd, fr = jday(epoch.year, epoch.month, epoch.day, epoch.hour, epoch.minute, epoch.second)
    rec = Satrec()
    rec.sgp4init(
        WGS72, "i", norad, (jd + fr) - 2433281.5, 2.0e-5, 0.0, 0.0, 0.0012,
        math.radians(90.0), math.radians(incl), math.radians(ma),
        15.2 * 2 * math.pi / 1440.0, math.radians(raan),
    )
    return export_tle(rec)


def _doc(*sats):
    return {"schema": 1, "generated_at": "2026-12-15T12:00:00Z", "source": "test", "sats": list(sats)}


class _Resp:
    def __init__(self, payload, status=200):
        self._payload = payload
        self.status_code = status
        self.content = b"x" * 100

    def raise_for_status(self):
        if self.status_code >= 400:
            import requests

            raise requests.HTTPError(f"{self.status_code}")

    def json(self):
        return self._payload


@pytest.fixture(autouse=True)
def fresh_state(monkeypatch, tmp_path):
    monkeypatch.setattr(tinygs_fetcher, "_CACHE_PATH", tmp_path / "amateur_orbits.json")
    monkeypatch.setattr(tinygs_fetcher, "_orbits", {"sats": None, "generated_at": "", "next_fetch": 0.0})
    monkeypatch.setattr(tinygs_fetcher, "_satrecs", {})
    monkeypatch.setattr(tinygs_fetcher, "_last_result", [])
    monkeypatch.delenv("SB_ORBITS_URL", raising=False)
    return tmp_path


def test_places_published_satellites_and_carries_their_orbits(monkeypatch):
    l1, l2 = _tle(90001)
    asked = []

    def fake_get(url, **kwargs):
        asked.append(url)
        return _Resp(_doc({"norad": "90001", "name": "TESTSAT-1", "tle1": l1, "tle2": l2}))

    monkeypatch.setattr(tinygs_fetcher.requests, "get", fake_get)
    sats = tinygs_fetcher.fetch_tinygs_satellites()

    assert asked == [tinygs_fetcher.ORBITS_URL_DEFAULT]  # nothing else: no CelesTrak, no TinyGS
    assert len(sats) == 1
    s = sats[0]
    assert s["name"] == "TESTSAT-1" and s["norad_id"] == "90001"
    assert s["tle1"] == l1 and s["tle2"] == l2
    assert -90 <= s["lat"] <= 90 and -180 <= s["lng"] <= 180
    assert 450 < s["alt_km"] < 650
    assert 13000 < s["speed_knots"] < 15500  # ~7 km/s ground speed
    assert s["pos_ts"] > 0


def test_fetches_the_file_at_most_twice_a_day(monkeypatch):
    l1, l2 = _tle(90002)
    calls = []
    monkeypatch.setattr(
        tinygs_fetcher.requests, "get",
        lambda url, **kw: calls.append(url) or _Resp(_doc({"norad": "90002", "name": "T2", "tle1": l1, "tle2": l2})),
    )
    for _ in range(5):
        assert tinygs_fetcher.fetch_tinygs_satellites()
    assert len(calls) == 1


def test_uses_the_saved_copy_when_the_site_is_unreachable(monkeypatch):
    l1, l2 = _tle(90003)
    monkeypatch.setattr(
        tinygs_fetcher.requests, "get",
        lambda url, **kw: _Resp(_doc({"norad": "90003", "name": "T3", "tle1": l1, "tle2": l2})),
    )
    assert tinygs_fetcher.fetch_tinygs_satellites()
    assert tinygs_fetcher._CACHE_PATH.exists()

    # A fresh start (new process) with the site down still has the satellites.
    tinygs_fetcher._orbits.update({"sats": None, "next_fetch": 0.0})
    tinygs_fetcher._last_result.clear()

    def down(url, **kw):
        import requests

        raise requests.ConnectionError("blocked")

    monkeypatch.setattr(tinygs_fetcher.requests, "get", down)
    sats = tinygs_fetcher.fetch_tinygs_satellites()
    assert [s["name"] for s in sats] == ["T3"]


def test_drops_orbits_too_old_to_trust_and_rejects_non_orbit_files(monkeypatch):
    fresh, stale = _tle(90004), _tle(90005, days_old=30)
    monkeypatch.setattr(
        tinygs_fetcher.requests, "get",
        lambda url, **kw: _Resp(_doc(
            {"norad": "90004", "name": "FRESH", "tle1": fresh[0], "tle2": fresh[1]},
            {"norad": "90005", "name": "STALE", "tle1": stale[0], "tle2": stale[1]},
        )),
    )
    assert [s["name"] for s in tinygs_fetcher.fetch_tinygs_satellites()] == ["FRESH"]
    assert tinygs_fetcher._valid({"schema": 2, "sats": []}) is None
    assert tinygs_fetcher._valid({"schema": 1, "sats": [{"name": "x", "tle1": "short", "tle2": "short"}]}) is None


def test_orbits_url_can_be_overridden(monkeypatch):
    monkeypatch.setenv("SB_ORBITS_URL", "https://example.test/orbits.json")
    assert tinygs_fetcher._orbits_url() == "https://example.test/orbits.json"

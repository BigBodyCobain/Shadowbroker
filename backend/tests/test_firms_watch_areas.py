"""Every fire in the watch areas is kept, and routine heat is told from new heat."""

from types import SimpleNamespace

import pytest

from services.fetchers import _store
from services.fetchers import earth_observation as eo

HEADER = "latitude,longitude,bright_ti4,acq_date,acq_time,confidence,frp,daynight\n"
TEHRAN = (35.7, 51.4)
FLARE = (31.0, 49.6)


def _csv(*rows):
    return HEADER + "".join(
        f"{lat},{lng},330,{day},2316,nominal,{frp},N\n" for lat, lng, frp, day in rows
    )


@pytest.fixture
def nasa(monkeypatch):
    """A fake FIRMS server: file name -> body, and the list of files asked for."""
    files: dict[str, str] = {}
    asked: list[str] = []

    def fetch(url, timeout=0, **_):
        name = url.rsplit("/", 1)[-1]
        asked.append(name)
        return SimpleNamespace(status_code=200 if name in files else 503, text=files.get(name, ""))

    monkeypatch.setattr(eo, "fetch_with_curl", fetch)
    monkeypatch.setattr(eo, "_firms_rows", {})
    monkeypatch.setattr(eo, "_firms_history", {})
    monkeypatch.setattr(eo, "_firms_published", 0)
    monkeypatch.setattr(eo, "_firms_country_merged", 0)
    monkeypatch.setattr(eo, "_FIRMS_WORLD_LIMIT", 3)
    monkeypatch.setitem(_store.active_layers, "firms", True)
    monkeypatch.setitem(_store.latest_data, "firms_fires", [])
    strong = [(-10.0, 20.0 + i, 500.0 + i, "2027-01-01") for i in range(5)]
    files["J1_VIIRS_C2_Global_24h.csv"] = _csv(*strong, (*TEHRAN, 0.9, "2027-01-01"))
    files["J2_VIIRS_C2_Global_24h.csv"] = _csv((*FLARE, 1.2, "2027-01-01"), (-10.0, 50.0, 2.0, "2027-01-01"))
    for path in eo._FIRMS_HISTORY_FILES:
        files[path.rsplit("/", 1)[-1]] = _csv((0.0, 0.0, 1.0, "2026-12-28"))
    files["J1_VIIRS_C2_Russia_Asia_7d.csv"] = _csv(
        *[(FLARE[0] + 0.006, FLARE[1], 1.0, f"2026-12-{d}") for d in (28, 29, 30, 30)],
        (*FLARE, 1.0, "2027-01-01"),
        (*TEHRAN, 1.0, "2027-01-01"),
    )
    return SimpleNamespace(files=files, asked=asked)


def _at(place):
    return [f for f in _store.latest_data["firms_fires"] if (f["lat"], f["lng"]) == place]


def test_faint_fires_in_watch_areas_survive_the_world_ranking(nasa):
    eo.fetch_firms_fires()
    fires = _store.latest_data["firms_fires"]
    assert len(_at(TEHRAN)) == 1 and len(_at(FLARE)) == 1
    # Elsewhere only the strongest stay.
    assert sorted(f["frp"] for f in fires if f["lat"] < 0) == [502.0, 503.0, 504.0]


def test_earlier_days_tell_a_gas_flare_from_new_heat(nasa):
    eo.fetch_firms_fires()
    assert _at(FLARE)[0]["earlier_days"] == 3  # 28, 29 and 30 December; not today
    assert _at(TEHRAN)[0]["earlier_days"] == 0
    assert all("earlier_days" not in f for f in _store.latest_data["firms_fires"] if f["lat"] < 0)


def test_no_verdict_without_the_whole_history(nasa):
    del nasa.files["J1_VIIRS_C2_Russia_Asia_7d.csv"]
    eo.fetch_firms_fires()
    assert "earlier_days" not in _at(FLARE)[0]


def test_nasa_is_asked_once_per_half_hour(nasa, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(eo.time, "monotonic", lambda: clock[0])
    eo.fetch_firms_fires()
    first = len(nasa.asked)
    eo.fetch_firms_fires()
    assert len(nasa.asked) == first
    clock[0] += eo._FIRMS_REFRESH_S
    eo.fetch_firms_fires()
    assert sorted(nasa.asked[first:]) == ["J1_VIIRS_C2_Global_24h.csv", "J2_VIIRS_C2_Global_24h.csv"]
    assert len(_at(TEHRAN)) == 1


def test_an_outage_keeps_the_fires_already_shown(nasa, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(eo.time, "monotonic", lambda: clock[0])
    eo.fetch_firms_fires()
    shown = list(_store.latest_data["firms_fires"])
    nasa.files.clear()
    clock[0] += eo._FIRMS_REFRESH_S
    eo.fetch_firms_fires()
    assert _store.latest_data["firms_fires"] == shown


def test_keyed_country_fires_never_push_out_a_watch_area_fire(nasa, monkeypatch):
    monkeypatch.setenv("FIRMS_MAP_KEY", "test")
    eo.fetch_firms_fires()
    nasa.files["1"] = _csv(*[(60.0 + i / 50, 100.0, 900.0, "2027-01-01") for i in range(1500)])
    eo.fetch_firms_country_fires()
    assert len(_at(TEHRAN)) == 1
    assert sum(f["lat"] >= 60 for f in _store.latest_data["firms_fires"]) == 1000
    eo.fetch_firms_country_fires()  # nothing newly published, so nothing more is added
    assert sum(f["lat"] >= 60 for f in _store.latest_data["firms_fires"]) == 1000

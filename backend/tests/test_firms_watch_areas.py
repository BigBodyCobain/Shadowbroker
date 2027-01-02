"""Recent fires in the watch areas: every one kept, live ones added, routine heat marked."""

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from services import network_utils
from services.fetchers import _store
from services.fetchers import earth_observation as eo

HEADER = "latitude,longitude,bright_ti4,acq_date,acq_time,satellite,confidence,frp,daynight\n"
TEHRAN = (35.7, 51.4)
FLARE = (31.0, 49.6)
NOW = datetime(2027, 1, 2, 5, 0, tzinfo=timezone.utc)


def _csv(*rows, sat="N20", conf="nominal"):
    lines = []
    for lat, lng, frp, day, *time in rows:
        lines.append(f"{lat},{lng},330,{day},{time[0] if time else 2316},{sat},{conf},{frp},N\n")
    return HEADER + "".join(lines)


@pytest.fixture
def nasa(monkeypatch):
    """A fake FIRMS server: end of the address -> body, and the addresses asked for."""
    files: dict[str, str] = {}
    asked: list[str] = []
    clock = SimpleNamespace(mono=1000.0, utc=NOW)

    def fetch(url, timeout=0, **_):
        name = url.split("/csv/", 1)[-1]
        asked.append(name)
        body = files.get(name)
        return SimpleNamespace(status_code=503 if body is None else 200, text=body or "")

    monkeypatch.setattr(eo, "fetch_with_curl", fetch)
    for cache in ("_firms_rows", "_firms_history", "_firms_live", "_firms_live_history"):
        monkeypatch.setattr(eo, cache, {})
    monkeypatch.setattr(eo, "_FIRMS_WORLD_LIMIT", 3)
    monkeypatch.setattr(eo, "_FIRMS_WATCH_AREAS", {"middle_east": (12.0, 42.5, 25.5, 63.5)})
    monkeypatch.setattr(eo.time, "monotonic", lambda: clock.mono)
    monkeypatch.setattr(eo, "_utc_now", lambda: clock.utc)
    monkeypatch.delenv("FIRMS_MAP_KEY", raising=False)
    monkeypatch.setitem(_store.active_layers, "firms", True)
    monkeypatch.setitem(_store.latest_data, "firms_fires", [])
    strong = [(-10.0, 20.0 + i, 500.0 + i, "2027-01-01") for i in range(5)]
    files["J1_VIIRS_C2_Global_24h.csv"] = _csv(*strong, (*TEHRAN, 0.9, "2027-01-01"))
    files["J2_VIIRS_C2_Global_24h.csv"] = _csv(
        (*FLARE, 1.2, "2027-01-01"), (-10.0, 50.0, 2.0, "2027-01-01")
    )
    for path in eo._FIRMS_HISTORY_FILES:
        files[path.rsplit("/", 1)[-1]] = _csv((0.0, 0.0, 1.0, "2026-12-28"))
    files["J1_VIIRS_C2_Russia_Asia_7d.csv"] = _csv(
        *[(FLARE[0] + 0.006, FLARE[1], 1.0, f"2026-12-{d}") for d in (28, 29, 30, 30)],
        (*FLARE, 1.0, "2027-01-01"),
        (*TEHRAN, 1.0, "2027-01-01"),
    )
    return SimpleNamespace(files=files, asked=asked, clock=clock)


LIVE = "secret/GOES_NRT/25.5,12.0,63.5,42.5/2"


@pytest.fixture
def live(nasa, monkeypatch):
    monkeypatch.setenv("FIRMS_MAP_KEY", "secret")
    nasa.files[LIVE] = _csv(
        (35.72, 50.92, 20.0, "2027-01-02", 118),
        (35.73, 50.93, 14.0, "2027-01-02", 418),
        (*FLARE, 90.0, "2027-01-02", 417),
        (36.50, 50.00, 10.0, "2027-01-01", 900),
        sat="Met12",
        conf="0.644",
    )
    for day in ("2026-12-26", "2026-12-28", "2026-12-30"):
        nasa.files[f"{LIVE}/{day}"] = _csv((*FLARE, 90.0, day), sat="Met12", conf="0.9")
    return nasa


def _fires():
    return _store.latest_data["firms_fires"]


def _at(place):
    return [f for f in _fires() if (f["lat"], f["lng"]) == place]


def test_faint_fires_in_watch_areas_survive_the_world_ranking(nasa):
    eo.fetch_firms_fires()
    assert len(_at(TEHRAN)) == 1 and len(_at(FLARE)) == 1
    # Elsewhere only the strongest stay.
    assert sorted(f["frp"] for f in _fires() if f["lat"] < 0) == [502.0, 503.0, 504.0]


def test_old_fires_leave_the_map(nasa):
    nasa.files["J1_VIIRS_C2_Global_24h.csv"] = _csv(
        (-10.0, 20.0, 500.0, "2026-12-31", 2300),
        (-10.0, 21.0, 100.0, "2027-01-01", 600),
        (*TEHRAN, 0.9, "2027-01-01", 1300),
        (35.0, 51.0, 0.9, "2027-01-01", 1500),
    )
    eo.fetch_firms_fires()
    assert {(f["lat"], f["lng"]) for f in _fires()} == {(-10.0, 21.0), (35.0, 51.0), FLARE}


def test_earlier_days_tell_a_gas_flare_from_new_heat(nasa):
    eo.fetch_firms_fires()
    assert _at(FLARE)[0]["earlier_days"] == 3  # 28, 29 and 30 December; not the same day
    assert _at(TEHRAN)[0]["earlier_days"] == 0
    assert all("earlier_days" not in f for f in _fires() if f["lat"] < 0)


def test_no_verdict_without_the_whole_history(nasa):
    del nasa.files["J1_VIIRS_C2_Russia_Asia_7d.csv"]
    eo.fetch_firms_fires()
    assert "earlier_days" not in _at(FLARE)[0]


def test_history_that_cannot_be_refreshed_is_dropped(nasa, monkeypatch):
    eo.fetch_firms_fires()
    assert "earlier_days" in _at(FLARE)[0]
    del nasa.files["J1_VIIRS_C2_Russia_Asia_7d.csv"]
    nasa.clock.mono += 2 * eo._FIRMS_HISTORY_REFRESH_S
    eo.fetch_firms_fires()
    assert "earlier_days" not in _at(FLARE)[0]


def test_nasa_is_asked_once_per_half_hour(nasa):
    eo.fetch_firms_fires()
    first = len(nasa.asked)
    eo.fetch_firms_fires()
    assert len(nasa.asked) == first
    nasa.clock.mono += eo._FIRMS_REFRESH_S
    eo.fetch_firms_fires()
    assert sorted(nasa.asked[first:]) == ["J1_VIIRS_C2_Global_24h.csv", "J2_VIIRS_C2_Global_24h.csv"]
    assert len(_at(TEHRAN)) == 1


def test_an_outage_keeps_recent_fires_and_lets_them_age_out(nasa):
    eo.fetch_firms_fires()
    shown = list(_fires())
    nasa.files.clear()
    nasa.clock.mono += eo._FIRMS_REFRESH_S
    eo.fetch_firms_fires()
    assert _fires() == shown
    nasa.clock.utc = datetime(2027, 1, 3, 5, 0, tzinfo=timezone.utc)
    eo.fetch_firms_fires()
    assert _fires() == []


def test_live_fires_are_one_entry_per_patch_as_last_seen(live):
    eo.fetch_firms_fires()
    found = [f for f in _fires() if f.get("live")]
    assert len(found) == 2  # the 09:00 one is too old
    karaj = next(f for f in found if f["lat"] == 35.73)
    assert (karaj["acq_time"], karaj["first_time"], karaj["frp"]) == ("418", "118", 14.0)
    assert (karaj["satellite"], karaj["confidence"]) == ("Meteosat-12", "64%")
    assert karaj["earlier_days"] == 0
    flare = next(f for f in found if f["lat"] == FLARE[0])
    assert flare["earlier_days"] == 3


def test_live_fires_get_no_verdict_until_the_week_is_known(live):
    del live.files[f"{LIVE}/2026-12-28"]
    eo.fetch_firms_fires()
    assert not any("earlier_days" in f for f in _fires() if f.get("live"))


def test_live_feed_is_asked_every_ten_minutes(live):
    eo.fetch_firms_fires()
    live.clock.mono += eo._FIRMS_LIVE_REFRESH_S
    eo.fetch_firms_fires()
    assert live.asked.count(LIVE) == 2
    assert live.asked.count(f"{LIVE}/2026-12-28") == 1


def test_an_error_page_is_not_an_empty_list(live):
    eo.fetch_firms_fires()
    live.files[LIVE] = "Invalid day range. Expects [1..2]."
    live.clock.mono += eo._FIRMS_LIVE_REFRESH_S
    eo.fetch_firms_fires()
    assert any(f.get("live") for f in _fires())


def test_the_key_stays_out_of_the_log(live, caplog):
    live.files.clear()
    eo.fetch_firms_fires()
    assert "HTTP 503" in caplog.text
    assert "secret" not in caplog.text


@pytest.mark.parametrize("curl_allowed", [False, True])
def test_a_failed_download_does_not_log_the_address(monkeypatch, caplog, curl_allowed):
    url = "https://firms.example/api/area/csv/secret/GOES_NRT"

    def fail(*_, **__):
        raise network_utils.requests.ConnectionError(f"no route to {url}")

    def hang(cmd, **_):
        raise network_utils.subprocess.TimeoutExpired(cmd, 1)

    monkeypatch.setattr(network_utils._session, "get", fail)
    monkeypatch.setattr(network_utils.subprocess, "run", hang)
    monkeypatch.setattr(network_utils, "external_curl_fallback_enabled", lambda: curl_allowed)
    monkeypatch.setattr(network_utils, "_domain_fail_cache", {})
    monkeypatch.setattr(network_utils, "_circuit_breaker", {})
    network_utils.fetch_with_curl(url)
    assert "firms.example" in caplog.text
    assert "secret" not in caplog.text

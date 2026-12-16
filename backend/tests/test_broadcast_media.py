"""Live TV + broadcast radio fetchers: filtering and shaping."""

import pytest

from services.fetchers import broadcast


def test_live_tv_keeps_only_safe_news_streams_grouped_by_country():
    channels = [
        {"id": "News1.fr", "name": "News One", "country": "FR", "categories": ["news"], "is_nsfw": False, "closed": None},
        {"id": "Gen.fr", "name": "General", "country": "FR", "categories": ["general"], "is_nsfw": False, "closed": None},
        {"id": "Old.fr", "name": "Closed", "country": "FR", "categories": ["news"], "is_nsfw": False, "closed": "2020-01-01"},
        {"id": "UKNews.uk", "name": "UK News", "country": "UK", "categories": ["news"], "is_nsfw": False, "closed": None},
    ]
    streams = [
        {"channel": "News1.fr", "url": "https://cdn.example.fr/news/720.m3u8", "quality": "720p", "labels": []},
        {"channel": "News1.fr", "url": "https://cdn.example.fr/news/1080.m3u8", "quality": "1080p", "labels": []},
        {"channel": "News1.fr", "url": "http://cdn.example.fr/plain.m3u8", "quality": "1080p", "labels": []},
        {"channel": "News1.fr", "url": "https://203.0.113.5/live.m3u8", "quality": "1080p", "labels": []},
        {"channel": "News1.fr", "url": "https://relay.duckdns.org/live.m3u8", "quality": "1080p", "labels": []},
        {"channel": "News1.fr", "url": "https://cdn.example.fr/ua.m3u8", "user_agent": "Mozilla", "labels": []},
        {"channel": "Gen.fr", "url": "https://cdn.example.fr/gen.m3u8", "labels": []},
        {"channel": "Old.fr", "url": "https://cdn.example.fr/old.m3u8", "labels": []},
        {"channel": "UKNews.uk", "url": "https://cdn.example.co.uk/uk.m3u8", "labels": ["Geo-blocked"]},
    ]
    countries = {c["country"]: c for c in broadcast.build_live_tv_countries(channels, streams)}

    assert set(countries) == {"FR", "GB"}  # iptv-org "UK" is mapped to ISO "GB"
    fr = countries["FR"]
    assert fr["channel_count"] == 1
    urls = [s["url"] for s in fr["channels"][0]["streams"]]
    assert urls == ["https://cdn.example.fr/news/1080.m3u8", "https://cdn.example.fr/news/720.m3u8"]
    assert isinstance(fr["lat"], (int, float)) and isinstance(fr["lng"], (int, float))
    assert countries["GB"]["channels"][0]["streams"][0]["geo_blocked"] is True


def test_radio_rows_need_https_and_real_coordinates():
    rows = [
        {"stationuuid": "a", "name": "Good", "url_resolved": "https://s.example/a", "geo_lat": 10.5, "geo_long": 20.25,
         "countrycode": "us", "tags": "news,talk,local,extra", "favicon": "http://insecure/icon.png", "bitrate": 128},
        {"stationuuid": "a", "name": "Duplicate", "url_resolved": "https://s.example/a", "geo_lat": 1, "geo_long": 1},
        {"stationuuid": "b", "name": "Plain http", "url_resolved": "http://s.example/b", "url": "http://s.example/b", "geo_lat": 1, "geo_long": 1},
        {"stationuuid": "c", "name": "Null island", "url_resolved": "https://s.example/c", "geo_lat": 0, "geo_long": 0},
        {"stationuuid": "d", "name": "No geo", "url_resolved": "https://s.example/d", "geo_lat": None, "geo_long": None},
    ]
    stations = broadcast.normalize_radio_stations(rows)
    assert [s["id"] for s in stations] == ["a"]
    good = stations[0]
    assert good["country"] == "US"
    assert good["tags"] == ["news", "talk", "local"]
    assert good["favicon"] is None


def test_radio_picker_keeps_stations_without_coordinates():
    from services.fetchers.broadcast import normalize_radio_stations

    rows = [
        {"stationuuid": "a", "name": "No Geo FM", "url_resolved": "https://s.example/a", "countrycode": "fr"},
        {"stationuuid": "b", "name": "Plain http", "url_resolved": "http://s.example/b", "countrycode": "fr"},
    ]
    assert normalize_radio_stations(rows) == []
    picked = normalize_radio_stations(rows, require_geo=False)
    assert [s["id"] for s in picked] == ["a"]
    assert picked[0]["lat"] is None and picked[0]["lng"] is None
    assert picked[0]["country"] == "FR"


def test_radio_country_list_merges_and_drops_empty():
    from services.fetchers.broadcast import build_radio_country_list

    rows = [
        {"name": "France", "iso_3166_1": "FR", "stationcount": 10},
        {"name": "France (alt)", "iso_3166_1": "fr", "stationcount": 5},
        {"name": "Nowhere", "iso_3166_1": "XX", "stationcount": 0},
        {"name": "Bad", "iso_3166_1": "1", "stationcount": 9},
    ]
    out = build_radio_country_list(rows)
    assert [c["code"] for c in out] == ["FR"]
    assert out[0]["count"] == 15


def test_radio_country_lookup_rejects_bad_codes():
    import pytest
    from services.fetchers.broadcast import get_radio_stations_for_country

    for bad in ["", "USA", "1A", "../"]:
        with pytest.raises(ValueError):
            get_radio_stations_for_country(bad)


def test_unofficial_relay_hosts_are_dropped():
    from services.fetchers.broadcast import _is_acceptable_stream_url

    assert not _is_acceptable_stream_url("https://jmp2.uk/plu-123.m3u8")
    assert not _is_acceptable_stream_url("https://x.duckdns.org/live.m3u8")
    assert not _is_acceptable_stream_url("https://203.0.113.5/live.m3u8")
    assert _is_acceptable_stream_url("https://vs-hls-push-ww-live.akamaized.net/x/master.m3u8")


@pytest.fixture
def fresh(monkeypatch):
    """No lists yet, and no memory of earlier fetches."""
    monkeypatch.setattr(broadcast, "_last_fetch", {"live_tv": 0.0, "radio_stations": 0.0})
    monkeypatch.setattr(broadcast, "_last_failure", {"live_tv": 0.0, "radio_stations": 0.0})
    monkeypatch.setitem(broadcast.latest_data, "live_tv", [])
    monkeypatch.setitem(broadcast.latest_data, "radio_stations", [])
    monkeypatch.setattr("services.fetchers._store.is_any_active", lambda *_: True)
    clock = {"t": 1_000_000.0}
    monkeypatch.setattr(broadcast.time, "time", lambda: clock["t"])
    asked = []

    def down(url, **_):
        asked.append(url)
        raise ConnectionError("down")

    monkeypatch.setattr(broadcast, "_get_json", down)
    return clock, asked


def test_an_outage_upstream_is_not_hammered(fresh):
    clock, asked = fresh
    for _ in range(12):  # an hour of five-minute refresh cycles
        broadcast.fetch_live_tv()
        broadcast.fetch_radio_stations()
        clock["t"] += 299
    assert len(asked) == 2  # one attempt each
    clock["t"] += 60
    broadcast.fetch_live_tv()
    assert len(asked) == 3


def test_the_player_says_so_when_there_is_no_channel_list(fresh):
    clock, asked = fresh
    for _ in range(3):
        with pytest.raises(ConnectionError):
            broadcast.get_tv_guide()
    assert len(asked) == 1  # pressing retry at once does not ask again
    clock["t"] += 61
    with pytest.raises(ConnectionError):
        broadcast.get_tv_guide()
    assert len(asked) == 2

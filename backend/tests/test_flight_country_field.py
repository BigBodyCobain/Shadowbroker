from services.fetchers import flights as flights_module
from services.fetchers._store import latest_data, _data_lock


def _publish(monkeypatch, record):
    monkeypatch.setattr(flights_module, "lookup_route", lambda _: None)
    monkeypatch.setattr(flights_module, "lookup_aircraft_type", lambda _: "")
    with _data_lock:
        latest_data["flights"] = []
    flights_module._classify_and_publish([record])
    with _data_lock:
        return list(latest_data.get("flights", []))


def test_published_flight_country_comes_from_the_address_block(monkeypatch):
    monkeypatch.setattr(flights_module, "lookup_country", lambda hex_: "United States" if hex_ == "ad7701" else "")
    published = _publish(
        monkeypatch,
        {
            "hex": "ad7701",
            "flight": "JBU711",
            "r": "N967JT",
            "t": "A321",
            "lat": 40.0,
            "lon": -100.0,
            "alt_baro": 36000,
            "gs": 401.6,
        },
    )
    assert len(published) == 1
    assert published[0]["registration"] == "N967JT"
    assert published[0]["country"] == "United States"


def test_published_flight_country_is_empty_for_unknown_address(monkeypatch):
    monkeypatch.setattr(flights_module, "lookup_country", lambda _: "")
    published = _publish(
        monkeypatch,
        {"hex": "500000", "flight": "XYZ1", "r": "ZZ-ABC", "t": "A321", "lat": 40.0, "lon": -100.0, "alt_baro": 36000, "gs": 400.0},
    )
    assert published[0]["country"] == ""

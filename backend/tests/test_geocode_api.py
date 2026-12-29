from unittest.mock import patch


def test_geocode_search_proxy(client):
    with patch("services.geocode.search_geocode") as mock_search:
        mock_search.return_value = [{"label": "Denver, CO, USA", "lat": 39.7392, "lng": -104.9903}]
        r = client.get("/api/geocode/search?q=denver&limit=1")
        assert r.status_code == 200
        data = r.json()
        assert data["count"] == 1
        assert data["results"][0]["label"] == "Denver, CO, USA"


def test_geocode_reverse_proxy(client):
    with patch("services.geocode.reverse_geocode") as mock_reverse:
        mock_reverse.return_value = {"label": "Boulder, CO, USA"}
        r = client.get("/api/geocode/reverse?lat=40.01499&lng=-105.27055")
        assert r.status_code == 200
        data = r.json()
        assert data["label"] == "Boulder, CO, USA"


def test_geocode_search_passes_through_extent_fields(client):
    with patch("services.geocode.search_geocode") as mock_search:
        mock_search.return_value = [
            {
                "label": "Monaco",
                "lat": 43.7311,
                "lng": 7.4197,
                "bbox": ["43.5165358", "43.7519173", "7.4090279", "7.5329917"],
                "place_rank": 4,
                "addresstype": "country",
            }
        ]
        r = client.get("/api/geocode/search?q=monaco&limit=1")
        assert r.status_code == 200
        result = r.json()["results"][0]
        assert result["bbox"] == [
            "43.5165358",
            "43.7519173",
            "7.4090279",
            "7.5329917",
        ]
        assert result["place_rank"] == 4


def test_geocode_search_tolerates_missing_extent_fields(client):
    """local_only results and older cache entries carry no extent data."""
    with patch("services.geocode.search_geocode") as mock_search:
        mock_search.return_value = [{"label": "Denver", "lat": 39.7392, "lng": -104.9903}]
        r = client.get("/api/geocode/search?q=denver&limit=1")
        assert r.status_code == 200
        assert "bbox" not in r.json()["results"][0]


def test_search_geocode_falls_back_to_photon_for_addresses_and_countries():
    from unittest.mock import MagicMock
    from services import geocode as gc

    gc._cache.clear()
    photon_resp = MagicMock(
        status_code=200,
        json=lambda: {
            "features": [
                {
                    "geometry": {"coordinates": [-77.0365, 38.8977]},
                    "properties": {
                        "name": "White House",
                        "housenumber": "1600",
                        "street": "Pennsylvania Avenue NW",
                        "city": "Washington",
                        "state": "District of Columbia",
                        "country": "United States",
                        "type": "house",
                        "extent": [-77.0375, 38.8982, -77.0355, 38.8972],
                    },
                },
                {
                    "geometry": {"coordinates": [138.2529, 36.2048]},
                    "properties": {
                        "name": "Japan",
                        "country": "Japan",
                        "type": "country",
                        "extent": [122.9, 45.5, 153.9, 24.0],
                    },
                },
            ]
        },
    )

    def fake_fetch(url, **kwargs):
        if "nominatim.openstreetmap.org" in url:
            raise RuntimeError("429 Too Many Requests")
        return photon_resp

    with patch("services.geocode.fetch_with_curl", side_effect=fake_fetch):
        results = gc.search_geocode("1600 Pennsylvania Ave", limit=2)

    assert len(results) == 2
    assert "1600 Pennsylvania Avenue NW" in results[0]["label"]
    assert results[0]["addresstype"] == "house"
    assert results[0]["place_rank"] == 30
    # Converted from Photon [west, north, east, south] to Nominatim [south, north, west, east]
    assert results[0]["bbox"] == ["38.8972", "38.8982", "-77.0375", "-77.0355"]
    assert results[1]["label"] == "Japan"
    assert results[1]["place_rank"] == 4
    gc._cache.clear()

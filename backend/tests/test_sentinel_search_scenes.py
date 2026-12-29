"""Tests for multi-decade satellite imagery search (Sentinel-2, Landsat 1982+,
Esri Wayback HD local-change walk, NAIP 0.6m) and 2026 rendered_preview fix."""

from unittest.mock import MagicMock, patch

import pytest

from services import sentinel_search as ss


@pytest.fixture(autouse=True)
def clear_sentinel_cache():
    ss._sentinel_cache.clear()
    ss._wayback_catalog_cache.clear()
    yield
    ss._sentinel_cache.clear()
    ss._wayback_catalog_cache.clear()


def _stac_feature(scene_id: str, dt: str, cloud: float | None, *, platform: str = "Sentinel-2C", include_preview: bool = False) -> dict:
    assets = {}
    if include_preview:
        href = f"https://sentinel2euwest.blob.core.windows.net/sentinel2-l2a/{scene_id}.tif"
        assets["rendered_preview"] = {"href": href}
        assets["thumbnail"] = {"href": href}
    props = {"datetime": dt, "platform": platform}
    if cloud is not None:
        props["eo:cloud_cover"] = cloud
    return {"id": scene_id, "bbox": [0, 0, 1, 1], "properties": props, "assets": assets}


@patch("services.sentinel_search.requests.post")
def test_search_returns_cropped_pc_bbox_even_without_rendered_preview(mock_post):
    """2025/2026 Planetary Computer STAC items omit assets.rendered_preview; bbox Data API must still work."""
    mock_post.return_value = MagicMock(
        ok=True,
        raise_for_status=MagicMock(),
        json=lambda: {
            "features": [
                _stac_feature("S2C_20261223", "2026-12-23T18:38:01Z", 1.2, include_preview=False),
                # Same-day overlapping granule with higher cloud -> must deduplicate to lower cloud
                _stac_feature("S2C_20261223_CLOUDY", "2026-12-23T18:38:05Z", 15.0, include_preview=False),
                _stac_feature("S2B_20261218", "2026-12-18T18:38:09Z", 4.5, include_preview=False),
                _stac_feature("S2A_20261215", "2026-12-15T18:38:11Z", 8.0, include_preview=False),
            ],
        },
    )

    result = ss.search_sentinel2_scene(33.9416, -118.4085)

    assert result["found"] is True
    assert not result.get("fallback")
    assert result["scene_id"] == "S2C_20261223"
    assert len(result["scenes"]) == 3
    assert result["scenes"][0]["collection"] == "sentinel-2-l2a"
    assert result["scenes"][0]["resolution_m"] == 10.0
    assert "planetarycomputer.microsoft.com/api/data/v1/item/bbox/" in result["scenes"][0]["fullres_url"]
    assert "/1280x720.jpg?" in result["scenes"][0]["thumbnail_url"]
    assert "/1920x1080.png?" in result["scenes"][0]["fullres_url"]
    assert "assets=visual" in result["scenes"][0]["fullres_url"]
    assert "item=S2C_20261223" in result["scenes"][0]["fullres_url"]
    # Verify distortion-free 16:9 cosine-corrected geographic aspect ratio
    minx, miny, maxx, maxy = result["scenes"][0]["bbox"]
    import math
    cos_lat = math.cos(math.radians(33.9416))
    ground_aspect = ((maxx - minx) * cos_lat) / (maxy - miny)
    assert abs(ground_aspect - (16.0 / 9.0)) < 0.02


@patch("services.sentinel_search.requests.post")
def test_pre_2015_date_auto_routes_to_landsat_1982_archive(mock_post):
    mock_post.return_value = MagicMock(
        ok=True,
        raise_for_status=MagicMock(),
        json=lambda: {
            "features": [
                _stac_feature("LT04_L2SP_19850615", "1985-06-15T18:00:00Z", 4.0, platform="landsat-4"),
                _stac_feature("LT05_L2SP_19850702", "1985-07-02T18:00:00Z", 2.0, platform="landsat-5"),
            ],
        },
    )

    result = ss.search_sentinel2_scene(33.9416, -118.4085, collection="sentinel-2-l2a", date="1985-07-01")

    assert result["found"] is True
    assert result["collection"] == "landsat-c2-l2"
    # Closest pass to 1985-07-01 (1985-07-02) must be ranked first!
    assert result["scene_id"] == "LT05_L2SP_19850702"
    assert result["platform"] == "Landsat 5"
    assert "assets=red" in result["fullres_url"]
    assert "rescale=7273%2C19000" in result["fullres_url"]
    assert "switched to Landsat" in (result.get("message") or "")


@patch("services.sentinel_search.requests.post")
def test_naip_06m_aerial_search(mock_post):
    mock_post.return_value = MagicMock(
        ok=True,
        raise_for_status=MagicMock(),
        json=lambda: {
            "features": [
                _stac_feature("ca_m_3311805_se_20240506", "2024-05-06T00:00:00Z", None, platform="NAIP"),
            ],
        },
    )

    result = ss.search_sentinel2_scene(33.9416, -118.4085, collection="naip")
    assert result["found"] is True
    assert result["collection"] == "naip"
    assert result["resolution_m"] == 0.6
    assert "asset_bidx=image%7C1%2C2%2C3" in result["fullres_url"]
    # NAIP query must NOT send an eo:cloud_cover filter
    sent_payload = mock_post.call_args.kwargs["json"]
    assert "query" not in sent_payload


@patch("services.sentinel_search.requests.get")
def test_wayback_local_change_jump_walk_and_tile_grid(mock_get):
    caps_xml = """<Capabilities xmlns:ows="http://www.opengis.net/ows/1.1">
      <Layer><ows:Title>Decoy Non-Wayback Layer</ows:Title><ResourceURL template="https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/99999/{TileMatrix}/{TileRow}/{TileCol}"/></Layer>
      <Layer><ows:Title>World Imagery (Wayback 2026-12-17)</ows:Title><ResourceURL template="https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/12718/{TileMatrix}/{TileRow}/{TileCol}"/></Layer>
      <Layer><ows:Title>World Imagery (Wayback 2024-06-01)</ows:Title><ResourceURL template="https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/5000/{TileMatrix}/{TileRow}/{TileCol}"/></Layer>
      <Layer><ows:Title>World Imagery (Wayback 2019-06-26)</ows:Title><ResourceURL template="https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/645/{TileMatrix}/{TileRow}/{TileCol}"/></Layer>
      <Layer><ows:Title>World Imagery (Wayback 2014-02-20)</ows:Title><ResourceURL template="https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/10/{TileMatrix}/{TileRow}/{TileCol}"/></Layer>
    </Capabilities>"""

    def fake_get(url, **kwargs):
        resp = MagicMock(ok=True, raise_for_status=MagicMock())
        if "WMTSCapabilities.xml" in url:
            resp.text = caps_xml
            return resp
        if "/tilemap/12718/" in url:
            resp.json.return_value = {"data": [1], "valid": True}
            return resp
        if "/tilemap/5000/" in url:
            # 2024-06-01 unchanged since 645 (2019-06-26) -> must jump directly to 645!
            resp.json.return_value = {"data": [1], "select": [645], "valid": True}
            return resp
        if "/tilemap/10/" in url:
            resp.json.return_value = {"data": [1], "valid": True}
            return resp
        resp.json.return_value = {"data": [0]}
        return resp

    mock_get.side_effect = fake_get
    result = ss.search_sentinel2_scene(33.9416, -118.4085, collection="wayback", radius_km=2.0, limit=5)

    assert result["found"] is True
    assert result["collection"] == "wayback"
    assert [s["datetime"][:10] for s in result["scenes"]] == ["2026-12-17", "2019-06-26", "2014-02-20"]
    # Decoy layer id 99999 must never shift/corrupt real release IDs
    assert result["scenes"][0]["tile_grid"]["release_id"] == 12718
    grid = result["scenes"][0]["tile_grid"]
    assert grid["cols"] == 5 and grid["rows"] == 3 and len(grid["tiles"]) == 15
    assert all(t.startswith("https://wayback.maptiles.arcgis.com/") for t in grid["tiles"])


@patch("services.sentinel_search.requests.post")
def test_targeted_date_queries_tight_centered_window_first(mock_post):
    """Targeted mid-year Sentinel-2 date must query +/-30d first with higher STAC limit so target date is not truncated."""
    mock_post.return_value = MagicMock(
        ok=True,
        raise_for_status=MagicMock(),
        json=lambda: {
            "features": [
                _stac_feature("S2A_20220710", "2022-07-10T18:00:00Z", 5.0),
                _stac_feature("S2B_20220614", "2022-06-14T18:00:00Z", 3.0),
                _stac_feature("S2A_20220520", "2022-05-20T18:00:00Z", 2.0),
            ],
        },
    )

    result = ss.search_sentinel2_scene(33.9416, -118.4085, collection="sentinel-2-l2a", date="2022-06-15", limit=12)

    sent = mock_post.call_args.kwargs["json"]
    assert sent["datetime"].startswith("2022-05-16T")
    assert sent["datetime"].endswith("/2022-07-15T00:00:00Z")
    assert sent["limit"] >= 36
    assert result["scene_id"] == "S2B_20220614"


@patch("services.sentinel_search.requests.post")
def test_naip_pre_2010_auto_routes_to_landsat(mock_post):
    mock_post.return_value = MagicMock(
        ok=True,
        raise_for_status=MagicMock(),
        json=lambda: {
            "features": [
                _stac_feature("LT05_19950703", "1995-07-03T18:00:00Z", 1.0, platform="landsat-5"),
            ],
        },
    )

    result = ss.search_sentinel2_scene(33.9416, -118.4085, collection="naip", date="1995-07-01")
    assert result["found"] is True
    assert result["collection"] == "landsat-c2-l2"
    assert "NAIP aerial archive starts 2010" in (result.get("message") or "")


def test_sentinel2_route_validates_query_params(client):
    assert client.get("/api/sentinel2/search?lat=33.9&lng=-118.4&collection=bogus").status_code == 422
    assert client.get("/api/sentinel2/search?lat=33.9&lng=-118.4&date=2025-02-31").status_code == 422
    with patch("services.sentinel_search.search_sentinel2_scene", return_value={"found": True, "collection": "landsat-c2-l2"}) as fake:
        r = client.get("/api/sentinel2/search?lat=33.9&lng=-118.4&collection=landsat-c2-l2&date=1985-07-01&max_cloud=50&radius_km=25&limit=8")
        assert r.status_code == 200
        fake.assert_called_once_with(33.9, -118.4, collection="landsat-c2-l2", date="1985-07-01", max_cloud=50, radius_km=25.0, limit=8)


@patch("services.sentinel_search.requests.post")
def test_search_esri_fallback_has_no_scenes(mock_post):
    mock_post.return_value = MagicMock(
        ok=True,
        raise_for_status=MagicMock(),
        json=lambda: {"features": []},
    )

    result = ss.search_sentinel2_scene(29.0, 51.0)

    assert result["fallback"] is True
    assert "scenes" not in result

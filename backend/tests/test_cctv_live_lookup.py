"""Cameras whose current picture is looked up on open (services.cctv_live_lookup)."""

import pytest

from services import cctv_live_lookup as live
from services import cctv_pipeline


class _Resp:
    def __init__(self, status=200, text="", payload=None):
        self.status_code = status
        self.text = text
        self._payload = payload

    def json(self):
        return self._payload


@pytest.fixture(autouse=True)
def _empty_cache():
    live._cache.clear()
    yield
    live._cache.clear()


def _serve_text(monkeypatch, pages):
    calls = []

    def fake(url, **kwargs):
        calls.append(url)
        page = pages.get(url)
        if isinstance(page, _Resp):
            return page
        return _Resp(200, page) if page is not None else _Resp(404, "")

    monkeypatch.setattr(cctv_pipeline, "fetch_with_curl", fake)
    return calls


def test_jma_list_strips_ruby_and_points_at_the_lookup(monkeypatch):
    monkeypatch.setattr(cctv_pipeline, "fetch_with_curl", lambda url, **kw: _Resp(payload={"features": [
        {"properties": {"code": "10401", "name": "アトサヌプリ<ruby>北東<rt>ほくとう</rt></ruby>山麓"},
         "geometry": {"type": "Point", "coordinates": [144.465, 43.638]}},
        {"properties": {"code": "../x"}, "geometry": {"type": "Point", "coordinates": [144.4, 43.6]}},
        {"properties": {"code": "99999"}, "geometry": {"type": "Point", "coordinates": [-122.0, 46.0]}},
    ]}))
    cameras = live.JMAVolcanoIngestor().fetch_data()
    assert [c["id"] for c in cameras] == ["JMA-10401"]
    assert cameras[0]["media_url"] == "/api/cctv/live/jma/10401"
    assert cameras[0]["direction_facing"] == "アトサヌプリ北東山麓"
    assert cameras[0]["media_type"] == "image"


def test_seoul_list_reads_the_kml(monkeypatch):
    kml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<kml><Document>
<Placemark><name>목동교</name><ExtendedData><Data name="code"><value>367</value></Data>
<Data name="layerGubn"><value>CCTV</value></Data></ExtendedData>
<Point><coordinates>126.89031,37.53069,0</coordinates></Point></Placemark>
<Placemark><name>bad</name><ExtendedData><Data name="code"><value>x1</value></Data></ExtendedData>
<Point><coordinates>126.9,37.5,0</coordinates></Point></Placemark>
<Placemark><name>far</name><ExtendedData><Data name="code"><value>368</value></Data></ExtendedData>
<Point><coordinates>129.0,35.1,0</coordinates></Point></Placemark>
</Document></kml>"""
    _serve_text(monkeypatch, {live.SeoulTopisIngestor.URL: kml})
    cameras = live.SeoulTopisIngestor().fetch_data()
    assert [c["id"] for c in cameras] == ["SEOUL-367"]
    assert cameras[0]["media_url"] == "/api/cctv/live/seoul/367" and cameras[0]["media_type"] == "hls"
    assert (cameras[0]["lat"], cameras[0]["lon"]) == (37.53069, 126.89031)


def test_gyeonggi_list_reads_lon_before_lat(monkeypatch):
    _serve_text(monkeypatch, {live.GyeonggiGitsIngestor.URL:
                              "7490/1301(영종순환로)/126.5162481/37.52721811/1/3/1@"
                              "7490/dup/126.51/37.52/1/3/1@bad/x/126.5/37.5/1/3/1@1300/행주IC/126.8/37.6/3/2/1@"})
    cameras = live.GyeonggiGitsIngestor().fetch_data()
    assert [c["id"] for c in cameras] == ["GGITS-7490", "GGITS-1300"]
    assert cameras[0]["lat"] == 37.52721811 and cameras[0]["lon"] == 126.5162481


def test_jma_lookup_takes_the_newest_frame(monkeypatch):
    page = 'var file_array = new Array();\nfile_array[0]="../camera/104_82002710/20261217101200.jpg";\n' \
           'file_array[1]="../camera/104_82002710/20261217101000.jpg";'
    _serve_text(monkeypatch, {"https://www.data.jma.go.jp/vois/data/obs/volcam/volcam.php?VC=10401": page})
    url = live.resolve_live_media("jma", "10401", listed=lambda key: key == "JMA-10401")
    assert url == "https://www.data.jma.go.jp/vois/data/obs/camera/104_82002710/20261217101200.jpg"


def test_seoul_lookup_keeps_only_its_stream_hosts(monkeypatch):
    answers = iter([
        {"rows": [{"remark5": "https://strm1.spatic.go.kr:443/live/21.stream/playlist.m3u8"}]},
        {"rows": [{"remark5": "https://evil.example.com/live/21.stream/playlist.m3u8"}]},
    ])
    monkeypatch.setattr(live, "_session_post_form", lambda url, data, timeout=15: _Resp(payload=next(answers)))
    assert live.resolve_live_media("seoul", "367", listed=lambda key: True) == \
        "https://strm1.spatic.go.kr/live/21.stream/playlist.m3u8"
    assert live.resolve_live_media("seoul", "368", listed=lambda key: True) == ""


def test_gyeonggi_lookup_follows_the_pages_hls_route(monkeypatch):
    popup = '$.get("//gitsview.gg.go.kr/1300/b9ateft90s3Z6Z+Tegu/f0jHuTx!hls", function(jqXHR){'
    calls = _serve_text(monkeypatch, {
        "https://gits.gg.go.kr/web/popup/webCctvPopup.do?cctvId=1300": popup,
        "https://gitsview.gg.go.kr/1300/b9ateft90s3Z6Z+Tegu/f0jHuTx!hls":
            "https://cctvsec.ktict.co.kr:8082/gits01/gits1300D/playlist.m3u8?wmsAuthSign=abc=\n",
    })
    url = live.resolve_live_media("gyeonggi", "1300", listed=lambda key: True)
    assert url == "https://cctvsec.ktict.co.kr:8082/gits01/gits1300D/playlist.m3u8?wmsAuthSign=abc="
    assert len(calls) == 2


def test_gyeonggi_lookup_refuses_other_cameras_and_ports(monkeypatch):
    _serve_text(monkeypatch, {
        "https://gits.gg.go.kr/web/popup/webCctvPopup.do?cctvId=1301": '"//gitsview.gg.go.kr/9999/tok!hls"',
        "https://gits.gg.go.kr/web/popup/webCctvPopup.do?cctvId=1302": '"//gitsview.gg.go.kr/1302/tok!hls"',
        "https://gitsview.gg.go.kr/1302/tok!hls": "https://cctvsec.ktict.co.kr:9000/a/b/playlist.m3u8",
    })
    assert live.resolve_live_media("gyeonggi", "1301", listed=lambda key: True) == ""
    assert live.resolve_live_media("gyeonggi", "1302", listed=lambda key: True) == ""


def test_lookup_only_for_listed_cameras_with_valid_ids(monkeypatch):
    calls = _serve_text(monkeypatch, {})
    assert live.resolve_live_media("jma", "10401", listed=lambda key: False) == ""
    assert live.resolve_live_media("jma", "../../etc", listed=lambda key: True) == ""
    assert live.resolve_live_media("nope", "1", listed=lambda key: True) == ""
    assert calls == []


def test_answers_are_kept_and_failures_retried_after_a_minute(monkeypatch):
    page = 'file_array[0]="../camera/104_82002710/20261217101200.jpg";'
    calls = _serve_text(monkeypatch, {"https://www.data.jma.go.jp/vois/data/obs/volcam/volcam.php?VC=10401": page})
    for t in (1000.0, 1050.0):
        assert live.resolve_live_media("jma", "10401", now=t, listed=lambda key: True)
    assert len(calls) == 1
    live.resolve_live_media("jma", "10401", now=1200.0, listed=lambda key: True)
    assert len(calls) == 2

    calls.clear()
    for t in (2000.0, 2030.0):
        assert live.resolve_live_media("jma", "10402", now=t, listed=lambda key: True) == ""
    assert len(calls) == 1
    live.resolve_live_media("jma", "10402", now=2070.0, listed=lambda key: True)
    assert len(calls) == 2


def test_camera_listed_reads_the_camera_database(monkeypatch, tmp_path):
    monkeypatch.setattr(cctv_pipeline, "DB_PATH", tmp_path / "cctv.db")
    cctv_pipeline.init_db()
    import sqlite3

    conn = sqlite3.connect(str(cctv_pipeline.DB_PATH))
    conn.execute("INSERT INTO cameras (id, media_url) VALUES ('JMA-10401', '/api/cctv/live/jma/10401')")
    conn.commit()
    conn.close()
    assert live._camera_listed("JMA-10401")
    assert not live._camera_listed("JMA-10402")


def test_endpoint_serves_the_looked_up_media(monkeypatch):
    import asyncio
    from fastapi import HTTPException
    from routers import cctv as cctv_router

    served = {}
    monkeypatch.setattr(live, "resolve_live_media", lambda source, camera_id: {
        ("jma", "10401"): "https://www.data.jma.go.jp/vois/data/obs/camera/104_82002710/20261217101200.jpg",
        ("jma", "10402"): "https://evil.example.com/x.jpg",
    }.get((source, camera_id), ""))
    monkeypatch.setattr(cctv_router, "_proxy_cctv_media_response",
                        lambda request, url: served.setdefault("url", url))
    endpoint = getattr(cctv_router.cctv_live_media, "__wrapped__", cctv_router.cctv_live_media)

    asyncio.run(endpoint(None, "jma", "10401"))
    assert served["url"].endswith("/20261217101200.jpg")
    for camera_id, status in (("10402", 403), ("10403", 404)):
        with pytest.raises(HTTPException) as err:
            asyncio.run(endpoint(None, "jma", camera_id))
        assert err.value.status_code == status


def test_proxy_allows_the_lookup_media_hosts():
    from routers import cctv as cctv_router

    for host in live.LIVE_MEDIA_HOSTS:
        assert cctv_router._cctv_host_allowed(host), host
    assert not cctv_router._cctv_host_allowed("data.jma.go.jp.evil.example.com")
    assert cctv_router._cctv_proxy_profile_for_url(
        "https://strm2.spatic.go.kr/live/163.stream/playlist.m3u8").name == "dot-hls"


def test_proxy_relabels_ts_segments_sent_as_qt_translation_files():
    from routers import cctv as cctv_router

    infer = cctv_router._infer_cctv_media_type_from_url
    seg = "https://cctvsec.ktict.co.kr:8082/a/live/b/002/SELF/file_10668.ts?nimblesessionid=1"
    assert infer(seg, "text/vnd.trolltech.linguist") == "video/mp2t"
    assert infer(seg, "application/octet-stream") == "video/mp2t"
    assert infer(seg, "video/MP2T") == "video/MP2T"
    assert infer(seg, "text/html") == "text/html"
    assert infer("https://example.com/notes.txt", "text/vnd.trolltech.linguist") == "text/vnd.trolltech.linguist"

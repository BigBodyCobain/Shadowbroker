"""Parsers for the extra camera feeds in services.cctv_sources_more (recorded sample rows)."""

from services import cctv_pipeline
from services import cctv_sources_more as more


class _JsonResp:
    status_code = 200

    def __init__(self, payload):
        self._payload = payload

    def json(self):
        return self._payload


def _serve(monkeypatch, payload):
    calls = []

    def fake(url, **kwargs):
        calls.append(url)
        return _JsonResp(payload)

    monkeypatch.setattr(cctv_pipeline, "fetch_with_curl", fake)
    return calls


def _ids(cameras):
    return [c["id"] for c in cameras]


def _ny():
    return next(ing for ing, key in more.more_cctv_ingestors() if key == "cctv_ny511")


def test_new_york_prefers_the_still_preview_and_skips_nyc_dot(monkeypatch):
    def feat(cam_id, owner="NYSDOT", views=None, lon=-76.11, lat=42.87):
        return {"geometry": {"type": "Point", "coordinates": [lon, lat]},
                "properties": {"id": cam_id, "name": "I-81 south of Exit 15", "public": True,
                               "cameraOwner": owner, "views": views or []}}

    hls = "https://s52.nysdot.skyvdn.com/rtplive/R3_070/playlist.m3u8"
    preview = "https://public.carsprogram.org/cameras/NYSDOT/R3_070.flv.png"
    _serve(monkeypatch, {"features": [
        feat(34477, views=[{"type": "WMP", "url": hls, "videoPreviewUrl": preview, "broken": False}]),
        feat(34478, views=[{"type": "WMP", "url": hls.replace("R3_070", "R3_071"), "broken": False}]),
        feat(20930, owner="NYC DOT", views=[{"type": "STILL_IMAGE", "url": "https://nyctmc.org/api/cameras/x/image"}]),
        feat(34479, views=[{"type": "WMP", "url": "https://evil.example.com/rtplive/a/playlist.m3u8"}]),
        feat(34480, views=[{"type": "WMP", "url": hls, "videoPreviewUrl": preview, "broken": True}]),
        feat(34481, views=[{"type": "WMP", "url": hls, "videoPreviewUrl": preview}], lat=10.0),
    ]})
    cameras = _ny().fetch_data()
    assert _ids(cameras) == ["NY511-34477", "NY511-34478"]
    assert cameras[0]["media_url"] == preview and cameras[0]["media_type"] == "image"
    assert cameras[1]["media_type"] == "hls"


def test_kentucky_keeps_trimarc_stills_over_https(monkeypatch):
    def feat(snapshot, lat=38.25, lon=-85.75):
        return {"properties": {"description": "I-65 at I-264", "snapshot": snapshot,
                               "latitude": lat, "longitude": lon}}

    good = "http://www.trimarc.org/images/milestone/CCTV_05_65_0103.jpg"
    _serve(monkeypatch, {"features": [
        feat(good), feat(good), feat("http://pws.trafficwise.org/pullover/172_65_56_11.jpg"),
        feat(good.replace("0103", "0104"), lat=0.0),
    ]})
    cameras = more.KentuckyKYTCIngestor().fetch_data()
    assert _ids(cameras) == ["KYTC-CCTV_05_65_0103"]
    assert cameras[0]["media_url"] == good.replace("http://", "https://")


def test_missouri_keeps_streams_on_its_own_servers(monkeypatch):
    def row(url, err=False, y=38.63, x=-90.25):
        return {"location": "100_@_S_Boyle_Ave", "x": x, "y": y, "html": url, "err": err}

    good = "https://6ae605e8ad364.streamlock.net/live/100_@_S_Boyle_Ave.stream/playlist.m3u8"
    _serve(monkeypatch, [
        row(good), row(good.replace("100", "101"), err=True),
        row("https://traveler.modot.org/tisvc/api/Tms/cam1.m3u8"),
        row("https://123abc.streamlock.net/live/x.stream/playlist.m3u8"),
        row(good.replace("100", "102"), y=50.0),
    ])
    cameras = more.MissouriMoDOTIngestor().fetch_data()
    assert _ids(cameras) == ["MODOT-100___S_Boyle_Ave"]
    assert cameras[0]["media_type"] == "hls"
    assert cameras[0]["media_url"].endswith("/live/100_%40_S_Boyle_Ave.stream/playlist.m3u8")
    assert cameras[0]["direction_facing"] == "100 @ S Boyle Ave"


def test_oklahoma_reads_cameras_inside_poles(monkeypatch):
    def cam(key, block="0", lat="35.40667"):
        return {"latitude": lat, "longitude": "-97.57711", "location": "I-44 & S59th S", "blockAtis": block,
                "streamDictionary": {"streamSrc": f"https://stream.oktraffic.org/delay-stream/{key}.stream/playlist.m3u8"}}

    _serve(monkeypatch, [
        {"id": 3, "mapCameras": [cam("e21656e00e5cfb50"), cam("aaaa", block="1")]},
        {"id": 4, "mapCameras": [cam("bbbb", lat="45.0"), {"streamDictionary": {}}]},
        {"id": 5, "mapCameras": []},
    ])
    cameras = more.OklahomaOKTrafficIngestor().fetch_data()
    assert _ids(cameras) == ["OKDOT-e21656e00e5cfb50"]
    assert cameras[0]["lat"] == 35.40667


def test_south_dakota_makes_one_camera_per_view(monkeypatch):
    base = "https://sd.cdn.iteris-atis.com/camera_images/CSDATY"
    _serve(monkeypatch, {"features": [{
        "id": "CSDATY", "geometry": {"type": "Point", "coordinates": [-97.06, 44.9]},
        "properties": {"name": "Watertown North", "cameras": [
            {"id": "0", "image": f"{base}/0/latest.jpg", "description": "Looking north"},
            {"id": "1", "image": f"{base}/1/latest.jpg", "description": "Looking south"},
            {"id": "2", "image": "https://sd.cdn.iteris-atis.com/images/camera_unavail.jpg"},
            {"id": "3", "image": "https://evil.example.com/camera_images/CSDATY/3/latest.jpg"},
        ]},
    }]})
    ing = next(i for i, key in more.more_cctv_ingestors() if key == "cctv_sd511")
    cameras = ing.fetch_data()
    assert _ids(cameras) == ["SD511-CSDATY_0", "SD511-CSDATY_1"]
    assert cameras[1]["direction_facing"] == "Looking south"


def test_alabama_takes_public_snapshots_only(monkeypatch):
    def row(cam_id, level="Public", lat=30.53):
        return {"id": cam_id, "accessLevel": level,
                "location": {"latitude": lat, "longitude": -88.24, "displayRouteDesignator": "I-10",
                             "displayCrossStreet": "McDonald Rd"},
                "snapshotImageUrl": f"https://api.algotraffic.com/v4/Cameras/{cam_id}/snapshot.jpg"}

    _serve(monkeypatch, [row(31385), row(31386, level="FirstResponder"), row(31387, lat=40.0),
                         {**row(31388), "snapshotImageUrl": "https://api.algotraffic.com/v4/Cameras/1/snapshot.jpg"}])
    cameras = more.AlabamaALGOIngestor().fetch_data()
    assert _ids(cameras) == ["ALGO-31385"]
    assert cameras[0]["direction_facing"] == "I-10 @ McDonald Rd"


def test_ohio_drops_the_port_and_skips_trimarc(monkeypatch):
    _serve(monkeypatch, {"CameraMarkers": [
        {"Latitude": 41.5, "Longitude": -82.8, "Location": "SR-2 at S Lightner Rd", "Cameras": [
            {"Direction": "View", "LargeURL": "https://itscameras.dot.state.oh.us:443/images/toledo/SR2-EB-WestSign.jpg"},
            {"Direction": "North", "LargeURL": "https://www.trimarc.org/images/milestone/CCTV_06_71_0010.jpg"},
        ]},
        {"Latitude": 30.0, "Longitude": -82.8, "Cameras": [
            {"LargeURL": "https://itscameras.dot.state.oh.us/images/toledo/other.jpg"}]},
    ]})
    cameras = more.OhioOHGOIngestor().fetch_data()
    assert _ids(cameras) == ["OHGO-toledo_SR2-EB-WestSign"]
    assert cameras[0]["media_url"] == "https://itscameras.dot.state.oh.us/images/toledo/SR2-EB-WestSign.jpg"


def test_north_dakota_skips_pavement_views(monkeypatch):
    def view(name, direction="West"):
        return {"Description": f"Ray - {direction}", "Direction": direction,
                "FullPath": f"https://www.dot.nd.gov/travel-info/cameras/{name}.jpg"}

    _serve(monkeypatch, {"features": [{"geometry": {"type": "Point", "coordinates": [-103.2, 48.3]},
                                       "properties": {"Cameras": [view("US2RP51Raywest"), view("US2Pave", "Pavement")]}}]})
    cameras = more.NorthDakotaIngestor().fetch_data()
    assert _ids(cameras) == ["NDDOT-US2RP51Raywest"]


def test_seattle_reads_lat_first_and_skips_wsdot(monkeypatch):
    _serve(monkeypatch, {"Features": [
        {"PointCoordinate": [47.5268, -122.3925], "Cameras": [
            {"Id": "CMR-0112", "Description": "Fauntleroy Way SW & SW Cloverdale St",
             "ImageUrl": "Fauntleroy_SW_Cloverdale_NS.jpg", "Type": "sdot"},
            {"Id": "WS-1", "ImageUrl": "wsdot.jpg", "Type": "wsdot"},
            {"Id": "CMR-0113", "ImageUrl": "../x.jpg", "Type": "sdot"},
        ]},
        {"PointCoordinate": [-122.39, 47.52], "Cameras": [{"Id": "CMR-0114", "ImageUrl": "a.jpg", "Type": "sdot"}]},
    ]})
    cameras = more.SeattleSDOTIngestor().fetch_data()
    assert _ids(cameras) == ["SDOT-CMR-0112"]
    assert (cameras[0]["lat"], cameras[0]["lon"]) == (47.5268, -122.3925)
    assert cameras[0]["media_url"] == "https://www.seattle.gov/trafficcams/images/Fauntleroy_SW_Cloverdale_NS.jpg"


def test_city_arcgis_layer_makes_a_camera_per_image_field(monkeypatch):
    _serve(monkeypatch, {"features": [
        {"geometry": {"type": "Point", "coordinates": [-105.08, 40.4]},
         "properties": {"Name": "65th St and N Garfield Ave", "West": "https://maps.cityofloveland.org/TrafficJPGs/1.jpg",
                        "North": "https://maps.cityofloveland.org/TrafficJPGs/2.jpg", "South": None,
                        "East": "https://evil.example.com/3.jpg"}},
    ]})
    ing = next(i for i, key in more.more_cctv_ingestors() if key == "cctv_loveland_co")
    cameras = ing.fetch_data()
    assert _ids(cameras) == ["LOVCO-2jpg", "LOVCO-1jpg"]
    assert cameras[1]["direction_facing"] == "65th St and N Garfield Ave (West)"


def test_city_arcgis_layer_skips_offline_cameras(monkeypatch):
    def feat(link, offline="No"):
        return {"geometry": {"type": "Point", "coordinates": [-122.98, 44.94]},
                "properties": {"INTERSECTION": "Lancaster Dr NE", "IMAGE_LINK": link, "CAMERA_OFFLINE": offline}}

    base = "https://egov.cityofsalem.net/traffic-cameras/cameras/"
    _serve(monkeypatch, {"features": [feat(base + "Lancaster.jpg"), feat(base + "Off.jpg", offline="Yes")]})
    ing = next(i for i, key in more.more_cctv_ingestors() if key == "cctv_salem_or")
    assert _ids(ing.fetch_data()) == ["SALEMOR-Lancasterjpg"]


def test_every_source_has_a_unique_key_and_id_prefix():
    entries = more.more_cctv_ingestors()
    keys = [key for _ing, key in entries]
    assert len(keys) == len(set(keys))
    existing = {key for _ing, key in cctv_pipeline.scheduled_cctv_ingestors()}
    assert set(keys) <= existing


def test_proxy_allows_the_new_media_hosts_only():
    from routers import cctv as cctv_router

    for host in more.MORE_CCTV_MEDIA_HOSTS:
        assert cctv_router._cctv_host_allowed(host), host
    assert cctv_router._cctv_host_allowed("s52.nysdot.skyvdn.com")
    assert not cctv_router._cctv_host_allowed("other.streamlock.net")
    assert not cctv_router._cctv_host_allowed("trimarc.org.evil.example.com")
    assert cctv_router._cctv_proxy_profile_for_url(
        "https://stream.oktraffic.org/delay-stream/e21656e00e5cfb50.stream/playlist.m3u8").name == "dot-hls"
    assert cctv_router._cctv_proxy_profile_for_url(
        "https://www.dot.nd.gov/travel-info/cameras/US2RP51Raywest.jpg").name == "dot-image"
    assert cctv_router._cctv_proxy_profile_for_url(
        "https://its-stream4.busan.go.kr:8443/rtplive/cctv_103.stream/playlist.m3u8").name == "dot-hls"
    assert not cctv_router._cctv_host_allowed("its-stream4.busan.go.kr.evil.example.com")


def _ingestor(key):
    return next(ing for ing, k in more.more_cctv_ingestors() if k == key)


def test_ireland_tii_runs_on_the_cars_platform():
    ing = _ingestor("cctv_ie_tii")
    assert isinstance(ing, cctv_pipeline.CARS511Ingestor) and ing.base_url == "https://traffic.tii.ie"


def test_norway_keeps_available_stills_with_matching_urls(monkeypatch):
    def feat(cam_id, status="videoOrImagesAvailable", url=None, lon=20.29):
        return {"geometry": {"type": "Point", "coordinates": [lon, 69.37]},
                "properties": {"CAMERA_ID": cam_id, "DESCRIPTION": "Skibotn", "ROAD_NUMBER": "E8",
                               "ORIENTATION_DESCRIPTION": "Finland", "STATUS_STILL_IMAGE_AVAILABILITY": status,
                               "STILL_IMAGE_URL": url or f"https://kamera.atlas.vegvesen.no/api/images/{cam_id}"}}

    _serve(monkeypatch, {"features": [
        feat("3000983_1"), feat("3000984_1", status="videoOrImagesUnavailableDueToCameraFault"),
        feat("3000985_1", url="https://kamera.atlas.vegvesen.no/api/images/other"), feat("3000986_1", lon=40.0),
    ]})
    cameras = more.NorwayVegvesenIngestor().fetch_data()
    assert _ids(cameras) == ["NOVEG-3000983_1"]
    assert cameras[0]["direction_facing"] == "E8 - Skibotn - Finland"


def test_bayern_walks_groups_and_skips_asfinag_motorways(monkeypatch):
    def cam(cam_id, url, lat=50.38):
        return {"id": cam_id, "lat": lat, "lon": 11.88, "url": url, "route": "B2 Hof - Töpen", "direction": "Töpen"}

    _serve(monkeypatch, {"groups": [{"groups": [
        {"webcams": [cam(58, "bi/jpg/si_--b0002_4280_-1322_dinan_vinan_---------toepen_0.jpg")]},
        {"groups": [{"webcams": [cam(59, "asfinag/LT_10007"), cam(60, "asfinag/A01_123"),
                                 cam(61, "bi/jpg/../../etc.jpg"), cam(62, "bi/jpg/x.jpg", lat=10.0)]}]},
    ]}]})
    cameras = more.BayernInfoIngestor().fetch_data()
    assert _ids(cameras) == ["BAYERN-58", "BAYERN-59"]
    assert cameras[1]["media_url"] == "https://www.bayerninfo.de/cam/asfinag/LT_10007"
    assert cameras[0]["direction_facing"] == "B2 Hof - Töpen (towards Töpen)"


def test_luxembourg_reads_the_kml(monkeypatch):
    kml = b"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder>
<Placemark id="camera_3"><name>A6 - Camera 3</name><Point><coordinates>6.083,49.59,0</coordinates></Point></Placemark>
<Placemark id="camera_x"><name>bad</name><Point><coordinates>6.0,49.6,0</coordinates></Point></Placemark>
<Placemark id="camera_4"><name>far</name><Point><coordinates>2.0,48.0,0</coordinates></Point></Placemark>
</Folder></Document></kml>"""

    class _Kml:
        status_code = 200
        content = kml

    monkeypatch.setattr(cctv_pipeline, "fetch_with_curl", lambda url, **kw: _Kml())
    cameras = more.LuxembourgCITAIngestor().fetch_data()
    assert _ids(cameras) == ["CITA-3"]
    assert cameras[0]["media_url"] == "https://www.cita.lu/info_trafic/cameras/images/cccam_3.jpg"


def test_lambert93_and_paris_build_stamp():
    lat, lon = more._lambert93_to_lat_lon(652469, 6861965)  # Paris, Notre-Dame
    assert abs(lat - 48.853) < 0.01 and abs(lon - 2.349) < 0.01
    assert more._paris_stamp(1797465723042) == "20261217-010203"      # winter, UTC+1
    assert more._paris_stamp(1783000000000) == "20260702-154640"      # summer, UTC+2


def test_bison_fute_reads_the_current_build_and_skips_covered_operators(monkeypatch):
    def feat(cam_id, operator="DIRO", source=None, ok=True):
        return {"id": cam_id, "geometry": {"type": "Point", "coordinates": [652469, 6861965]},
                "properties": {"libelleCamera": "N171 Trignac", "gestionnaire": operator, "fluxCameraOk": ok,
                               "sourceFlux": source or f"camera-upload/{cam_id}.mp4"}}

    pages = {
        "https://www.bison-fute.gouv.fr/data/iteration/date.json": [1797465723042],
        "https://www.bison-fute.gouv.fr/data/data-20261217-010203/trafic/maintenant/camerasOL6/camerasOL6.json":
            {"features": [feat("dirouest_camera11"), feat("luxeuil", operator="DIRE", source="camera-upload/luxeuil.png"),
                          feat("dirn_cam1", source="camera-upload/dirn_cam1.png"), feat("off", ok=False),
                          feat("evil", source="../etc/passwd")]},
    }
    monkeypatch.setattr(cctv_pipeline, "fetch_with_curl", lambda url, **kw: _JsonResp(pages[url]))
    cameras = more.BisonFuteIngestor().fetch_data()
    assert _ids(cameras) == ["BISON-dirouest_camera11", "BISON-dirn_cam1"]
    assert [c["media_type"] for c in cameras] == ["video", "image"]
    assert abs(cameras[0]["lat"] - 48.853) < 0.01


def test_south_tyrol_keeps_active_cc0_direct_images(monkeypatch):
    def item(item_id, url, licence="CC0", active=True, lat=46.5):
        return {"Id": item_id, "Shortname": "Monte Pana", "Active": active, "Source": "dss",
                "GpsInfo": [{"Latitude": lat, "Longitude": 11.7}], "LicenseInfo": {"License": licence},
                "WebCamProperties": {"WebcamUrl": url}}

    _serve(monkeypatch, {"Items": [
        item("DSS_1", "https://wtvthmb.feratel.com/thumbnails/6347.jpeg?t=38"),
        item("DSS_2", "https://wtvthmb.feratel.com/thumbnails/1.jpeg", licence=""),
        item("DSS_3", "https://wtvthmb.feratel.com/thumbnails/2.jpeg", active=False),
        item("DSS_4", "https://webtv.feratel.com/webtv/?cam=6202"),
        item("DSS_5", "https://unknown.example.com/cam.jpg"),
        item("DSS_6", "https://vrealcam.com/c/pampeago/panorama.jpg", lat=40.0),
    ]})
    cameras = more.SouthTyrolWebcamsIngestor().fetch_data()
    assert _ids(cameras) == ["STYROL-DSS_1"]


def test_south_africa_builds_snapshot_urls_from_row_ids(monkeypatch):
    def row(row_id, lat=-29.97, **extra):
        return {"DT_RowId": row_id, "displayName": "N2-CCTV-401", "region": "KwaZulu-Natal",
                "latitude": lat, "longitude": 30.93, "blocked": False, "displayCamera": True, **extra}

    _serve(monkeypatch, {"data": [row("1--3"), row("2--3", blocked=True), row("../x"), row("3--3", lat=10.0)]})
    cameras = more.SouthAfricaITrafficIngestor().fetch_data()
    assert _ids(cameras) == ["ZAITRAFFIC-1--3"]
    assert cameras[0]["media_url"] == "https://www.i-traffic.co.za/map/Cctv/1--3"
    assert cameras[0]["direction_facing"] == "N2-CCTV-401 - KwaZulu-Natal"


def test_puerto_rico_takes_relative_camera_images(monkeypatch):
    _serve(monkeypatch, {"d": {"Cctv": [
        {"Id": 12, "LocationEn": "PR-18 Km 4.6", "Latitude": 18.39, "Longitude": -66.07,
         "ImageUrl": "/images/cameras/SJPR18-4-6.jpg"},
        {"Id": 13, "Latitude": 18.39, "Longitude": -66.07, "ImageUrl": "https://evil.example.com/x.jpg"},
    ]}})
    cameras = more.PuertoRicoACTIngestor().fetch_data()
    assert _ids(cameras) == ["PRACT-12"]
    assert cameras[0]["media_url"] == "https://its.act.pr.gov/images/cameras/SJPR18-4-6.jpg"


def test_geonet_reads_lat_first_and_crosses_the_antimeridian(monkeypatch):
    def feat(cam_id, coords):
        return {"id": cam_id, "geometry": {"type": "Point", "coordinates": coords},
                "properties": {"title": cam_id, "latest-image-large": f"latest/{cam_id}.jpg"}}

    _serve(monkeypatch, [{"features": [feat("ngauruhoe", [-39.167, 175.6])]},
                         {"features": [feat("raoulisland", [-29.267, -177.907]), feat("ngauruhoe", [-39.167, 175.6])]}])
    cameras = more.GeoNetVolcanoIngestor().fetch_data()
    assert _ids(cameras) == ["GEONET-ngauruhoe", "GEONET-raoulisland"]
    assert cameras[1]["lon"] == -177.907


def test_usgs_keeps_its_own_recent_cameras(monkeypatch):
    now = 1_797_465_000.0

    def row(code, faa="N", age=600, lat=46.76):
        return {"webcamCode": code, "webcamName": "CVO Rainier", "vName": "Mount Rainier", "faaInd": faa,
                "latitude": lat, "longitude": -122.19, "lastImageTimestamp": now - age,
                "currentImageUrl": f"https://avo-volcview.wr.usgs.gov/ashcam-api/images/webcams/{code}/current.jpeg"}

    _serve(monkeypatch, {"webcams": [row("rainier-elbe"), row("akun-N", faa="Y"), row("old", age=5 * 86400),
                                     row("nowhere", lat=0.0) | {"longitude": 0.0}]})
    cameras = more.USGSAshcamIngestor().fetch_data(now=now)
    assert _ids(cameras) == ["USGSCAM-rainier-elbe"]
    assert cameras[0]["direction_facing"] == "CVO Rainier (Mount Rainier)"


def _serve_by_url(monkeypatch, pages):
    monkeypatch.setattr(cctv_pipeline, "fetch_with_curl", lambda url, **kw: _JsonResp(pages[url]))


def test_media_hosts_accept_only_a_pinned_extra_port():
    hosts = ("webcctv.its.ulsan.kr",)
    url = "https://webcctv.its.ulsan.kr:7083/server2/live/T2134_02/visumy.m3u8"
    assert more._media_on(url, hosts, port=7083) == url
    assert more._media_on(url, hosts) == ""
    assert more._media_on("https://webcctv.its.ulsan.kr:8080/x.m3u8", hosts, port=7083) == ""
    assert more._media_on("https://webcctv.its.ulsan.kr:443/x.m3u8", hosts, port=7083) == \
        "https://webcctv.its.ulsan.kr/x.m3u8"


def test_ho_chi_minh_city_uses_the_city_image_handler(monkeypatch):
    _serve(monkeypatch, [
        {"_id": "5deb576d1dc17d7c5515ad03", "name": "Cộng Hòa - Đường C 18",
         "loc": {"type": "Point", "coordinates": [106.651, 10.802]}},
        {"_id": "../../x", "loc": {"type": "Point", "coordinates": [106.65, 10.8]}},
        {"_id": "5deb576d1dc17d7c5515ad04", "loc": {"type": "Point", "coordinates": [105.0, 21.0]}},
    ])
    cameras = more.HoChiMinhCityIngestor().fetch_data()
    assert _ids(cameras) == ["HCMC-5deb576d1dc17d7c5515ad03"]
    assert cameras[0]["media_url"] == (
        "https://giaothong.hochiminhcity.gov.vn/render/ImageHandler.ashx?id=5deb576d1dc17d7c5515ad03")


def test_ishikawa_joins_cameras_to_current_images(monkeypatch):
    base = more.IshikawaRoadIngestor.BASE
    _serve_by_url(monkeypatch, {
        base + "api/getCameraMaster": {"vals": [
            {"id": 121, "route": "金沢小松線", "pointName": "川北大橋", "latitude": 36.458, "longitude": 136.576},
            {"id": 122, "pointName": "no image", "latitude": 36.5, "longitude": 136.6},
            {"id": 123, "pointName": "bad path", "latitude": 36.5, "longitude": 136.6},
        ]},
        base + "api/getCamera": {"vals": [
            {"id": 121, "cameraImg": "img/camera/121.jpg"}, {"id": 123, "cameraImg": "../etc/passwd"},
        ]},
    })
    cameras = more.IshikawaRoadIngestor().fetch_data()
    assert _ids(cameras) == ["ISHIKAWA-121"]
    assert cameras[0]["media_url"] == "https://douro.pref.ishikawa.lg.jp/img/camera/121.jpg"
    assert cameras[0]["direction_facing"] == "金沢小松線 川北大橋"


def test_toyama_takes_the_latest_frame(monkeypatch):
    base = more.ToyamaRoadIngestor.BASE
    _serve_by_url(monkeypatch, {
        base + "json/camera_master.json": {
            "camera_051": {"name": "富山市千原崎", "rosen": "（国）４１５号", "lat": "36.746", "lng": "137.228",
                           "path": "kl/camimg/"},
            "camera_052": {"name": "no frames", "lat": "36.7", "lng": "137.2", "path": "kl/camimg/"},
        },
        base + "json/camera.json": {"camera_051": {"camera_data": {
            "202612170850": {"file_name1": "old051.jpg"}, "202612170900": {"file_name1": "camimg051.jpg"}}}},
    })
    cameras = more.ToyamaRoadIngestor().fetch_data()
    assert _ids(cameras) == ["TOYAMA-051"]
    assert cameras[0]["media_url"] == "https://toyama-douro.toyama.toyama.jp/kl/camimg/camimg051.jpg"


def test_fukui_reads_map_icons(monkeypatch):
    _serve(monkeypatch, [
        {"id": 22, "name": "九十九橋北(西)", "route": {"name": "(主5)福井加賀線"},
         "map": {"icons": [{"lat": 36.064, "lng": 136.212}]}, "data": {"image": "assets/images/camera/286.jpg"}},
        {"id": 23, "name": "no image", "map": {"icons": [{"lat": 36.0, "lng": 136.2}]}, "data": {}},
        {"id": 24, "name": "far", "map": {"icons": [{"lat": 43.0, "lng": 141.3}]},
         "data": {"image": "assets/images/camera/1.jpg"}},
    ])
    cameras = more.FukuiRoadIngestor().fetch_data()
    assert _ids(cameras) == ["FUKUI-22"]
    assert cameras[0]["media_url"].endswith("/hozen/yuki/assets/images/camera/286.jpg")


def test_hiroshima_keeps_road_and_town_stills_only(monkeypatch):
    _serve(monkeypatch, {"spots": [
        {"カメラ名": "川根", "緯度": "34.836", "経度": "132.678",
         "公開URL": "https://www.roadnavi.pref.hiroshima.lg.jp/camera_detail.php?id=23"},
        {"カメラ名": "kasen1", "緯度": "34.7", "経度": "132.5",
         "公開URL": "https://www.town.kitahiroshima.lg.jp/rw-data/kasen/kasen1.jpg"},
        {"カメラ名": "river", "緯度": "34.4", "経度": "132.4",
         "公開URL": "https://www.kasen-bousai.pref.hiroshima.lg.jp/rivercontents/p10702/10/8705_90.html"},
        {"カメラ名": "city", "緯度": "34.4", "経度": "132.4", "公開URL": "https://hiroshima.ikelog.cloud/x"},
        {"カメラ名": "dup", "緯度": "34.836", "経度": "132.678",
         "公開URL": "https://www.roadnavi.pref.hiroshima.lg.jp/camera_detail.php?id=23"},
    ]})
    cameras = more.HiroshimaDoboXIngestor().fetch_data()
    assert _ids(cameras) == ["HIROSHIMA-23", "HIROSHIMA-kasen1"]
    assert cameras[0]["media_url"] == "https://www.roadnavi.pref.hiroshima.lg.jp/snow_pic/23.jpg"


def test_gresik_keeps_online_streams(monkeypatch):
    _serve(monkeypatch, {"items": [
        {"name": "SEGOROMADU 4", "status": "online", "latitude": -7.192, "longitude": 112.646,
         "hls_url": "/hls/segoromadu-4/index.m3u8"},
        {"name": "off", "status": "offline", "latitude": -7.19, "longitude": 112.64, "hls_url": "/hls/off/index.m3u8"},
        {"name": "bad", "status": "online", "latitude": -7.19, "longitude": 112.64, "hls_url": "//evil/index.m3u8"},
    ]})
    cameras = more.GresikCCTVIngestor().fetch_data()
    assert _ids(cameras) == ["GRESIK-segoromadu-4"]
    assert cameras[0]["media_url"] == "https://cctvkanjeng.gresikkab.go.id/hls/segoromadu-4/index.m3u8"
    assert cameras[0]["media_type"] == "hls"


def test_busan_keeps_its_own_stream_servers_on_8443(monkeypatch):
    _serve(monkeypatch, [
        {"cctvId": "CTV0000134", "instlPos": "신라대입구", "lat": 35.172, "lot": 128.988,
         "hlsAddr": "https://its-stream4.busan.go.kr:8443/rtplive/cctv_134.stream/playlist.m3u8"},
        {"cctvId": "CTV0000135", "lat": 35.17, "lot": 128.98,
         "hlsAddr": "https://its-stream4.busan.go.kr:9999/rtplive/cctv_135.stream/playlist.m3u8"},
        {"cctvId": "CTV0000136", "lat": 35.17, "lot": 128.98,
         "hlsAddr": "https://stream.example.com:8443/rtplive/cctv_136.stream/playlist.m3u8"},
    ])
    cameras = more.BusanITSIngestor().fetch_data()
    assert _ids(cameras) == ["BUSAN-CTV0000134"]
    assert cameras[0]["media_url"].startswith("https://its-stream4.busan.go.kr:8443/")


def test_ulsan_posts_for_the_grid_list(monkeypatch):
    seen = {}

    def fake(url, **kwargs):
        seen.update(kwargs)
        return _JsonResp({"rows": [
            {"cdId": 207, "cdNm": "남목삼거리", "xCrdn": 129.424, "yCrdn": 35.54,
             "addr": "https://webcctv.its.ulsan.kr:7083/server2/live/C0238_02/visumy.m3u8"},
            {"cdId": 208, "xCrdn": 129.42, "yCrdn": 35.54, "addr": "https://webcctv.its.ulsan.kr/x/live/y/visumy.m3u8"},
        ]})

    monkeypatch.setattr(cctv_pipeline, "fetch_with_curl", fake)
    cameras = more.UlsanITSIngestor().fetch_data()
    assert _ids(cameras) == ["ULSAN-207"]
    assert seen["method"] == "POST" and seen["json_data"]["postData"]["serviceName"] == "cctvService"

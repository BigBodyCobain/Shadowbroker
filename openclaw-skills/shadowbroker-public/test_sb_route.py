"""Route and traffic report in the public skill, with the network faked out.

Run: python -m pytest openclaw-skills/shadowbroker-public -q
"""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import sb_public as sp  # noqa: E402
import sb_route as sr  # noqa: E402


def _encode(points, precision=6):
    factor = 10**precision
    out, plat, plon = [], 0, 0
    for lat, lon in points:
        ilat, ilon = round(lat * factor), round(lon * factor)
        for d in (ilat - plat, ilon - plon):
            v = ~(d << 1) if d < 0 else d << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plon = ilat, ilon
    return "".join(out)


LINE = [(39.70 + i * 0.09, -104.99) for i in range(11)]  # ~100 km due north


@pytest.fixture
def net(monkeypatch):
    calls = []

    def fake(url, timeout=25.0):
        calls.append(url)
        if url.startswith(sr.PHOTON_URL):
            if "Nowhere" in url:
                return {"features": []}
            lat = 39.70 if "Denver" in url else 40.60
            return {"features": [{"geometry": {"coordinates": [-104.99, lat]}, "properties": {"name": "Denver" if lat < 40 else "North End", "state": "Colorado"}}]}
        if url.startswith(sr.VALHALLA_URL):
            if calls and "fail-valhalla" in "".join(calls):
                raise OSError("down")
            return {"trip": {"summary": {"length": 100.1, "time": 3900}, "legs": [{"shape": _encode(LINE), "maneuvers": [{"instruction": "Drive north on Test Road.", "length": 100.1, "street_names": ["Test Road"]}]}]}}
        if url.startswith(sr.OSRM_URL):
            return {"code": "Ok", "routes": [{"geometry": _encode(LINE), "distance": 100000, "duration": 3600, "legs": [{"steps": [{"name": "Test Road", "distance": 100000, "maneuver": {"type": "depart"}}]}]}]}
        raise AssertionError(f"unexpected address {url}")

    monkeypatch.setattr(sr, "_get_json", fake)
    monkeypatch.setattr(sr, "MIN_GAP_S", 0)
    return calls


CAMS = [{"id": f"c{i}", "source_agency": "Test DOT", "direction_facing": f"Mile {i}", "lat": 39.70 + i * 0.05, "lon": -104.991, "media_url": f"https://cams.example/{i}.jpg", "media_type": "image"} for i in range(18)]
CAMS.append({"id": "off", "lat": 40.0, "lon": -104.0})
INCS = [
    {"id": "tfl:x", "source": "wzdx-co", "type": "work zone", "description": "Right lane closed", "road": "Test Road", "closure": True, "lat": 40.30, "lon": -104.993},
    {"id": "far", "source": "tfl", "type": "crash", "lat": 51.5, "lon": -0.1},
]


def test_report_picks_cameras_along_the_route_and_lists_incidents(net):
    report = sr.build_report("Denver", "North End", CAMS, INCS, max_cameras=5)
    assert report["route"]["engine"] == "valhalla"
    assert report["route"]["distance_mi"] == pytest.approx(62.2, abs=0.1)
    assert report["cameras"]["near_route"] == 18
    picked = report["cameras"]["picked"]
    assert len(picked) == 5 and all(c["id"] != "off" for c in picked)
    assert [c["along_km"] for c in picked] == sorted(c["along_km"] for c in picked)
    assert report["look_next"][0] == {"cmd": "camera_snapshot", "args": {"id": picked[0]["id"]}}
    assert [i["id"] for i in report["incidents"]] == ["tfl:x"]
    assert report["incidents"][0]["on_route"] is True
    assert "[closed]" in report["summary"] and "camera_snapshot" in report["summary"]
    assert "Incidents: US state DOT work zones (WZDx)" in report["attribution"]
    assert "geometry" not in report["route"]
    assert sr.build_report("Denver", "North End", [], [], geometry=True)["route"]["geometry"][0] == [-104.99, 39.7]


def test_typed_coordinates_skip_the_place_lookup(net):
    report = sr.build_report("39.70,-104.99", "40.60,-104.99", [], [])
    assert not any(u.startswith(sr.PHOTON_URL) for u in net)
    assert report["from"]["lat"] == 39.70


def test_falls_back_to_osrm_and_reports_plain_errors(net, monkeypatch):
    real = sr._get_json

    def valhalla_down(url, timeout=25.0):
        if url.startswith(sr.VALHALLA_URL):
            raise OSError("down")
        return real(url, timeout)

    monkeypatch.setattr(sr, "_get_json", valhalla_down)
    assert sr.build_report("Denver", "North End", [], [])["route"]["engine"] == "osrm"
    with pytest.raises(sr.RouteError, match="no place found"):
        sr.build_report("Nowhere at all", "Denver", [], [])
    with pytest.raises(sr.RouteError, match="not supported"):
        sr.build_report("0,0", "60,100", [], [])


def test_only_the_three_route_servers_can_be_asked():
    with pytest.raises(sr.RouteError):
        sr._get_json("https://example.com/route")


def test_skill_command_reads_cameras_and_incidents_from_the_feed(net):
    layers = {"cctv": CAMS, "traffic_incidents": INCS}

    def layer(key):
        if key not in layers:
            raise sp.PublicSkillError("not published")
        return layers[key]

    stub = SimpleNamespace(feed=SimpleNamespace(layer=layer), _version=lambda: 7)
    res = sp.ShadowBrokerPublicClient._cmd_route_report(stub, {"from": "Denver", "to": "North End", "cameras": 3})
    assert res["ok"] is True and res["data"]["version"] == 7
    assert len(res["data"]["cameras"]["picked"]) == 3 and res["data"]["incidents"]

    layers.pop("traffic_incidents")
    res = sp.ShadowBrokerPublicClient._cmd_route_report(stub, {"from": "Denver", "to": "North End"})
    assert res["ok"] is True and res["data"]["incidents"] == []
    assert sp.ShadowBrokerPublicClient._cmd_route_report(stub, {"from": "Denver"})["ok"] is False


@pytest.mark.parametrize(
    "text,start,dest",
    [
        ("traffic from Denver, CO to Boulder, CO", "Denver, CO", "Boulder, CO"),
        ("How is the drive from Denver to Colorado Springs right now?", "Denver", "Colorado Springs"),
        ("route from 39.7,-104.99 to 40.0,-105.27", "39.7,-104.99", "40.0,-105.27"),
    ],
)
def test_ask_sends_trip_questions_to_the_route_report(text, start, dest):
    plan = sp.route_query(text)
    assert plan["recommended"]["cmd"] == "route_report"
    assert plan["recommended"]["args"] == {"from": start, "to": dest}
    assert "route_report" in sp.READ_COMMANDS


def test_other_questions_are_not_mistaken_for_trips():
    assert sp.route_query("flights from London")["recommended"]["cmd"] != "route_report"
    assert sp.route_query("ships near 36.85, -76.30")["recommended"]["cmd"] != "route_report"

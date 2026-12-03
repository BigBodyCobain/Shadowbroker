"""Road incident feeds: each parser turns its agency's format into the same small record."""

import gzip
from datetime import datetime, timezone

from services.fetchers import traffic_incidents as ti

NOW = datetime(2026, 11, 24, 20, 0, tzinfo=timezone.utc)
FIELDS = {"id", "source", "type", "description", "road", "severity", "closure", "start", "end", "lat", "lon"}


def test_wzdx_work_zone_uses_the_line_middle_and_skips_old_and_far_future_work():
    feed = {
        "features": [
            {
                "id": "a",
                "properties": {
                    "core_details": {"event_type": "work-zone", "road_names": ["I-94 EB"], "description": "Ramp closed"},
                    "start_date": "2026-11-01T00:00:00Z",
                    "end_date": "2026-12-01T00:00:00Z",
                    "vehicle_impact": "all-lanes-closed",
                },
                "geometry": {"type": "LineString", "coordinates": [[-88.0, 43.0], [-87.9, 43.1], [-87.8, 43.2]]},
            },
            {  # already over
                "id": "old",
                "properties": {"core_details": {"event_type": "work-zone"}, "end_date": "2026-11-01T00:00:00Z"},
                "geometry": {"type": "LineString", "coordinates": [[-88.0, 43.0], [-87.9, 43.1]]},
            },
            {  # starts next month
                "id": "later",
                "properties": {"core_details": {"event_type": "work-zone"}, "start_date": "2026-12-20T00:00:00Z"},
                "geometry": {"type": "LineString", "coordinates": [[-88.0, 43.0], [-87.9, 43.1]]},
            },
            {"id": "nogeo", "properties": {"core_details": {"event_type": "detour"}}, "geometry": None},
        ]
    }
    out = ti.parse_wzdx(feed, "wzdx-wi", now=NOW)
    assert [r["id"] for r in out] == ["wzdx-wi:a"]
    r = out[0]
    assert set(r) == FIELDS
    assert (r["lat"], r["lon"]) == (43.1, -87.9)
    assert r["closure"] is True and r["road"] == "I-94 EB" and r["description"] == "Ramp closed"


def test_caltrans_closure_is_described_in_plain_words_and_cancelled_ones_dropped():
    def row(idx, kind="Lane", lanes="2", cancelled="false", start=1795950000, end=1795990000):
        return {
            "lcs": {
                "index": idx,
                "location": {
                    "travelFlowDirection": "North",
                    "begin": {"beginLatitude": "34.0", "beginLongitude": "-118.0", "beginLocationName": "Main St", "beginRoute": "I-5"},
                    "end": {"endLatitude": "34.2", "endLongitude": "-118.2", "endLocationName": "Elm St"},
                },
                "closure": {
                    "closureTimestamp": {"closureStartEpoch": str(start), "closureEndEpoch": str(end), "isClosureEndIndefinite": "false"},
                    "typeOfClosure": kind,
                    "typeOfWork": "Paving",
                    "lanesClosed": lanes,
                    "totalExistingLanes": "4",
                    "code1022": {"isCode1022": cancelled},
                },
            }
        }

    now = datetime.fromtimestamp(1795960000, tz=timezone.utc)
    out = ti.parse_caltrans({"data": [row("a"), row("b", kind="Full", lanes="All"), row("c", cancelled="true")]}, now=now)
    assert [r["id"] for r in out] == ["caltrans:a", "caltrans:b"]
    assert out[0]["description"] == "Lane closure (lanes 2 of 4) for paving, Main St to Elm St"
    assert out[0]["road"] == "I-5 North" and (out[0]["lat"], out[0]["lon"]) == (34.1, -118.1)
    assert out[1]["closure"] is True and "(all lanes)" in out[1]["description"]


def test_tfl_point_is_longitude_first():
    item = {
        "id": "TIMS-1",
        "point": "[-0.116048,51.46082]",
        "severity": "Moderate",
        "category": "Works",
        "subCategory": "Utility works",
        "comments": "Lane restrictions due to gas works.",
        "location": "[A23] BRIXTON HILL",
        "startDateTime": "2026-11-19T14:34:00Z",
        "endDateTime": "2026-11-30T01:00:00Z",
        "streets": [{"closure": "Closed"}],
    }
    (r,) = ti.parse_tfl([item], now=NOW)
    assert (r["lat"], r["lon"]) == (51.46082, -0.11605)
    assert r["type"] == "utility works" and r["severity"] == "moderate" and r["closure"] is True


NDW = b"""<?xml version="1.0" encoding="UTF-8"?>
<mc:messageContainer xmlns:mc="m" xmlns:sit="s" xmlns:loc="l" xmlns:com="c" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
 <sit:situation id="S1"><sit:overallSeverity>high</sit:overallSeverity>
  <sit:situationRecord xsi:type="sit:Accident" id="R1">
   <sit:validity><com:validityTimeSpecification><com:overallStartTime>2026-11-24T19:30:00.123456789Z</com:overallStartTime></com:validityTimeSpecification></sit:validity>
   <sit:locationReference><loc:pointByCoordinates><loc:pointCoordinates><loc:latitude>52.1</loc:latitude><loc:longitude>5.1</loc:longitude></loc:pointCoordinates></loc:pointByCoordinates></sit:locationReference>
  </sit:situationRecord>
 </sit:situation>
 <sit:situation id="S2"><sit:overallSeverity>unknown</sit:overallSeverity>
  <sit:situationRecord xsi:type="sit:RoadOrCarriagewayOrLaneManagement" id="R2">
   <sit:validity><com:validityTimeSpecification><com:overallStartTime>2026-11-13T13:37:17Z</com:overallStartTime><com:overallEndTime>2026-12-04T15:00:00Z</com:overallEndTime></com:validityTimeSpecification></sit:validity>
   <sit:cause><sit:causeType>roadMaintenance</sit:causeType></sit:cause>
   <sit:locationReference><loc:gmlLineString><loc:posList>51.80 4.60 51.81 4.61 51.82 4.62</loc:posList></loc:gmlLineString></sit:locationReference>
   <sit:roadOrCarriagewayOrLaneManagementType>carriagewayClosures</sit:roadOrCarriagewayOrLaneManagementType>
  </sit:situationRecord>
 </sit:situation>
</mc:messageContainer>"""


def test_ndw_datex_records_gzipped_or_not():
    for payload in (NDW, gzip.compress(NDW)):
        crash, closure = ti.parse_ndw(payload, "ndw", now=NOW)
        assert crash["type"] == "crash" and crash["severity"] == "high" and (crash["lat"], crash["lon"]) == (52.1, 5.1)
        assert crash["start"] == "2026-11-24T19:30:00Z"
        # posList is "lat lon lat lon ...": the middle pair, not swapped
        assert (closure["lat"], closure["lon"]) == (51.81, 4.61)
        assert closure["closure"] is True
        assert closure["description"] == "closure (carriageway closures) due to road maintenance"


def test_fetch_merges_sources_keeps_last_good_data_and_puts_closures_first(monkeypatch):
    from services.fetchers._store import _data_lock, latest_data

    class Res:
        def __init__(self, status, payload=None, content=b""):
            self.status_code = status
            self._payload = payload
            self.content = content
            self.headers = {"ETag": '"v1"'}

        def json(self):
            return self._payload

    tfl = [
        {"id": "open", "point": "[-0.1,51.5]", "comments": "Works", "streets": []},
        {"id": "shut", "point": "[-0.2,51.6]", "comments": "Road closed", "hasClosures": True},
    ]
    calls = []

    def fake_get(url, timeout=15, headers=None, follow_redirects=False):
        calls.append((url, dict(headers or {})))
        if "tfl" in url:
            return Res(200, tfl)
        return Res(503)

    monkeypatch.setattr(ti, "fetch_with_curl", fake_get)
    monkeypatch.setattr(ti, "_last_records", {})
    monkeypatch.setattr(ti, "_last_fetch", {})
    monkeypatch.setattr(ti, "_validators", {})
    ti.fetch_traffic_incidents(force=True)
    with _data_lock:
        out = list(latest_data["traffic_incidents"])
    assert [r["id"] for r in out] == ["tfl:shut", "tfl:open"]

    # a later failure keeps the last good records, and the next request is conditional
    tfl.clear()
    monkeypatch.setattr(ti, "fetch_with_curl", lambda url, **kw: (calls.append((url, kw.get("headers"))), Res(304))[1])
    ti._last_fetch.clear()
    ti.fetch_traffic_incidents(force=True)
    with _data_lock:
        assert len(latest_data["traffic_incidents"]) == 2
    tfl_call = [h for u, h in calls if "tfl" in u][-1]
    assert tfl_call.get("If-None-Match") == '"v1"'


def test_sources_can_be_limited(monkeypatch):
    monkeypatch.setenv("SHADOWBROKER_TRAFFIC_FEEDS", "tfl")
    seen = []
    monkeypatch.setattr(ti, "_refresh", lambda name, *a: seen.append(name))
    monkeypatch.setattr(ti, "_last_records", {})
    ti.fetch_traffic_incidents(force=True)
    assert seen == ["tfl"]

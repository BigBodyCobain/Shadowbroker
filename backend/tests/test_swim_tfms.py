"""Tests for FAA SWIM SCDS (TFMS) oceanic track consumer, XML parsing,
callsign deduplication, route enrichment, and strict secret isolation."""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pytest


def _iso_now(offset_s: float = 0.0) -> str:
    return (
        datetime.fromtimestamp(time.time() + offset_s, tz=timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


@pytest.fixture
def clean_swim(monkeypatch):
    from services.fetchers import swim_tfms

    swim_tfms.clear_swim_state()
    for k in swim_tfms.SWIM_ENV_KEYS:
        monkeypatch.delenv(k, raising=False)
    monkeypatch.delenv("SWIM_ENABLED", raising=False)
    swim_tfms._persisted_keys_loaded = True
    yield swim_tfms
    swim_tfms.clear_swim_state()


def test_parse_and_ingest_real_tfms_xml_dms_decimal_metadata_and_heading(clean_swim, monkeypatch):
    swim = clean_swim
    ts1 = _iso_now(-180)
    ts2 = _iso_now(-60)

    # FlightModify carries aircraft model & route
    modify_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<ds:tfmDataService xmlns:ds="urn:us:gov:dot:faa:atm:tfm:tfmdataservice"
  xmlns:fdm="urn:us:gov:dot:faa:atm:tfm:flightdata"
  xmlns:nxce="urn:us:gov:dot:faa:atm:tfm:tfmdatacoreelements"
  xmlns:nxcm="urn:us:gov:dot:faa:atm:tfm:flightdatacommonmessages">
  <fltdOutput>
    <fdm:fltdMessage acid="UAL837" airline="UAL" arrArpt="RJTT" depArpt="KSFO"
      flightRef="99887766" msgType="FlightModify" sourceFacility="KZAK" sourceTimeStamp="{ts1}">
      <fdm:ncsmFlightModify>
        <nxcm:qualifiedAircraftId aircraftCategory="JET" userCategory="COMMERCIAL">
          <nxce:aircraftId>UAL837</nxce:aircraftId>
        </nxcm:qualifiedAircraftId>
        <nxcm:airlineData>
          <nxcm:flightStatusAndSpec>
            <nxcm:aircraftModel>B789</nxcm:aircraftModel>
          </nxcm:flightStatusAndSpec>
        </nxcm:airlineData>
      </fdm:ncsmFlightModify>
    </fdm:fltdMessage>
  </fltdOutput>
</ds:tfmDataService>"""

    # First oceanic track position (DMS format from real FAA TFMS stream)
    track1_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<ds:tfmDataService xmlns:ds="urn:us:gov:dot:faa:atm:tfm:tfmdataservice"
  xmlns:fdm="urn:us:gov:dot:faa:atm:tfm:flightdata"
  xmlns:nxce="urn:us:gov:dot:faa:atm:tfm:tfmdatacoreelements"
  xmlns:nxcm="urn:us:gov:dot:faa:atm:tfm:flightdatacommonmessages">
  <fltdOutput>
    <fdm:fltdMessage acid="UAL837" airline="UAL" arrArpt="RJTT" depArpt="KSFO"
      flightRef="99887766" msgType="trackInformation" sourceFacility="KZAK" sourceTimeStamp="{ts1}">
      <fdm:trackInformation>
        <nxcm:speed>485</nxcm:speed>
        <nxcm:reportedAltitude>
          <nxce:assignedAltitude><nxce:simpleAltitude>380C</nxce:simpleAltitude></nxce:assignedAltitude>
        </nxcm:reportedAltitude>
        <nxcm:position>
          <nxce:latitude><nxce:latitudeDMS degrees="45" direction="NORTH" minutes="00" seconds="00"/></nxce:latitude>
          <nxce:longitude><nxce:longitudeDMS degrees="150" direction="WEST" minutes="00" seconds="00"/></nxce:longitude>
        </nxcm:position>
        <nxcm:timeAtPosition>{ts1}</nxcm:timeAtPosition>
      </fdm:trackInformation>
    </fdm:fltdMessage>
    <fdm:fltdMessage acid="N737CB" airline="XXX" flightRef="148031949"
      msgType="trackInformation" sourceFacility="KMSP" sourceTimeStamp="{ts1}">
      <fdm:trackInformation>
        <nxcm:speed>111</nxcm:speed>
        <nxcm:reportedAltitude>
          <nxce:assignedAltitude><nxce:simpleAltitude>041</nxce:simpleAltitude></nxce:assignedAltitude>
        </nxcm:reportedAltitude>
        <nxcm:position>
          <nxce:latitude><nxce:latitudeDecimal>44.6833</nxce:latitudeDecimal></nxce:latitude>
          <nxce:longitude><nxce:longitudeDecimal>-93.4667</nxce:longitudeDecimal></nxce:longitude>
        </nxcm:position>
        <nxcm:timeAtPosition>{ts1}</nxcm:timeAtPosition>
      </fdm:trackInformation>
    </fdm:fltdMessage>
  </fltdOutput>
</ds:tfmDataService>"""

    # Second oceanic track position slightly west-northwest -> derives heading ~270..300°
    track2_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<ds:tfmDataService xmlns:ds="urn:us:gov:dot:faa:atm:tfm:tfmdataservice"
  xmlns:fdm="urn:us:gov:dot:faa:atm:tfm:flightdata"
  xmlns:nxce="urn:us:gov:dot:faa:atm:tfm:tfmdatacoreelements"
  xmlns:nxcm="urn:us:gov:dot:faa:atm:tfm:flightdatacommonmessages">
  <fltdOutput>
    <fdm:fltdMessage acid="UAL837" flightRef="99887766"
      msgType="trackInformation" sourceFacility="KZAK" sourceTimeStamp="{ts2}">
      <fdm:trackInformation>
        <nxcm:speed>490</nxcm:speed>
        <nxcm:reportedAltitude>
          <nxce:assignedAltitude><nxce:simpleAltitude>380</nxce:simpleAltitude></nxce:assignedAltitude>
        </nxcm:reportedAltitude>
        <nxcm:position>
          <nxce:latitude><nxce:latitudeDMS degrees="45" direction="NORTH" minutes="30" seconds="00"/></nxce:latitude>
          <nxce:longitude><nxce:longitudeDMS degrees="152" direction="WEST" minutes="00" seconds="00"/></nxce:longitude>
        </nxcm:position>
        <nxcm:timeAtPosition>{ts2}</nxcm:timeAtPosition>
      </fdm:trackInformation>
    </fdm:fltdMessage>
  </fltdOutput>
</ds:tfmDataService>"""

    assert swim.ingest_tfms_xml(modify_xml) == 0  # metadata only
    assert swim.ingest_tfms_xml(track1_xml) == 2
    assert swim.ingest_tfms_xml(track2_xml) == 1

    tracks = {t["flight"]: t for t in swim.get_recent_swim_tracks()}
    assert set(tracks.keys()) == {"UAL837", "N737CB"}

    ual = tracks["UAL837"]
    assert ual["hex"] == "swim-99887766"
    assert ual["t"] == "B789"  # inherited from FlightModify!
    assert ual["swim_dep_arpt"] == "KSFO"
    assert ual["swim_arr_arpt"] == "RJTT"
    assert ual["lat"] == pytest.approx(45.5, abs=1e-4)
    assert ual["lon"] == pytest.approx(-152.0, abs=1e-4)
    assert ual["alt_baro"] == 38000.0
    assert ual["gs"] == 490.0
    assert 280.0 <= ual["track"] <= 300.0  # WNW heading derived from consecutive points
    assert ual["source"] == "FAA SWIM (TFMS)"

    ga = tracks["N737CB"]
    assert ga["r"] == "N737CB"  # US tail preserved
    assert ga["alt_baro"] == 4100.0
    assert ga["lat"] == pytest.approx(44.6833, abs=1e-4)
    assert ga["lon"] == pytest.approx(-93.4667, abs=1e-4)


def test_swim_rejects_xxe_stale_and_invalid_coords(clean_swim):
    swim = clean_swim
    stale_ts = _iso_now(-7200)
    # XXE entity expansion must be rejected safely by defusedxml
    xxe = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><foo>&xxe;</foo>'
    assert swim.ingest_tfms_xml(xxe) == 0

    bad_xml = f"""<tfmDataService><fltdOutput>
      <fltdMessage acid="OLD1" flightRef="1" sourceTimeStamp="{stale_ts}">
        <trackInformation><position>
          <latitude><latitudeDMS degrees="40" direction="NORTH" minutes="10"/></latitude>
          <longitude><longitudeDMS degrees="140" direction="WEST" minutes="10"/></longitude>
        </position></trackInformation>
      </fltdMessage>
      <fltdMessage acid="BAD1" flightRef="2" sourceTimeStamp="{_iso_now(-10)}">
        <trackInformation><position>
          <latitude><latitudeDMS degrees="0" direction="NORTH" minutes="0"/></latitude>
          <longitude><longitudeDMS degrees="0" direction="WEST" minutes="0"/></longitude>
        </position></trackInformation>
      </fltdMessage>
    </fltdOutput></tfmDataService>"""
    assert swim.ingest_tfms_xml(bad_xml) == 0
    assert swim.get_recent_swim_tracks() == []


def test_swim_dedup_by_callsign_and_route_fallback_in_flights_pipeline(clean_swim, monkeypatch):
    from services.fetchers import flights
    from services.fetchers._store import latest_data, _data_lock

    swim = clean_swim
    flights.clear_oceanic_anchors()
    with _data_lock:
        for k in ("flights", "commercial_flights", "private_flights", "private_jets", "tracked_flights"):
            latest_data[k] = []

    now = time.time()
    # Terrestrial ADS-B already has UAL100; mid-Pacific JAL005 is ONLY in FAA SWIM TFMS
    with flights._opensky_cache_lock:
        flights.last_opensky_fetch = now
        flights.cached_opensky_flights = []
    monkeypatch.setattr(flights, "_fetch_supplemental_sources", lambda seen: [])
    monkeypatch.setattr(flights, "_fetch_avioadsb_adsc", lambda seen: [])
    monkeypatch.setattr(flights, "get_recent_datalink_positions", lambda: [])
    monkeypatch.setattr(flights, "lookup_route", lambda _: None)
    monkeypatch.setattr(flights, "lookup_aircraft_type", lambda _: "")
    monkeypatch.setattr(
        flights,
        "lookup_airport",
        lambda code: {
            "KLAX": {"name": "Los Angeles Intl", "iata": "LAX", "lat": 33.9416, "lon": -118.4085},
            "RJTT": {"name": "Tokyo Haneda", "iata": "HND", "lat": 35.5494, "lon": 139.7798},
        }.get(code.upper()),
    )

    ts = _iso_now(-30)
    swim.ingest_tfms_xml(
        f"""<tfmDataService><fltdOutput>
          <fltdMessage acid="UAL100" flightRef="1001" sourceTimeStamp="{ts}">
            <trackInformation><speed>450</speed><position>
              <latitude><latitudeDecimal>40.1</latitudeDecimal></latitude>
              <longitude><longitudeDecimal>-74.2</longitudeDecimal></longitude>
            </position></trackInformation>
          </fltdMessage>
          <fltdMessage acid="JAL005" depArpt="KLAX" arrArpt="RJTT" flightRef="2002" sourceTimeStamp="{ts}">
            <trackInformation><speed>480</speed>
              <reportedAltitude><assignedAltitude><simpleAltitude>390C</simpleAltitude></assignedAltitude></reportedAltitude>
              <position>
                <latitude><latitudeDecimal>47.25</latitudeDecimal></latitude>
                <longitude><longitudeDecimal>-168.5</longitudeDecimal></longitude>
              </position>
            </trackInformation>
          </fltdMessage>
        </fltdOutput></tfmDataService>"""
    )

    terrestrial = [
        {
            "hex": "a10000",
            "flight": "UAL100",
            "r": "N100UA",
            "t": "B77W",
            "lat": 40.12,
            "lon": -74.18,
            "alt_baro": 35000,
            "track": 65.0,
            "gs": 455.0,
            "source": "adsb.lol",
        }
    ]
    flights._enrich_with_opensky_and_supplemental(terrestrial)

    with _data_lock:
        by_cs = {f["callsign"]: f for f in latest_data.get("flights", [])}

    # UAL100 must NOT be duplicated; terrestrial adsb.lol wins
    assert len(latest_data["flights"]) == 2
    assert by_cs["UAL100"]["source"] == "adsb.lol"
    assert by_cs["JAL005"]["source"] == "FAA SWIM (TFMS)"
    assert by_cs["JAL005"]["origin_name"] == "LAX: Los Angeles Intl"
    assert by_cs["JAL005"]["dest_name"] == "HND: Tokyo Haneda"
    assert by_cs["JAL005"]["origin_loc"] == [-118.4085, 33.9416]
    assert by_cs["JAL005"]["dest_loc"] == [139.7798, 35.5494]


def test_swim_secrets_redaction_registry_and_bridge_canary(clean_swim, tmp_path, monkeypatch):
    from services import api_settings

    swim = clean_swim
    fake_url = "tcps://example-broker.invalid:55443"
    fake_vpn = "TFMS"
    fake_q = "YOUR_EXAMPLE_" + "SWIM_QUEUE_12345"
    fake_user = "YOUR_EXAMPLE_" + "SWIM_USER_12345"
    fake_pass = "YOUR_EXAMPLE_" + "SWIM_PASS_98765"

    monkeypatch.setenv("SWIM_JMS_URL", fake_url)
    monkeypatch.setenv("SWIM_MESSAGE_VPN", fake_vpn)
    monkeypatch.setenv("SWIM_QUEUE_NAME", fake_q)
    monkeypatch.setenv("SWIM_USERNAME", fake_user)
    monkeypatch.setenv("SWIM_PASSWORD", fake_pass)

    assert swim.is_swim_configured() is True
    redacted = swim._redact_swim_secrets(
        f"TLS handshake failed for example-broker.invalid ({fake_url}) user={fake_user} pass={fake_pass} q={fake_q}"
    )
    for secret in (
        fake_url,
        "example-broker.invalid:55443",
        "example-broker.invalid",
        fake_q,
        fake_user,
        fake_pass,
    ):
        assert secret not in redacted

    repo_root = Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(repo_root / "viewer" / "bridge"))
    import bridge  # noqa: E402

    # All 5 SWIM keys must be in API_REGISTRY, ALLOWED_ENV_KEYS, both .env.examples,
    # public-layers.json, main.py, docker-compose.yml, and check-dist.mjs
    env_example = (repo_root / "backend" / ".env.example").read_text(encoding="utf-8")
    root_env_example = (repo_root / ".env.example").read_text(encoding="utf-8")
    check_dist = (repo_root / "viewer" / "web" / "check-dist.mjs").read_text(encoding="utf-8")
    policy = json.loads((repo_root / "viewer" / "public-layers.json").read_text(encoding="utf-8"))
    main_py = (repo_root / "backend" / "main.py").read_text(encoding="utf-8")
    compose = (repo_root / "docker-compose.yml").read_text(encoding="utf-8")

    for k in swim.SWIM_ENV_KEYS:
        assert k in api_settings.ALLOWED_ENV_KEYS
        assert f"{k}=" in env_example
        assert f"{k}=" in root_env_example
        assert f"'{k}'" in check_dist
        assert k in policy["engine_keys"]
        assert f'"{k}"' in main_py
        assert f"{k}=" in compose

    # Bridge secret canary MUST catch ALL 5 SWIM credentials (and NOT treat SWIM_ENABLED as a secret)
    env_file = tmp_path / "swim_test.env"
    env_file.write_text(
        f"SWIM_ENABLED=true\nSWIM_JMS_URL={fake_url}\nSWIM_QUEUE_NAME={fake_q}\nSWIM_USERNAME={fake_user}\nSWIM_PASSWORD={fake_pass}\n",
        encoding="utf-8",
    )
    secrets = bridge.load_secret_values([env_file], environ={})
    assert "true" not in secrets
    for secret in (fake_url, fake_q, fake_user, fake_pass):
        assert secret in secrets
        with pytest.raises(bridge.BridgeRefusal):
            bridge.assert_no_secrets(f'{{"leak": "{secret}"}}'.encode("utf-8"), secrets, "fast.json")


def test_swim_ignores_non_track_coords_and_preserves_partial_alt_speed(clean_swim):
    swim = clean_swim
    ts1 = _iso_now(-120)
    ts2 = _iso_now(-60)
    ts3 = _iso_now(-30)

    # Initial valid trackInformation with altitude + speed
    assert (
        swim.ingest_tfms_xml(
            f"""<tfmDataService><fltdOutput>
              <fltdMessage acid="DAL400" flightRef="777" msgType="trackInformation" sourceTimeStamp="{ts1}">
                <trackInformation>
                  <speed>470</speed>
                  <reportedAltitude><assignedAltitude><simpleAltitude>370C</simpleAltitude></assignedAltitude></reportedAltitude>
                  <position>
                    <latitude><latitudeDecimal>42.0</latitudeDecimal></latitude>
                    <longitude><longitudeDecimal>-45.0</longitudeDecimal></longitude>
                  </position>
                  <timeAtPosition>{ts1}</timeAtPosition>
                </trackInformation>
              </fltdMessage>
            </fltdOutput></tfmDataService>"""
        )
        == 1
    )

    # Non-track FlightModify / BoundaryCrossingUpdate carrying DMS coords MUST emit 0 tracks and NOT clobber position
    assert (
        swim.ingest_tfms_xml(
            f"""<tfmDataService><fltdOutput>
              <fltdMessage acid="DAL400" flightRef="777" msgType="BoundaryCrossingUpdate" sourceTimeStamp="{ts2}">
                <boundaryCrossingUpdate>
                  <aircraftModel>A333</aircraftModel>
                  <boundaryPosition>
                    <latitude><latitudeDMS degrees="10" direction="NORTH" minutes="00"/></latitude>
                    <longitude><longitudeDMS degrees="10" direction="WEST" minutes="00"/></longitude>
                  </boundaryPosition>
                </boundaryCrossingUpdate>
              </fltdMessage>
            </fltdOutput></tfmDataService>"""
        )
        == 0
    )
    tracks = {t["flight"]: t for t in swim.get_recent_swim_tracks()}
    assert tracks["DAL400"]["lat"] == pytest.approx(42.0, abs=1e-4)
    assert tracks["DAL400"]["lon"] == pytest.approx(-45.0, abs=1e-4)

    # Partial trackInformation omitting altitude & speed MUST preserve prior alt_ft (37000) & gs (470)
    assert (
        swim.ingest_tfms_xml(
            f"""<tfmDataService><fltdOutput>
              <fltdMessage acid="DAL400" flightRef="777" msgType="trackInformation" sourceTimeStamp="{ts3}">
                <trackInformation>
                  <position>
                    <latitude><latitudeDecimal>42.5</latitudeDecimal></latitude>
                    <longitude><longitudeDecimal>-42.0</longitudeDecimal></longitude>
                  </position>
                  <timeAtPosition>{ts3}</timeAtPosition>
                </trackInformation>
              </fltdMessage>
            </fltdOutput></tfmDataService>"""
        )
        == 1
    )
    tracks = {t["flight"]: t for t in swim.get_recent_swim_tracks()}
    assert tracks["DAL400"]["lat"] == pytest.approx(42.5, abs=1e-4)
    assert tracks["DAL400"]["alt_baro"] == 37000.0
    assert tracks["DAL400"]["gs"] == 470.0
    assert tracks["DAL400"]["t"] == "A333"  # metadata still updated from non-track message!


def test_adsb_swim_handoff_zero_duplicates_and_no_phantom_estimate(clean_swim, monkeypatch):
    from services.fetchers import flights
    from services.fetchers._store import latest_data, _data_lock

    flights.clear_oceanic_anchors()
    with _data_lock:
        for k in ("flights", "commercial_flights", "private_flights", "private_jets", "tracked_flights"):
            latest_data[k] = []

    lax_loc = [-118.4085, 33.9416]
    hnd_loc = [139.7798, 35.5494]
    monkeypatch.setattr(
        flights,
        "lookup_route",
        lambda cs: {
            "orig_name": "LAX: Los Angeles",
            "dest_name": "HND: Tokyo Haneda",
            "orig_loc": lax_loc,
            "dest_loc": hnd_loc,
        }
        if cs.upper() == "UAL837"
        else None,
    )
    monkeypatch.setattr(flights, "lookup_aircraft_type", lambda _: "B789")

    t0 = 1_800_000_000.0
    brg = flights._initial_bearing(36.5, -124.0, hnd_loc[1], hnd_loc[0])
    monkeypatch.setattr(flights.time, "time", lambda: t0)

    # 1) Coastal ADS-B sees UAL837 under 6-char hex a83700 (creates oceanic anchor)
    flights._classify_and_publish(
        [
            {
                "hex": "a83700",
                "flight": "UAL837",
                "r": "N837UA",
                "t": "B789",
                "lat": 36.5,
                "lon": -124.0,
                "alt_baro": 36000,
                "track": brg,
                "gs": 480.0,
                "source": "OpenSky",
                "pos_ts": t0,
            }
        ]
    )

    # 2) +30s (inside 120s _merge_category window): coastal ADS-B drops off, live SWIM picks it up under swim-9988
    # MUST produce exactly 1 aircraft (no 2-min handoff double!)
    t1 = t0 + 30.0
    monkeypatch.setattr(flights.time, "time", lambda: t1)
    flights._classify_and_publish(
        [
            {
                "hex": "swim-9988",
                "flight": "UAL837",
                "r": "N/A",
                "t": "B789",
                "lat": 37.0,
                "lon": -125.0,
                "alt_baro": 36000,
                "track": brg,
                "gs": 480.0,
                "source": "FAA SWIM (TFMS)",
                "pos_ts": t1,
            }
        ]
    )
    with _data_lock:
        u1 = [f for f in latest_data["commercial_flights"] if f["callsign"] == "UAL837"]
    assert len(u1) == 1
    assert u1[0]["source"] == "FAA SWIM (TFMS)"
    assert not u1[0].get("estimated")

    # 3) +300s (past 120s estimate threshold): live SWIM still tracks UAL837 -> MUST NOT emit phantom Estimated (Oceanic) for a83700!
    t2 = t0 + 300.0
    monkeypatch.setattr(flights.time, "time", lambda: t2)
    flights._classify_and_publish(
        [
            {
                "hex": "swim-9988",
                "flight": "UAL837",
                "r": "N/A",
                "t": "B789",
                "lat": 39.0,
                "lon": -130.0,
                "alt_baro": 36000,
                "track": brg,
                "gs": 480.0,
                "source": "FAA SWIM (TFMS)",
                "pos_ts": t2,
            }
        ]
    )
    with _data_lock:
        u2 = [f for f in latest_data["commercial_flights"] if f["callsign"] == "UAL837"]
    assert len(u2) == 1
    assert u2[0]["source"] == "FAA SWIM (TFMS)"
    assert not u2[0].get("estimated")

    # 4) +330s: Tokyo/coastal ADS-B re-acquires UAL837 under hex a83700 -> MUST produce exactly 1 aircraft (ADS-B wins, no double!)
    t3 = t0 + 330.0
    monkeypatch.setattr(flights.time, "time", lambda: t3)
    flights._classify_and_publish(
        [
            {
                "hex": "a83700",
                "flight": "UAL837",
                "r": "N837UA",
                "t": "B789",
                "lat": 36.2,
                "lon": 141.5,
                "alt_baro": 14000,
                "track": 240.0,
                "gs": 320.0,
                "source": "adsb.lol",
                "pos_ts": t3,
            }
        ]
    )
    with _data_lock:
        u3 = [f for f in latest_data["commercial_flights"] if f["callsign"] == "UAL837"]
    assert len(u3) == 1
    assert u3[0]["source"] == "adsb.lol"
    flights.clear_oceanic_anchors()


def test_swim_restart_uses_per_worker_stop_events_and_kill_switch(clean_swim, monkeypatch):
    import threading

    swim = clean_swim
    for k in swim.SWIM_ENV_KEYS:
        monkeypatch.setenv(k, "YOUR_EXAMPLE_" + k)

    seen_events: list[threading.Event] = []
    started_gate = threading.Event()

    def fake_worker(stop_ev: threading.Event):
        seen_events.append(stop_ev)
        started_gate.set()
        stop_ev.wait(timeout=5.0)

    monkeypatch.setattr(swim, "_swim_worker_loop", fake_worker)

    assert swim.start_swim_stream() is True
    assert started_gate.wait(timeout=2.0)
    first_ev = seen_events[0]

    # Rapid restarts MUST leave prior stop_events permanently set and never un-stop old workers
    for _ in range(3):
        started_gate.clear()
        assert swim.restart_swim_stream(timeout=2.0) is True
        assert started_gate.wait(timeout=2.0)

    assert first_ev.is_set() is True
    assert all(ev.is_set() for ev in seen_events[:-1])
    assert seen_events[-1].is_set() is False

    # SWIM_ENABLED=false kills track retrieval immediately
    swim.ingest_tfms_xml(
        f"""<tfmDataService><fltdOutput>
          <fltdMessage acid="TEST1" flightRef="1" msgType="trackInformation" sourceTimeStamp="{_iso_now(-10)}">
            <trackInformation><position>
              <latitude><latitudeDecimal>35.0</latitudeDecimal></latitude>
              <longitude><longitudeDecimal>-140.0</longitudeDecimal></longitude>
            </position></trackInformation>
          </fltdMessage>
        </fltdOutput></tfmDataService>"""
    )
    assert len(swim.get_recent_swim_tracks()) == 1
    monkeypatch.setenv("SWIM_ENABLED", "false")
    assert swim.get_recent_swim_tracks() == []

    swim.stop_swim_stream(timeout=2.0)
    assert seen_events[-1].is_set() is True

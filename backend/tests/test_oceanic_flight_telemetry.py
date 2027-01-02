"""Tests for oceanic ADS-C (AvioADSB), Airframes position extraction, remote adsb.fi
gap-fill, rate-limit/backoff compliance, and secret isolation."""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest


class _FakeResp:
    def __init__(self, status_code: int = 200, payload=None, text: str = "", headers: dict | None = None):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}
        self.text = text or (json.dumps(self._payload) if isinstance(self._payload, (dict, list)) else "")
        self.headers = headers or {}

    def json(self):
        return self._payload


@pytest.fixture
def reset_flight_state(monkeypatch):
    from services.fetchers import flights, military

    flights.reset_flight_provider_backoffs()
    military.reset_military_provider_backoffs()
    with flights._avioadsb_cache_lock:
        flights.cached_avioadsb_flights = []
    with flights._supplemental_cache_lock:
        flights.cached_supplemental_flights = []
    monkeypatch.delenv("AVIOADSB_API_KEY", raising=False)
    monkeypatch.delenv("AVIOADSB_ENABLED", raising=False)
    monkeypatch.delenv("AIRPLANES_LIVE_API_KEY", raising=False)
    monkeypatch.delenv("ADSB_LOL_API_KEY", raising=False)
    yield flights, military
    flights.reset_flight_provider_backoffs()
    military.reset_military_provider_backoffs()


# ---------------------------------------------------------------------------
# AvioADSB ADS-C oceanic fetcher
# ---------------------------------------------------------------------------


def test_avioadsb_adsc_parses_oceanic_and_predicted_bearing(reset_flight_state, monkeypatch):
    flights, _ = reset_flight_state
    now = time.time()

    payload = {
        "reports": [
            {
                "hex": "aaa3c9",
                "tail": "N785HA",
                "t": "B789",
                "flight": "HA0121",
                "link": "satcom",
                "adsc": {
                    "lat": 45.0,
                    "lon": -130.0,
                    "alt_ft": 38000,
                    "timestamp": now - 120,
                    # No earth_ref: bearing should be derived from predicted_route.next (due west -> ~270 deg)
                    "predicted_route": {"next": {"lat": 45.0, "lon": -135.0, "alt_ft": 38000}},
                },
            },
            {
                "hex": "06432b",
                "tail": "5N-CEG",
                "t": "B772",
                "flight": "P47576",
                "link": "hfdl",
                "adsc": {
                    "lat": 12.5,
                    "lon": -28.4,
                    "alt_ft": 39000,
                    "timestamp": now - 60,
                    "earth_ref": {"true_track": 350.2, "ground_speed_kt": 445.0},
                },
            },
            # Stale report (>45 min old) — must be dropped
            {
                "hex": "111111",
                "tail": "OLD1",
                "adsc": {"lat": 30.0, "lon": -40.0, "alt_ft": 35000, "timestamp": now - 4000},
            },
            # Invalid (0, 0) report — must be dropped
            {
                "hex": "222222",
                "tail": "ZERO",
                "adsc": {"lat": 0.0, "lon": 0.0, "alt_ft": 35000, "timestamp": now - 30},
            },
            # Already seen in terrestrial ADS-B — must be excluded by seen_hex
            {
                "hex": "333333",
                "tail": "SEEN",
                "adsc": {"lat": 40.0, "lon": -50.0, "alt_ft": 35000, "timestamp": now - 30},
            },
        ]
    }

    calls = []

    def fake_fetch(url, timeout=12, headers=None):
        calls.append((url, headers))
        return _FakeResp(200, payload, headers={"X-RateLimit-Remaining": "85"})

    monkeypatch.setattr(flights, "fetch_with_curl", fake_fetch)

    res = flights._fetch_avioadsb_adsc({"333333"})
    assert len(calls) == 1
    assert calls[0][0].endswith("?limit=50")
    assert calls[0][1] is None  # no key sent anonymously

    by_hex = {r["hex"]: r for r in res}
    assert set(by_hex.keys()) == {"aaa3c9", "06432b"}
    assert by_hex["aaa3c9"]["source"] == "AvioADSB (ADS-C)"
    assert 265.0 <= by_hex["aaa3c9"]["track"] <= 275.0
    assert by_hex["06432b"]["track"] == 350.2
    assert by_hex["06432b"]["gs"] == 445.0

    # Immediate second call must use cache (0 additional HTTP requests)
    res2 = flights._fetch_avioadsb_adsc({"333333", "06432b"})
    assert len(calls) == 1
    assert [r["hex"] for r in res2] == ["aaa3c9"]


def test_avioadsb_respects_rate_limit_remaining_and_429_backoff(reset_flight_state, monkeypatch):
    flights, _ = reset_flight_state
    now = time.time()

    calls = []

    def fake_fetch_low_rem(url, timeout=12, headers=None):
        calls.append((url, headers))
        return _FakeResp(
            200,
            {
                "reports": [
                    {
                        "hex": "abcdef",
                        "flight": "OCN1",
                        "adsc": {"lat": 48.0, "lon": -35.0, "alt_ft": 37000, "timestamp": now - 10},
                    }
                ]
            },
            headers={"X-RateLimit-Remaining": "3", "X-RateLimit-Reset": "7200"},
        )

    monkeypatch.setattr(flights, "fetch_with_curl", fake_fetch_low_rem)
    res = flights._fetch_avioadsb_adsc(set())
    assert len(res) == 1
    assert flights.avioadsb_backoff_until > now + 3500

    # Simulate 429 on a fresh cycle with an API key
    flights.reset_flight_provider_backoffs()
    synthetic_key = "YOUR_EXAMPLE_" + "AVIOADSB_VALUE"
    monkeypatch.setenv("AVIOADSB_API_KEY", synthetic_key)

    def fake_fetch_429(url, timeout=12, headers=None):
        calls.append((url, headers))
        return _FakeResp(429, {"detail": "rate limit"}, headers={"Retry-After": "900"})

    monkeypatch.setattr(flights, "fetch_with_curl", fake_fetch_429)
    res_429 = flights._fetch_avioadsb_adsc(set())
    assert calls[-1][0].endswith("?limit=500")
    assert calls[-1][1] == {"X-API-Key": synthetic_key}
    # Still serves non-stale cached aircraft without throwing
    assert len(res_429) == 1
    assert flights.avioadsb_backoff_until >= time.time() + 850

    # Keyed 422 (inactive contributor key) degrades to anonymous limit=50 without crashing
    flights.reset_flight_provider_backoffs()
    monkeypatch.setattr(
        flights,
        "fetch_with_curl",
        lambda url, timeout=12, headers=None: _FakeResp(
            422, {"detail": "limit is capped at 50 on the anonymous tier"}
        ),
    )
    flights._fetch_avioadsb_adsc(set())
    assert flights._avioadsb_force_anon_limit is True


def test_avioadsb_kill_switch(reset_flight_state, monkeypatch):
    flights, _ = reset_flight_state
    monkeypatch.setenv("AVIOADSB_ENABLED", "false")
    called = False

    def fail_fetch(*a, **kw):
        nonlocal called
        called = True
        raise AssertionError("Should not call network when disabled")

    monkeypatch.setattr(flights, "fetch_with_curl", fail_fetch)
    assert flights._fetch_avioadsb_adsc(set()) == []
    assert not called


# ---------------------------------------------------------------------------
# Airframes.io oceanic/remote position extraction (zero extra API calls)
# ---------------------------------------------------------------------------


def test_airframes_extracts_structured_and_text_positions(tmp_path, monkeypatch):
    from services.fetchers import airframes

    monkeypatch.setattr(airframes, "_CACHE_PATH", tmp_path / "af.json")
    monkeypatch.setattr(airframes, "_DATA_DIR", tmp_path)
    airframes._cache = {
        "last_sync_at": None,
        "last_success_at": None,
        "last_error": None,
        "pages_fetched": 0,
        "messages_ingested": 0,
        "bulk_pages_this_cycle": 0,
        "ticks_processed": 0,
        "by_icao": {},
        "by_tail": {},
        "by_callsign": {},
        "positions_by_icao": {},
    }
    airframes._cache_loaded = True

    now_dt = datetime.now(timezone.utc)
    recent_iso = now_dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    stale_iso = (now_dt - timedelta(hours=2)).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    batch = [
        # Structured position from SATCOM/ADS-C
        {
            "id": 1,
            "timestamp": recent_iso,
            "sourceType": "satcom",
            "fromHex": "A1B2C3",
            "tail": "N777AF",
            "flightNumber": "AF006",
            "text": "ADS-C BASIC",
            "decoded": {
                "adsc": {
                    "lat": 47.25,
                    "lon": -38.50,
                    "alt_ft": 37000,
                    "earth_ref": {"true_track": 255.0, "ground_speed_kt": 460.0},
                }
            },
        },
        # Text-only oceanic ACARS position report (POS DDMM.m + FL)
        {
            "id": 2,
            "timestamp": recent_iso,
            "sourceType": "hfdl",
            "fromHex": "D4E5F6",
            "tail": "G-BOAC",
            "flightNumber": "BA117",
            "text": "/POS N5130.0W03015.0 FL380 ETA 1420",
        },
        # Stale position (>45 min) — must not be returned
        {
            "id": 3,
            "timestamp": stale_iso,
            "sourceType": "hfdl",
            "fromHex": "999999",
            "text": "POS N4000.0W04000.0 FL350",
        },
        # Invalid minutes (>=60) — must be rejected
        {
            "id": 4,
            "timestamp": recent_iso,
            "sourceType": "acars",
            "fromHex": "888888",
            "text": "POS N5199.0W03099.0 FL350",
        },
    ]

    assert airframes._ingest_messages_batch(batch) == 4
    positions = airframes.get_recent_datalink_positions()
    by_hex = {p["hex"]: p for p in positions}

    assert set(by_hex.keys()) == {"a1b2c3", "d4e5f6"}
    assert by_hex["a1b2c3"]["lat"] == pytest.approx(47.25, abs=1e-4)
    assert by_hex["a1b2c3"]["lon"] == pytest.approx(-38.50, abs=1e-4)
    assert by_hex["a1b2c3"]["alt_baro"] == 37000.0
    assert by_hex["a1b2c3"]["track"] == 255.0
    assert by_hex["a1b2c3"]["source"] == "Airframes.io (Datalink)"

    assert by_hex["d4e5f6"]["lat"] == pytest.approx(51.5, abs=1e-3)
    assert by_hex["d4e5f6"]["lon"] == pytest.approx(-30.25, abs=1e-3)
    assert by_hex["d4e5f6"]["alt_baro"] == 38000


# ---------------------------------------------------------------------------
# Supplemental adsb.fi, airplanes.live key gate, and adsb.lol cooldown
# ---------------------------------------------------------------------------


def test_airplanes_live_skipped_without_key_and_adsb_fi_aborts_on_429(reset_flight_state, monkeypatch):
    flights, military = reset_flight_state
    monkeypatch.setattr(flights.time, "sleep", lambda _: None)

    seen_urls = []

    def fake_fetch(url, timeout=10, headers=None):
        seen_urls.append((url, headers))
        if "adsb.fi" in url:
            if len(seen_urls) == 1:
                return _FakeResp(
                    200,
                    {"ac": [{"hex": "fi0001", "lat": 38.7, "lon": -27.2, "alt_baro": 36000}]},
                )
            return _FakeResp(429, {}, headers={"Retry-After": "1200"})
        raise AssertionError(f"Unexpected unkeyed request to {url}")

    monkeypatch.setattr(flights, "fetch_with_curl", fake_fetch)

    # All blind-spot regions must stay <= 250 NM and include Africa + Atlantic + Pacific
    assert all(r["radius_nm"] <= 250 for r in flights._BLIND_SPOT_REGIONS)
    region_names = {r["name"] for r in flights._BLIND_SPOT_REGIONS}
    assert {"Azores", "Reykjavik", "Hawaii", "Cairo", "Johannesburg"}.issubset(region_names)

    results = flights._fetch_supplemental_sources(set())
    # Must NOT have called airplanes.live without a key
    assert not any("airplanes.live" in u for u, _ in seen_urls)
    # Must have aborted immediately on the 2nd adsb.fi call (429) instead of hammering all 22 regions
    assert len(seen_urls) == 2
    assert [r["hex"] for r in results] == ["fi0001"]
    assert results[0]["supplemental_source"] == "adsb.fi"
    assert flights._adsb_fi_backoff_until > time.time() + 1000

    # Military fetcher also skips airplanes.live without a key
    mil_urls = []
    from services.fetchers import _store as store_module

    monkeypatch.setattr(store_module, "is_any_active", lambda *_: True)
    monkeypatch.setattr(
        military,
        "fetch_with_curl",
        lambda url, timeout=10, headers=None: (mil_urls.append(url), _FakeResp(200, {"ac": []}))[1],
    )
    military.fetch_military_flights()
    assert mil_urls == ["https://api.adsb.lol/v2/mil"]


def test_adsb_lol_radius_cap_and_429_trigger_cooldown(reset_flight_state, monkeypatch):
    flights, _ = reset_flight_state
    calls = []

    def fake_400(url, timeout=10, headers=None):
        calls.append(url)
        return _FakeResp(400, text="radius exceeds 250 NM")

    monkeypatch.setattr(flights, "fetch_with_curl", fake_400)
    assert flights._fetch_adsb_lol_regions() == []
    first_count = len(calls)
    assert first_count >= 1
    assert flights._adsb_lol_backoff_until > time.time() + 1000

    # Next cycle during cooldown makes 0 calls
    assert flights._fetch_adsb_lol_regions() == []
    assert len(calls) == first_count


# ---------------------------------------------------------------------------
# API Settings, Public Engine Policy, and Secret-Leakage Guard
# ---------------------------------------------------------------------------


def test_new_flight_keys_in_registry_env_and_viewer_secret_guard(tmp_path):
    from services import api_settings

    repo_root = Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(repo_root / "viewer" / "bridge"))
    import bridge  # noqa: E402

    for env_key in ("AVIOADSB_API_KEY", "AIRPLANES_LIVE_API_KEY", "ADSB_LOL_API_KEY", "AIRFRAMES_API_KEY"):
        assert env_key in api_settings.ALLOWED_ENV_KEYS

    # Must be listed in backend/.env.example so viewer/web/check-dist.mjs guards them
    env_example = (repo_root / "backend" / ".env.example").read_text(encoding="utf-8")
    for env_key in ("AVIOADSB_API_KEY", "AIRPLANES_LIVE_API_KEY", "ADSB_LOL_API_KEY", "AIRFRAMES_API_KEY"):
        assert f"{env_key}=" in env_example

    # Must be listed in viewer/public-layers.json engine_keys
    policy = json.loads((repo_root / "viewer" / "public-layers.json").read_text(encoding="utf-8"))
    for env_key in ("AVIOADSB_API_KEY", "AIRPLANES_LIVE_API_KEY", "ADSB_LOL_API_KEY", "AIRFRAMES_API_KEY"):
        assert env_key in policy["engine_keys"]

    # Bridge secret canary must catch any of these secret values
    example_val = "YOUR_EXAMPLE_" + "BRIDGE_CANARY_9876"
    env_file = tmp_path / "test.env"
    env_file.write_text("AVIOADSB_API_KEY=" + example_val + "\n", encoding="utf-8")
    secrets = bridge.load_secret_values([env_file], environ={})
    assert example_val in secrets
    with pytest.raises(bridge.BridgeRefusal):
        bridge.assert_no_secrets(f'{{"leak": "{example_val}"}}'.encode("utf-8"), secrets, "fast.json")

    # Docker Compose must pass through all 4 flight env vars, and backend/main.py Swarm _SECRET_VARS must list keys
    compose = (repo_root / "docker-compose.yml").read_text(encoding="utf-8")
    for var in ("AVIOADSB_ENABLED", "AVIOADSB_API_KEY", "AIRPLANES_LIVE_API_KEY", "ADSB_LOL_API_KEY"):
        assert f"{var}=" in compose
    main_py = (repo_root / "backend" / "main.py").read_text(encoding="utf-8")
    for var in ("AIRFRAMES_API_KEY", "AVIOADSB_API_KEY", "AIRPLANES_LIVE_API_KEY", "ADSB_LOL_API_KEY"):
        assert f'"{var}"' in main_py


def test_supplemental_sources_prevents_concurrent_stampede(reset_flight_state, monkeypatch):
    import threading

    flights, _ = reset_flight_state
    monkeypatch.setattr(flights, "_BLIND_SPOT_REGIONS", [{"name": "Azores", "lat": 38.7, "lon": -27.2, "radius_nm": 250}])
    monkeypatch.setattr(flights.time, "sleep", lambda _: None)

    entered = threading.Event()
    release = threading.Event()
    call_count = 0

    def slow_fetch(url, timeout=10, headers=None):
        nonlocal call_count
        call_count += 1
        entered.set()
        release.wait(timeout=3.0)
        return _FakeResp(200, {"ac": [{"hex": "az0001", "lat": 38.7, "lon": -27.2, "alt_baro": 36000}]})

    monkeypatch.setattr(flights, "fetch_with_curl", slow_fetch)

    out1 = []
    out2 = []
    t1 = threading.Thread(target=lambda: out1.extend(flights._fetch_supplemental_sources(set())))
    t1.start()
    assert entered.wait(timeout=2.0)

    # Second concurrent call while first is in flight must NOT trigger a second HTTP fetch
    t2 = threading.Thread(target=lambda: out2.extend(flights._fetch_supplemental_sources(set())))
    t2.start()
    t2.join(timeout=2.0)
    assert not t2.is_alive()

    release.set()
    t1.join(timeout=2.0)
    assert call_count == 1
    assert [r["hex"] for r in out1] == ["az0001"]


def test_avioadsb_401_403_post422_header_strip_http_date_and_malformed_fields(reset_flight_state, monkeypatch):
    from email.utils import formatdate

    flights, _ = reset_flight_state
    now = time.time()
    # RFC 9110 HTTP-date Retry-After parsing
    future_http_date = formatdate(now + 600, usegmt=True)
    delay = flights._parse_retry_after({"retry-after": future_http_date}, 60.0)
    assert 580.0 <= delay <= 620.0

    # Keyed 401 degrades to anon and subsequent call omits X-API-Key header
    synthetic_key = "YOUR_EXAMPLE_" + "REVOKED_KEY_VAL"
    monkeypatch.setenv("AVIOADSB_API_KEY", synthetic_key)
    seen_headers = []

    def fake_401(url, timeout=12, headers=None):
        seen_headers.append((url, headers))
        return _FakeResp(401, {"detail": "unauthorized"})

    monkeypatch.setattr(flights, "fetch_with_curl", fake_401)
    assert flights._fetch_avioadsb_adsc(set()) == []
    assert flights._avioadsb_force_anon_limit is True
    assert flights.avioadsb_backoff_until > time.time() + 1000
    assert seen_headers[-1][1] == {"X-API-Key": synthetic_key}

    # Clear time/backoff ONLY (keep _avioadsb_force_anon_limit=True) to verify header is stripped
    with flights._avioadsb_cache_lock:
        flights.avioadsb_backoff_until = 0.0
        flights.last_avioadsb_fetch = 0.0

    recent_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    payload = {
        "reports": [
            # Valid ISO-8601 timestamp + bool/NaN guard on telemetry fields
            {
                "hex": "iso123",
                "flight": "ISO1",
                "adsc": {
                    "lat": 42.0,
                    "lon": -30.0,
                    "alt_ft": True,  # bool must NOT be treated as 1 ft
                    "timestamp": recent_iso,
                    "earth_ref": {"true_track": float("nan"), "ground_speed_kt": float("inf")},
                },
            },
            # Malformed timestamp must be dropped (not silently replaced with time.time())
            {
                "hex": "badts1",
                "flight": "BADTS",
                "adsc": {"lat": 42.0, "lon": -30.0, "alt_ft": 35000, "timestamp": "not-a-date"},
            },
        ]
    }
    monkeypatch.setattr(
        flights,
        "fetch_with_curl",
        lambda url, timeout=12, headers=None: (seen_headers.append((url, headers)), _FakeResp(200, payload))[1],
    )
    res = flights._fetch_avioadsb_adsc(set())
    assert seen_headers[-1][0].endswith("?limit=50")
    assert seen_headers[-1][1] is None  # rejected key MUST NOT be sent after fallback
    assert [r["hex"] for r in res] == ["iso123"]
    assert res[0]["alt_baro"] == 0
    assert res[0]["track"] == 0.0
    assert res[0]["gs"] is None


def test_airframes_rejects_unanchored_waypoints_bad_hex_and_missing_ts(tmp_path, monkeypatch):
    from services.fetchers import airframes

    monkeypatch.setattr(airframes, "_CACHE_PATH", tmp_path / "af2.json")
    monkeypatch.setattr(airframes, "_DATA_DIR", tmp_path)
    airframes._cache = {
        "last_sync_at": None,
        "last_success_at": None,
        "last_error": None,
        "pages_fetched": 0,
        "messages_ingested": 0,
        "bulk_pages_this_cycle": 0,
        "ticks_processed": 0,
        "by_icao": {},
        "by_tail": {},
        "by_callsign": {},
        "positions_by_icao": {},
    }
    airframes._cache_loaded = True
    recent_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    batch = [
        # Unanchored route/SIGMET coordinates MUST NOT teleport aircraft
        {"id": 10, "timestamp": recent_iso, "fromHex": "aa11bb", "text": "RTE N52.00W030.00 TURB N45.20 W040.10"},
        # Anchored decimal coordinates MUST still work
        {"id": 11, "timestamp": recent_iso, "fromHex": "aa11cc", "text": "POS N52.25W030.50 FL360"},
        # Non-hex 6-char fromHex MUST be rejected
        {"id": 12, "timestamp": recent_iso, "fromHex": "zzzzzz", "text": "POS N52.25W030.50 FL360"},
        # Missing/unparseable timestamp MUST NOT be indexed into positions_by_icao
        {"id": 13, "timestamp": "bad-timestamp", "fromHex": "aa11dd", "text": "POS N52.25W030.50 FL360"},
    ]
    airframes._ingest_messages_batch(batch)
    assert set(airframes._cache["positions_by_icao"].keys()) == {"aa11cc"}
    positions = airframes.get_recent_datalink_positions()
    assert [p["hex"] for p in positions] == ["aa11cc"]


def test_shared_backoff_across_flights_and_military_and_save_api_keys_reset(reset_flight_state, tmp_path, monkeypatch):
    from services import api_settings

    flights, military = reset_flight_state
    monkeypatch.setattr(api_settings, "OPERATOR_KEYS_ENV_PATH", tmp_path / "operator_api_keys.env")
    monkeypatch.setattr(api_settings, "ENV_PATH", tmp_path / ".env")
    monkeypatch.setenv("AIRPLANES_LIVE_API_KEY", "YOUR_EXAMPLE_" + "AP_KEY")

    # 429 on flights.adsb.lol must also pause military.adsb.lol
    monkeypatch.setattr(flights, "fetch_with_curl", lambda *a, **kw: _FakeResp(429, {}, headers={"Retry-After": "900"}))
    flights._fetch_adsb_lol_regions()
    assert flights.is_adsb_lol_backed_off() is True

    mil_calls = []
    from services.fetchers import _store as store_module

    monkeypatch.setattr(store_module, "is_any_active", lambda *_: True)
    monkeypatch.setattr(
        military,
        "fetch_with_curl",
        lambda url, timeout=10, headers=None: (mil_calls.append(url), _FakeResp(429, {}, headers={"Retry-After": "900"}))[1],
    )
    military.fetch_military_flights()
    # adsb.lol skipped because flights.py already backed it off; airplanes.live hit 429 and backed off both
    assert mil_calls == ["https://api.airplanes.live/v2/mil"]
    assert flights.is_airplanes_live_backed_off() is True

    # Saving a new key resets shared backoffs write-only
    new_val = "YOUR_EXAMPLE_" + "FRESH_AVIO_KEY"
    res = api_settings.save_api_keys({"AVIOADSB_API_KEY": new_val})
    assert res["ok"] is True
    assert new_val not in str(res)
    assert flights.is_adsb_lol_backed_off() is False
    assert flights.is_airplanes_live_backed_off() is False


def test_end_to_end_enrichment_dedup_terrestrial_wins(reset_flight_state, monkeypatch):
    flights, _ = reset_flight_state
    from services.fetchers._store import latest_data, _data_lock

    with _data_lock:
        for k in ("flights", "commercial_flights", "private_flights", "private_jets", "tracked_flights"):
            latest_data[k] = []

    monkeypatch.setattr(flights, "lookup_route", lambda _: None)
    monkeypatch.setattr(flights, "lookup_aircraft_type", lambda _: "")
    # Skip OpenSky network in this unit test
    with flights._opensky_cache_lock:
        flights.last_opensky_fetch = time.time()
        flights.cached_opensky_flights = [
            {"hex": "os0001", "flight": "OS1", "r": "N1OS", "lat": 48.0, "lon": 11.0, "alt_baro": 34000, "track": 90, "gs": 420, "t": "A320", "is_opensky": True, "source": "OpenSky"}
        ]
    monkeypatch.setattr(
        flights,
        "_fetch_supplemental_sources",
        lambda seen: [
            {"hex": "lol001", "flight": "DUP", "lat": 1.0, "lon": 1.0, "alt_baro": 10000, "supplemental_source": "adsb.fi"},
            {"hex": "fi0001", "flight": "FI1", "lat": 38.7, "lon": -27.2, "alt_baro": 36000, "supplemental_source": "adsb.fi"},
        ],
    )
    monkeypatch.setattr(
        flights,
        "_fetch_avioadsb_adsc",
        lambda seen: [
            {"hex": "os0001", "flight": "DUP2", "lat": 2.0, "lon": 2.0, "alt_baro": 10000, "source": "AvioADSB (ADS-C)"},
            {"hex": "av0001", "flight": "AV1", "lat": 45.0, "lon": -35.0, "alt_baro": 38000, "source": "AvioADSB (ADS-C)"},
        ],
    )
    monkeypatch.setattr(
        flights,
        "get_recent_datalink_positions",
        lambda: [
            {"hex": "av0001", "flight": "DUP3", "lat": 3.0, "lon": 3.0, "alt_baro": 10000, "source": "Airframes.io (Datalink)"},
            {"hex": "af0001", "flight": "AF1", "lat": 30.0, "lon": -140.0, "alt_baro": 37000, "source": "Airframes.io (Datalink)"},
        ],
    )

    terrestrial = [
        {"hex": "lol001", "flight": "LOL1", "r": "N1LOL", "t": "B738", "lat": 40.0, "lon": -100.0, "alt_baro": 35000, "gs": 430, "source": "adsb.lol"}
    ]
    flights._enrich_with_opensky_and_supplemental(terrestrial)

    with _data_lock:
        by_hex = {f["icao24"].lower(): f for f in latest_data.get("flights", [])}

    assert set(by_hex.keys()) == {"lol001", "os0001", "fi0001", "av0001", "af0001"}
    assert by_hex["lol001"]["source"] == "adsb.lol"
    assert by_hex["os0001"]["source"] == "OpenSky"
    assert by_hex["fi0001"]["source"] == "adsb.fi"
    assert by_hex["av0001"]["source"] == "AvioADSB (ADS-C)"
    assert by_hex["af0001"]["source"] == "Airframes.io (Datalink)"


# ---------------------------------------------------------------------------
# Airframes 450/day Safe-Zone Budget & Live ACARS CSV Position Parsing
# ---------------------------------------------------------------------------


def test_airframes_daily_budget_safety_reserve_and_csv_coords(tmp_path, monkeypatch):
    from services.fetchers import airframes

    monkeypatch.setattr(airframes, "_CACHE_PATH", tmp_path / "af_budget.json")
    monkeypatch.setattr(airframes, "_DATA_DIR", tmp_path)
    airframes._cache = {
        "last_sync_at": None,
        "last_success_at": None,
        "last_error": None,
        "pages_fetched": 0,
        "messages_ingested": 0,
        "bulk_pages_this_cycle": 0,
        "ticks_processed": 0,
        "daily_requests": {},
        "server_limit": None,
        "server_remaining": None,
        "server_reset": None,
        "by_icao": {},
        "by_tail": {},
        "by_callsign": {},
        "positions_by_icao": {},
    }
    airframes._cache_loaded = True
    airframes.reset_airframes_rate_limits()

    # Default pacing must stay within <= 450 req/day and <= 10/min
    assert airframes.DAILY_REQUEST_BUDGET <= 450
    assert airframes.REQUEST_PAUSE_S >= 192.0
    assert airframes.MAX_BULK_PAGES_PER_CYCLE <= 4

    # Live comma-delimited ACARS position format observed on Airframes
    recent_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    airframes._ingest_messages_batch(
        [
            {
                "id": 9001,
                "timestamp": recent_iso,
                "sourceType": "vdl",
                "fromHex": "a4ae48",
                "tail": "N400SY",
                "flightNumber": "OO3165",
                "text": "P,E,2026-12-28 00:56:39,9470,75279,N 33.267 W 117.933,21191,300,025,-2",
            }
        ]
    )
    pos_list = airframes.get_recent_datalink_positions()
    assert len(pos_list) == 1
    assert pos_list[0]["hex"] == "a4ae48"
    assert pos_list[0]["lat"] == pytest.approx(33.267, abs=1e-3)
    assert pos_list[0]["lon"] == pytest.approx(-117.933, abs=1e-3)

    # Server header reserve check: 500 limit, 450 budget -> remaining=50 triggers pause
    calls = []

    class _Resp:
        def __init__(self, status_code=200, headers=None, payload=None):
            self.status_code = status_code
            self.headers = headers or {}
            self._payload = payload if payload is not None else []

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError(f"HTTP {self.status_code}")

        def json(self):
            return self._payload

    def fake_get(*a, **kw):
        calls.append(1)
        return _Resp(
            200,
            headers={
                "X-RateLimit-Limit": "500",
                "X-RateLimit-Remaining": "50",
                "X-RateLimit-Reset": str(int(time.time() + 3600)),
            },
            payload=[],
        )

    monkeypatch.setattr(airframes.requests, "get", fake_get)
    airframes._fetch_messages(api_key="test-key", params={"limit": 100})
    assert len(calls) == 1
    # Next call must be blocked locally without touching network because safety reserve hit
    with pytest.raises(RuntimeError, match="backed_off"):
        airframes._fetch_messages(api_key="test-key", params={"limit": 100})
    assert len(calls) == 1

    # Local daily counter exhaustion also blocks without hitting network
    airframes.reset_airframes_rate_limits()
    airframes._cache["daily_requests"][airframes._today_utc_key()] = airframes.DAILY_REQUEST_BUDGET
    with pytest.raises(RuntimeError, match="daily_budget_exhausted"):
        airframes._fetch_messages(api_key="test-key", params={"limit": 100})
    assert len(calls) == 1


# ---------------------------------------------------------------------------
# Transoceanic Great-Circle Visual Fill & Automatic Radar Handback
# ---------------------------------------------------------------------------


def test_transoceanic_great_circle_visual_fill_lax_to_tokyo_and_handback(reset_flight_state, monkeypatch):
    flights, _ = reset_flight_state
    from services.fetchers._store import latest_data, _data_lock

    flights.clear_oceanic_anchors()
    with _data_lock:
        for k in ("flights", "commercial_flights", "private_flights", "private_jets", "tracked_flights"):
            latest_data[k] = []

    # LAX -> Tokyo Haneda (HND) ~4,760 NM across Pacific & International Date Line
    lax_loc = [-118.4085, 33.9416]
    hnd_loc = [139.7798, 35.5494]
    # Short-haul LAX -> SFO (~293 NM) must NEVER trigger oceanic estimation
    sfo_loc = [-122.375, 37.6188]

    routes = {
        "ANA105": {"orig_name": "LAX: Los Angeles", "dest_name": "HND: Tokyo Haneda", "orig_loc": lax_loc, "dest_loc": hnd_loc},
        "REV999": {"orig_name": "LAX: Los Angeles", "dest_name": "HND: Tokyo Haneda", "orig_loc": lax_loc, "dest_loc": hnd_loc},
        "UAL500": {"orig_name": "LAX: Los Angeles", "dest_name": "SFO: San Francisco", "orig_loc": lax_loc, "dest_loc": sfo_loc},
    }
    monkeypatch.setattr(flights, "lookup_route", lambda cs: routes.get(cs.upper()))
    monkeypatch.setattr(flights, "lookup_aircraft_type", lambda _: "B789")

    t0 = 1_800_000_000.0
    monkeypatch.setattr(flights.time, "time", lambda: t0)

    # Initial bearing from off-California coast (36.5N, 124.0W) toward HND is ~306° (NW across North Pacific)
    expected_brg = flights._initial_bearing(36.5, -124.0, hnd_loc[1], hnd_loc[0])

    # Cycle 1: Real coastal radar observes ANA105 leaving California coast, REV999 flying wrong way,
    # UAL500 short-haul, plus a commercial 2-letter IATA AvioADSB flight (EK0187)
    flights._classify_and_publish(
        [
            {
                "hex": "86a105",
                "flight": "ANA105",
                "r": "JA890A",
                "t": "B789",
                "lat": 36.5,
                "lon": -124.0,
                "alt_baro": 36000,
                "track": expected_brg,
                "gs": 480.0,
                "source": "OpenSky",
                "pos_ts": t0,
            },
            # Heading 180° opposite of destination -> must NOT be anchored
            {
                "hex": "86a999",
                "flight": "REV999",
                "r": "JA999A",
                "t": "B789",
                "lat": 36.5,
                "lon": -124.0,
                "alt_baro": 36000,
                "track": (expected_brg + 180.0) % 360.0,
                "gs": 480.0,
                "source": "OpenSky",
                "pos_ts": t0,
            },
            # Short-haul LAX -> SFO -> must NOT be anchored
            {
                "hex": "a12500",
                "flight": "UAL500",
                "r": "N500UA",
                "t": "B738",
                "lat": 35.5,
                "lon": -120.5,
                "alt_baro": 32000,
                "track": 320.0,
                "gs": 440.0,
                "source": "adsb.lol",
                "pos_ts": t0,
            },
            # 2-letter IATA callsign from AvioADSB -> should classify as commercial_flight
            {
                "hex": "896187",
                "flight": "EK0187",
                "r": "A6-EUX",
                "t": "A388",
                "lat": 42.0,
                "lon": -30.0,
                "alt_baro": 39000,
                "track": 265.0,
                "gs": 470.0,
                "source": "AvioADSB (ADS-C)",
                "pos_ts": t0,
            },
        ]
    )

    with _data_lock:
        comm_by_hex = {f["icao24"]: f for f in latest_data["commercial_flights"]}
    assert "896187" in comm_by_hex  # EK0187 classified as commercial!
    assert "86a105" in comm_by_hex
    assert not comm_by_hex["86a105"].get("estimated")

    # Cycle 2: 5 hours later (2,400 NM flown across Pacific, crossing the ±180° dateline!).
    # ANA105 has left coastal radar; only an unrelated plane is seen in real feeds.
    t1 = t0 + 5 * 3600.0
    monkeypatch.setattr(flights.time, "time", lambda: t1)
    flights._classify_and_publish(
        [
            {
                "hex": "a99999",
                "flight": "DAL10",
                "r": "N10DL",
                "t": "A333",
                "lat": 40.0,
                "lon": -80.0,
                "alt_baro": 35000,
                "track": 90.0,
                "gs": 450.0,
                "source": "adsb.lol",
                "pos_ts": t1,
            }
        ]
    )

    with _data_lock:
        comm_by_hex = {f["icao24"]: f for f in latest_data["commercial_flights"]}
    # Only ANA105 should be projected (REV999 wrong-way and UAL500 short-haul rejected)
    assert "86a105" in comm_by_hex
    assert "86a999" not in comm_by_hex
    assert "a12500" not in comm_by_hex

    est = comm_by_hex["86a105"]
    assert est["estimated"] is True
    assert est["source"] == "Estimated (Oceanic)"
    assert est["last_real_ts"] == round(t0)
    # 5h at 480kt along LAX->Tokyo North Pacific great circle puts it in the North Pacific (~50-56°N, near dateline!)
    assert 44.0 <= est["lat"] <= 58.0
    assert est["lng"] < -150.0 or est["lng"] > 155.0

    # Cycle 3: Real Tokyo coastal ADS-B picks ANA105 back up descending near Tokyo (36.2N, 141.5E, 14,000ft)!
    t2 = t0 + 9 * 3600.0
    monkeypatch.setattr(flights.time, "time", lambda: t2)
    flights._classify_and_publish(
        [
            {
                "hex": "86a105",
                "flight": "ANA105",
                "r": "JA890A",
                "t": "B789",
                "lat": 36.2,
                "lon": 141.5,
                "alt_baro": 14000,
                "track": 240.0,
                "gs": 320.0,
                "source": "adsb.lol",
                "pos_ts": t2,
            }
        ]
    )

    with _data_lock:
        comm_by_hex = {f["icao24"]: f for f in latest_data["commercial_flights"]}
    reacquired = comm_by_hex["86a105"]
    assert not reacquired.get("estimated")
    assert reacquired["source"] == "adsb.lol"
    assert reacquired["lat"] == pytest.approx(36.2, abs=1e-4)
    assert reacquired["lng"] == pytest.approx(141.5, abs=1e-4)
    # Because it's descending < 18,000 ft & < 250 NM from Tokyo, its oceanic anchor is cleared
    assert "86a105" not in flights._oceanic_anchors

    flights.clear_oceanic_anchors()

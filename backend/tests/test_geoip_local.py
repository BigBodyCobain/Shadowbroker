"""Offline IP geolocation (DB-IP Lite): lookups, the monthly download and the three callers.

The database reader and the download are faked, so no network is used.
"""

from __future__ import annotations

import gzip
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from services import geoip_local as g

NOV = datetime(2026, 11, 15, tzinfo=timezone.utc)
DEC = datetime(2026, 12, 2, tzinfo=timezone.utc)

CITY = {
    "8.8.8.8": {
        "city": {"names": {"en": "Mountain View"}},
        "continent": {"names": {"en": "North America"}},
        "country": {"iso_code": "US", "names": {"en": "United States"}},
        "location": {"latitude": 37.422, "longitude": -122.085},
        "subdivisions": [{"names": {"en": "California"}}],
    },
    "1.1.1.1": {"country": {"iso_code": "AU", "names": {"en": "Australia"}}, "location": {"latitude": -33.8, "longitude": 151.2}},
}
ASN = {
    "8.8.8.8": {"autonomous_system_number": 15169, "autonomous_system_organization": "Google LLC"},
    "1.1.1.1": {"autonomous_system_number": 13335, "autonomous_system_organization": "Cloudflare, Inc."},
}


class FakeReader:
    """Stands in for maxminddb's reader; the file's content says which database it is."""

    def __init__(self, path):
        content = open(path, "rb").read()
        self.kind = "asn" if b"asn" in content else "city"
        self.broken = b"broken" in content
        self.closed = False

    def metadata(self):
        label = "DBIP-ASN-Lite (compat=GeoLite2-ASN)" if self.kind == "asn" else "DBIP-City-Lite"
        return SimpleNamespace(database_type="something-else" if self.broken else label)

    def get(self, ip):
        assert not self.closed, "lookup on a closed reader"
        return (ASN if self.kind == "asn" else CITY).get(ip)

    def close(self):
        self.closed = True


class FakeResponse:
    def __init__(self, status, body=b""):
        self.status_code = status
        self._body = body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def iter_content(self, chunk_size):
        yield self._body


@pytest.fixture
def geo(tmp_path, monkeypatch):
    """Empty data folder, fake reader, and a fake DB-IP server that records requests."""
    monkeypatch.setenv("SB_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("SB_GEOIP_AUTO_UPDATE", raising=False)
    monkeypatch.setattr(g, "_open_reader", FakeReader)
    g._reset_for_tests()
    server = {"published": {"2026-11"}, "requests": [], "content": None}

    def fake_get(url, **kwargs):
        server["requests"].append(url)
        assert url.startswith("https://download.db-ip.com/free/dbip-")
        assert kwargs.get("allow_redirects") is False
        month = url.rsplit("-lite-", 1)[1].split(".")[0]
        if month not in server["published"]:
            return FakeResponse(404)
        kind = "asn" if "-asn-" in url else "city"
        return FakeResponse(200, gzip.compress(server["content"] or kind.encode()))

    import requests

    monkeypatch.setattr(requests, "get", fake_get)
    folder = tmp_path / "geoip"
    yield SimpleNamespace(folder=folder, server=server)
    g._reset_for_tests()


def _store(folder, kind, month, content=None):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"dbip-{kind}-lite-{month}.mmdb").write_bytes(content or kind.encode())


def test_lookup_reads_city_and_network_from_the_stored_files(geo):
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    hit = g.lookup("8.8.8.8")
    assert hit["found"] is True
    assert (hit["city"], hit["region"], hit["country"], hit["country_code"]) == (
        "Mountain View",
        "California",
        "United States",
        "US",
    )
    assert (hit["lat"], hit["lon"]) == (37.422, -122.085)
    assert (hit["as_number"], hit["as_name"]) == ("AS15169", "Google LLC")
    assert hit["source"] == "DB-IP Lite (offline), 2026-11"
    assert hit["attribution"] == "IP Geolocation by DB-IP"
    assert g.lookup("10.0.0.1")["found"] is False
    assert geo.server["requests"] == []


def test_first_lookup_starts_the_download_and_says_so(geo, monkeypatch):
    started = []
    monkeypatch.setattr(g, "_start_background_update", lambda: started.append(True))
    assert g.lookup("8.8.8.8") is None
    assert started == [True]
    assert "not available" in g.unavailable_reason() or "downloading" in g.unavailable_reason()


def test_nothing_is_downloaded_when_auto_update_is_off(geo, monkeypatch):
    monkeypatch.setenv("SB_GEOIP_AUTO_UPDATE", "0")
    assert g.lookup("8.8.8.8") is None
    assert g.update_databases(NOV)["city"] is None
    assert geo.server["requests"] == []
    assert "SB_GEOIP_AUTO_UPDATE" in g.unavailable_reason()


def test_first_download_stores_both_files(geo):
    result = g.update_databases(NOV)
    assert result == {"ok": True, "city": "2026-11", "asn": "2026-11"}
    assert sorted(p.name for p in geo.folder.iterdir()) == ["dbip-asn-lite-2026-11.mmdb", "dbip-city-lite-2026-11.mmdb"]
    assert g.status()["ready"] is True


def test_no_request_when_this_months_files_are_stored(geo):
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    g.update_databases(NOV)
    g.daily_check()  # the real clock is past 2026-11 only in later months; either way no download
    assert [u for u in geo.server["requests"] if "2026-11" in u] == []


def test_daily_check_never_downloads_for_installs_that_never_looked_anything_up(geo):
    g.update_databases(NOV, only_existing=True)
    assert geo.server["requests"] == []
    assert not geo.folder.exists() or not any(geo.folder.iterdir())


def test_new_month_replaces_the_old_file_and_keeps_one_copy(geo):
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    assert g.lookup("8.8.8.8")["source"].endswith("2026-11")
    geo.server["published"].add("2026-12")
    result = g.update_databases(DEC, only_existing=True)
    assert result == {"ok": True, "city": "2026-12", "asn": "2026-12"}
    assert sorted(p.name for p in geo.folder.iterdir()) == ["dbip-asn-lite-2026-12.mmdb", "dbip-city-lite-2026-12.mmdb"]
    assert g.lookup("8.8.8.8")["source"].endswith("2026-12")


def test_new_month_not_out_yet_keeps_the_old_file(geo):
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    result = g.update_databases(DEC)
    assert result["city"] == "2026-11"
    assert any("2026-12" in u for u in geo.server["requests"])
    assert not any("2026-11" in u for u in geo.server["requests"])


def test_brand_new_install_early_on_the_first_takes_last_month(geo):
    result = g.update_databases(DEC)  # December not published yet, nothing stored
    assert result["city"] == "2026-11"
    assert (geo.folder / "dbip-city-lite-2026-11.mmdb").exists()


def test_a_file_that_fails_the_check_never_replaces_the_good_one(geo):
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    geo.server["published"].add("2026-12")
    geo.server["content"] = b"broken"
    result = g.update_databases(DEC)
    assert result["ok"] is False
    assert sorted(p.name for p in geo.folder.iterdir()) == ["dbip-asn-lite-2026-11.mmdb", "dbip-city-lite-2026-11.mmdb"]
    assert g.lookup("8.8.8.8")["found"] is True
    assert "unexpected database type" in g.status()["last_error"]


def test_previous_month_wraps_the_year():
    assert g._previous_month("2027-01") == "2026-12"
    assert g._previous_month("2026-12") == "2026-11"


# ── The three callers ──────────────────────────────────────────────────────


def _no_ip_api(monkeypatch, module):
    def guard(url, *args, **kwargs):
        assert "ip-api.com" not in url, "the looked-up IP must not be sent to ip-api"
        return SimpleNamespace(status_code=404, json=lambda: {})

    monkeypatch.setattr(module, "fetch_with_curl", guard)


def test_ip_dossier_uses_the_offline_database(geo, monkeypatch):
    from services.osint import lookups

    _no_ip_api(monkeypatch, lookups)
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    result = lookups.lookup_ip("8.8.8.8")
    assert result["geo"]["city"] == "Mountain View"
    assert result["geo"]["as_number"] == "AS15169"
    assert result["geo"]["isp"] == "Google LLC"
    assert result["geo"]["attribution_url"] == "https://db-ip.com"
    assert "reputation" not in result  # the offline data has no proxy or hosting flags


def test_ip_dossier_sends_nothing_to_vpndetection_by_default(geo, monkeypatch):
    from services.osint import lookups

    monkeypatch.delenv("VPNDETECTION_ENABLED", raising=False)
    sent = []
    monkeypatch.setattr(lookups, "fetch_with_curl", lambda url, *a, **k: sent.append(url))
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    result = lookups.lookup_ip("8.8.8.8")
    assert sent == []
    assert "reputation" not in result


def test_ip_dossier_adds_vpndetection_flags_once_opted_in(geo, monkeypatch):
    from services.osint import lookups

    monkeypatch.setenv("VPNDETECTION_ENABLED", "true")
    monkeypatch.setenv("VPNDETECTION_API_KEY", "unit-test-key")
    calls = []
    answer = {
        "ip": "8.8.8.8",
        "is_vpn": True,
        "is_tor": False,
        "is_relay": False,
        "relay": {},
        "location": {"country": "US", "city": "Somewhere Else"},
        "asn": {"asn": 9009, "name": "Not The Offline Network"},
    }

    def fake_get(url, *, timeout=8.0, headers=None):
        calls.append((url, headers))
        return answer

    monkeypatch.setattr(lookups, "_json_get", fake_get)
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    result = lookups.lookup_ip("8.8.8.8")
    assert [url for url, _ in calls] == ["https://api.vpndetection.io/8.8.8.8"]
    assert calls[0][1]["Authorization"] == "Bearer unit-test-key"
    assert result["reputation"] == {
        "source": "VPNDetection",
        "source_url": "https://vpndetection.io",
        "is_vpn": True,
        "is_tor": False,
        "is_relay": False,
        "relay_provider": None,
    }
    # Location and network still come from the offline database alone.
    assert result["geo"]["city"] == "Mountain View"
    assert result["geo"]["as_number"] == "AS15169"


def test_ip_dossier_says_the_ip_was_sent_when_vpndetection_has_no_answer(geo, monkeypatch):
    from services.osint import lookups

    monkeypatch.setenv("VPNDETECTION_ENABLED", "1")
    monkeypatch.delenv("VPNDETECTION_API_KEY", raising=False)
    monkeypatch.setattr(lookups, "_json_get", lambda url, **kw: None)
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    result = lookups.lookup_ip("8.8.8.8")
    assert result["reputation"] == {"source": "VPNDetection", "source_url": "https://vpndetection.io"}


def test_ip_dossier_survives_an_open_vpndetection_circuit_breaker(geo, monkeypatch):
    from services.network_utils import UpstreamCircuitBreakerError
    from services.osint import lookups

    monkeypatch.setenv("VPNDETECTION_ENABLED", "true")
    monkeypatch.delenv("VPNDETECTION_API_KEY", raising=False)

    def breaker_open(url, *a, **k):
        raise UpstreamCircuitBreakerError("api.vpndetection.io circuit open")

    monkeypatch.setattr(lookups, "fetch_with_curl", breaker_open)
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    result = lookups.lookup_ip("8.8.8.8")
    assert result["reputation"] == {"source": "VPNDetection", "source_url": "https://vpndetection.io"}
    assert result["geo"]["city"] == "Mountain View"
    assert result["geo"]["as_number"] == "AS15169"


def test_ip_dossier_explains_while_the_database_downloads(geo, monkeypatch):
    from services.osint import lookups

    _no_ip_api(monkeypatch, lookups)
    monkeypatch.setattr(g, "_start_background_update", lambda: None)
    result = lookups.lookup_ip("8.8.8.8")
    assert "geo" not in result and result["geo_note"]


def test_subnet_sweep_center_comes_from_the_offline_database(geo, monkeypatch):
    from services.osint import lookups

    _no_ip_api(monkeypatch, lookups)
    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    init = lookups.sweep_init("8.8.8.8", 24)
    assert init["center"]["lat"] == 37.422 and init["center"]["asn"] == "AS15169"
    assert init["attribution"] == "IP Geolocation by DB-IP"


def test_subnet_sweep_keeps_going_without_a_location(geo, monkeypatch):
    from services.osint import lookups

    monkeypatch.setattr(g, "_start_background_update", lambda: None)
    with pytest.raises(ValueError):
        lookups.sweep_init("8.8.8.8", 24)
    init = lookups.sweep_init("8.8.8.8", 24, require_location=False)
    assert init["center"] is None and init["geo_note"]


def test_entity_graph_uses_the_offline_database_and_skips_the_cache_while_downloading(geo, monkeypatch):
    from services.osint_intel import resolve

    _no_ip_api(monkeypatch, resolve)
    monkeypatch.setattr(g, "_start_background_update", lambda: None)
    saved = {}
    monkeypatch.setattr(resolve, "_wd_cache_get", lambda key: None)
    monkeypatch.setattr(resolve, "_wd_cache_set", lambda key, data: saved.update({key: data}))

    pending = resolve._resolve_ip("8.8.8.8")
    assert "note" in pending["nodes"][0]["properties"]
    assert saved == {}

    _store(geo.folder, "city", "2026-11")
    _store(geo.folder, "asn", "2026-11")
    graph = resolve._resolve_ip("8.8.8.8")
    labels = {n["label"] for n in graph["nodes"]}
    assert {"Google LLC", "United States"} <= labels
    assert graph["nodes"][0]["properties"]["source"].startswith("DB-IP Lite")
    assert "ip:8.8.8.8" in saved

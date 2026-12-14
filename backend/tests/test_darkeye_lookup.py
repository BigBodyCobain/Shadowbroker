"""DarkEye recon lookup (HaveIBeenRansom + Breach House). HTTP is faked, so no network is used."""

from __future__ import annotations

from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import pytest

from services.network_utils import UpstreamCircuitBreakerError
from services.osint import lookups

HIBR_RANSOMWARE = {
    "success": True,
    "results": [{"id": 101, "post_title": "Example Corp", "group_name": "akira", "country": "US", "discovered": "2026-11-02 10:00:00"}],
    "pagination": {"current_page": 1, "total_pages": 1, "has_next": False},
}
HIBR_BREACH = {
    "success": True,
    "results": [{"id": "b1", "post_title": "Example customer database", "website": "example.com"}],
    "pagination": {"current_page": 1, "total_pages": 1, "has_next": False},
}
BREACH_HOUSE = {
    "ransomware": {"total": 1, "results": [{"id": 77, "post_title": "Example Corp", "group_name": "akira"}]},
    "breaches": {"total": 3, "results": [{"id": "br-1", "post_title": "Example leak"}]},
    "leads": {"total": 0, "results": []},
    "stealers": {"total": 1, "results": [{"id": "st-1", "website": "example.com"}]},
}


class FakeResponse:
    def __init__(self, status=200, payload=None, invalid=False):
        self.status_code = status
        self._payload = payload
        self._invalid = invalid

    def json(self):
        if self._invalid:
            raise ValueError("not json")
        return self._payload


@pytest.fixture
def calls(monkeypatch):
    """Records each request; answers come from `routes`, keyed by host and HIBR dataset."""
    sent = []
    routes = {
        ("haveibeenransom.com", "ransomware"): FakeResponse(payload=HIBR_RANSOMWARE),
        ("haveibeenransom.com", "breach"): FakeResponse(payload=HIBR_BREACH),
        ("breach.house", None): FakeResponse(payload=BREACH_HOUSE),
    }

    def fake_fetch(url, *a, headers=None, **k):
        sent.append((url, headers))
        parsed = urlparse(url)
        answer = routes[(parsed.netloc, parse_qs(parsed.query).get("dataset", [None])[0])]
        if isinstance(answer, Exception):
            raise answer
        return answer(url) if callable(answer) else answer

    monkeypatch.setattr(lookups, "fetch_with_curl", fake_fetch)
    monkeypatch.setenv("DARKEYE_HIBR_API_KEY", "hibr-key")
    monkeypatch.setenv("DARKEYE_BREACHHOUSE_API_KEY", "bh-key")
    return SimpleNamespace(sent=sent, routes=routes)


def _products(result):
    return {p["product"]: p for p in result["products"]}


def test_sends_nothing_without_keys(calls, monkeypatch):
    monkeypatch.delenv("DARKEYE_HIBR_API_KEY")
    monkeypatch.delenv("DARKEYE_BREACHHOUSE_API_KEY")
    result = lookups.lookup_darkeye("example.com")
    assert calls.sent == []
    assert result["configured"] is False
    assert result["total"] == 0
    assert {p["status"] for p in result["products"]} == {"not configured"}


def test_both_products_tag_each_record(calls):
    result = lookups.lookup_darkeye("Example.COM.")
    assert result["domain"] == "example.com"
    assert result["configured"] is True
    assert result["total"] == 5
    assert sorted((r["product"], r["category"]) for r in result["records"]) == [
        ("Breach House", "breach"),
        ("Breach House", "ransomware"),
        ("Breach House", "stealer"),
        ("HaveIBeenRansom", "breach"),
        ("HaveIBeenRansom", "ransomware"),
    ]
    akira = next(r for r in result["records"] if r["product"] == "HaveIBeenRansom" and r["category"] == "ransomware")
    assert akira == {
        "product": "HaveIBeenRansom",
        "category": "ransomware",
        "id": "101",
        "title": "Example Corp",
        "website": None,
        "group": "akira",
        "country": "US",
        "discovered": "2026-11-02 10:00:00",
    }
    products = _products(result)
    assert products["HaveIBeenRansom"] == {"product": "HaveIBeenRansom", "status": "ok", "count": 2, "truncated": False}
    # Breach House reports 3 breaches but returned 1.
    assert products["Breach House"] == {"product": "Breach House", "status": "ok", "count": 3, "truncated": True}


def test_request_urls_and_keys(calls):
    lookups.lookup_darkeye("example.com")
    assert [url for url, _ in calls.sent] == [
        "https://haveibeenransom.com/api/metadata/domain/example.com/1?dataset=ransomware",
        "https://haveibeenransom.com/api/metadata/domain/example.com/1?dataset=breach",
        "https://breach.house/api/v1/search?q=example.com&limit=25",
    ]
    auth = [headers["Authorization"] for _, headers in calls.sent]
    assert auth == ["Bearer hibr-key", "Bearer hibr-key", "Bearer bh-key"]


def test_one_key_skips_the_other_product(calls, monkeypatch):
    monkeypatch.delenv("DARKEYE_HIBR_API_KEY")
    result = lookups.lookup_darkeye("example.com")
    assert all(urlparse(url).netloc == "breach.house" for url, _ in calls.sent)
    assert _products(result)["HaveIBeenRansom"] == {
        "product": "HaveIBeenRansom",
        "status": "not configured",
        "env_key": "DARKEYE_HIBR_API_KEY",
    }
    assert result["total"] == 3


def test_hibr_pages_until_has_next_is_false_and_caps_pages(calls):
    pages = {
        1: {"results": [{"id": "p1"}], "pagination": {"has_next": True}},
        2: {"results": [{"id": "p2"}, {"id": "p1"}], "pagination": {"has_next": True}},
    }
    calls.routes[("haveibeenransom.com", "ransomware")] = lambda url: FakeResponse(
        payload=pages[int(urlparse(url).path.rsplit("/", 1)[1])]
    )
    result = lookups.lookup_darkeye("example.com")
    ransomware = [r["id"] for r in result["records"] if r["product"] == "HaveIBeenRansom" and r["category"] == "ransomware"]
    assert ransomware == ["p1", "p2"]  # p1 repeated on page 2 is counted once
    assert _products(result)["HaveIBeenRansom"]["truncated"] is True
    assert sum("dataset=ransomware" in url for url, _ in calls.sent) == lookups._DARKEYE_HIBR_MAX_PAGES


@pytest.mark.parametrize(
    "answer, error",
    [
        (FakeResponse(status=401), "HaveIBeenRansom rejected the API key"),
        (FakeResponse(status=429), "HaveIBeenRansom rate limit reached"),
        (FakeResponse(status=500), "HaveIBeenRansom returned HTTP 500"),
        (FakeResponse(invalid=True), "HaveIBeenRansom returned invalid JSON"),
        (FakeResponse(payload={"success": False, "message": "Plan does not include API access"}), "Plan does not include API access"),
        (FakeResponse(payload=[]), "HaveIBeenRansom returned an unexpected response"),
        (UpstreamCircuitBreakerError("Circuit breaker open"), "HaveIBeenRansom is unreachable"),
    ],
)
def test_a_failing_product_keeps_the_other(calls, answer, error):
    calls.routes[("haveibeenransom.com", "ransomware")] = answer
    result = lookups.lookup_darkeye("example.com")
    assert _products(result)["HaveIBeenRansom"] == {"product": "HaveIBeenRansom", "status": "error", "error": error}
    assert _products(result)["Breach House"]["status"] == "ok"
    assert {r["product"] for r in result["records"]} == {"Breach House"}


def test_breach_house_missing_section_is_an_error(calls):
    calls.routes[("breach.house", None)] = FakeResponse(payload={k: v for k, v in BREACH_HOUSE.items() if k != "stealers"})
    result = lookups.lookup_darkeye("example.com")
    assert _products(result)["Breach House"] == {
        "product": "Breach House",
        "status": "error",
        "error": "Breach House returned an unexpected stealers section",
    }
    assert result["total"] == 2


@pytest.mark.parametrize("domain", ["", "not a domain", "example", "http://example.com/x"])
def test_rejects_bad_domains_before_any_request(calls, domain):
    with pytest.raises(ValueError):
        lookups.lookup_darkeye(domain)
    assert calls.sent == []


def test_openclaw_channel_runs_the_same_lookup(calls):
    from services.osint.openclaw_recon import run_osint_lookup

    result = run_osint_lookup("darkeye", {"domain": "example.com"})
    assert result["total"] == 5

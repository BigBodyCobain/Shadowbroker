from services.fetchers import icao_blocks

BLOCK_ROWS = [
    {"Start": "000000", "Finish": "7FFFFF", "CountryISO2": "ZZ"},
    {"Start": "A00000", "Finish": "AFFFFF", "CountryISO2": "US"},
    {"Start": "3C0000", "Finish": "3FFFFF", "CountryISO2": "DE"},
    {"Start": "3C4000", "Finish": "3C43FF", "CountryISO2": "FR"},
    {"Start": "ZZZZZZ", "Finish": "000001", "CountryISO2": "XX"},
    {"Start": "100000", "Finish": "0FFFFF", "CountryISO2": "XX"},
    {"Start": "", "Finish": "", "CountryISO2": ""},
]
COUNTRY_ROWS = [
    {"ISO": "US", "Name": "United States"},
    {"ISO": "DE", "Name": "Germany"},
    {"ISO": "", "Name": "Nowhere"},
]


def _loaded(monkeypatch):
    monkeypatch.setattr(icao_blocks, "_blocks", icao_blocks._build_blocks(BLOCK_ROWS))
    monkeypatch.setattr(icao_blocks, "_country_names", icao_blocks._build_country_names(COUNTRY_ROWS))
    monkeypatch.setattr(icao_blocks, "_loaded_at", __import__("time").time())
    monkeypatch.setattr(icao_blocks, "_lookup_cache", {})


def test_build_blocks_skips_unknown_and_malformed_rows():
    blocks = icao_blocks._build_blocks(BLOCK_ROWS)
    assert {b[2] for b in blocks} == {"US", "DE", "FR"}


def test_smallest_block_wins(monkeypatch):
    _loaded(monkeypatch)
    assert icao_blocks.lookup_country("3C4001") == "FR"
    assert icao_blocks.lookup_country("3C0001") == "Germany"


def test_repeat_lookup_does_not_rescan_blocks(monkeypatch):
    _loaded(monkeypatch)
    real = icao_blocks._blocks

    class CountingBlocks(list):
        scans = 0

        def __iter__(self):
            CountingBlocks.scans += 1
            return super().__iter__()

    monkeypatch.setattr(icao_blocks, "_blocks", CountingBlocks(real))
    assert icao_blocks.lookup_country("ad7701") == "United States"
    assert icao_blocks.lookup_country("ad7701") == "United States"
    assert icao_blocks.lookup_country("500000") == ""
    assert icao_blocks.lookup_country("500000") == ""
    assert CountingBlocks.scans == 2


def test_lookup_before_tables_load_is_not_cached(monkeypatch):
    monkeypatch.setattr(icao_blocks, "_blocks", [])
    monkeypatch.setattr(icao_blocks, "_lookup_cache", {})
    monkeypatch.setattr(icao_blocks, "_ensure_loaded", lambda: None)
    assert icao_blocks.lookup_country("ad7701") == ""
    assert icao_blocks._lookup_cache == {}


def test_reload_clears_lookup_cache(monkeypatch):
    _loaded(monkeypatch)
    assert icao_blocks.lookup_country("3C4001") == "FR"
    monkeypatch.setattr(icao_blocks, "_fetch_rows", lambda urls: BLOCK_ROWS if urls is icao_blocks._BLOCKS_URLS else COUNTRY_ROWS)
    icao_blocks._load()
    assert icao_blocks._lookup_cache == {}


def test_name_falls_back_to_iso_code(monkeypatch):
    _loaded(monkeypatch)
    assert icao_blocks.lookup_country("3C4001") == "FR"


def test_known_block_returns_name(monkeypatch):
    _loaded(monkeypatch)
    assert icao_blocks.lookup_country("ad7701") == "United States"


def test_unallocated_and_invalid_addresses_return_empty(monkeypatch):
    _loaded(monkeypatch)
    assert icao_blocks.lookup_country("500000") == ""
    assert icao_blocks.lookup_country("") == ""
    assert icao_blocks.lookup_country("not-hex") == ""
    assert icao_blocks.lookup_country(None) == ""


def test_fetch_falls_back_to_second_source(monkeypatch):
    class Response:
        def __init__(self, ok, content=b""):
            self.ok, self.content = ok, content

        def raise_for_status(self):
            if not self.ok:
                raise icao_blocks.requests.RequestException("down")

    calls = []

    def fake_get(url, **_):
        calls.append(url)
        return Response(url.endswith(".csv"), "﻿Start,Finish,CountryISO2\n000010,00001F,US\n".encode())

    monkeypatch.setattr(icao_blocks.requests, "get", fake_get)
    monkeypatch.setattr(icao_blocks, "_user_agent", lambda: "test")
    rows = icao_blocks._fetch_rows(icao_blocks._BLOCKS_URLS)
    assert rows == [{"Start": "000010", "Finish": "00001F", "CountryISO2": "US"}]
    assert calls[0].endswith(".csv.gz") and calls[1].endswith(".csv")

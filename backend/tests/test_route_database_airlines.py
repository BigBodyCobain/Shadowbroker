from services.fetchers import route_database as rdb


def test_airline_index_keys_on_code_and_icao_and_skips_nameless():
    rows = [
        {"Code": "RAM", "Name": "Royal Air Maroc", "ICAO": "RAM"},
        {"Code": "XX1", "Name": "Example Air", "ICAO": "EXA"},
        {"Code": "NON", "Name": "", "ICAO": "NON"},
    ]
    index = rdb._build_airline_index(rows)
    assert index == {"RAM": "Royal Air Maroc", "XX1": "Example Air", "EXA": "Example Air"}


def test_lookup_airline_name_unknown_falls_back_to_code(monkeypatch):
    monkeypatch.setattr(rdb, "_airline_names", {"RAM": "Royal Air Maroc"})
    assert rdb.lookup_airline_name("ram") == "Royal Air Maroc"
    assert rdb.lookup_airline_name("zzz") == "ZZZ"
    assert rdb.lookup_airline_name("") == ""


class _Response:
    content = b"\xef\xbb\xbfCode,Name,ICAO,IATA\r\nAAL,American Airlines,AAL,AA\r\n"

    def raise_for_status(self):
        return None


def test_fetch_csv_strips_bom_and_parses_header(monkeypatch):
    monkeypatch.setattr(rdb.requests, "get", lambda *a, **k: _Response())
    rows = rdb._fetch_csv("https://example.invalid/airlines.csv")
    assert rows == [{"Code": "AAL", "Name": "American Airlines", "ICAO": "AAL", "IATA": "AA"}]
    assert rdb._build_airline_index(rows)["AAL"] == "American Airlines"

from services.fetchers import route_database as rdb


def test_airline_index_keys_on_code_and_icao_and_skips_nameless():
    rows = [
        {"Code": "RAM", "Name": "Royal Air Maroc", "ICAO": "RAM"},
        {"Code": "XX1", "Name": "Example Air", "ICAO": "EXA"},
        {"Code": "NON", "Name": "", "ICAO": "NON"},
    ]
    index = rdb._build_airline_index(rows)
    assert index == {"RAM": "Royal Air Maroc", "XX1": "Example Air", "EXA": "Example Air"}


def test_lookup_airline_name_unknown_is_empty(monkeypatch):
    monkeypatch.setattr(rdb, "_airline_names", {"RAM": "Royal Air Maroc"})
    assert rdb.lookup_airline_name("ram") == "Royal Air Maroc"
    assert rdb.lookup_airline_name("ZZZ") == ""
    assert rdb.lookup_airline_name("") == ""

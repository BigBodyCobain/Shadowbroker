import gzip
import http.server
import threading
import tracemalloc

import pytest

from services.fetchers import aircraft_database as adb
from services.fetchers import route_database as rdb
from services.heap_trim import release_free_memory, trim_and_log

_ROUTES_CSV = "Callsign,Number,AirlineCode,AirportCodes\n" + "\n".join(
    f"{prefix}{n},{n},{prefix},{codes}"
    for prefix, codes in (("BAW", "EGLL-KJFK"), ("DLH", "EDDF-KJFK-KLAX"), ("XXX", "EGLL"))
    for n in range(1, 4)
) + "\n"


class _Server:
    def __init__(self, routes: dict[str, tuple[bytes, dict[str, str]]]):
        outer = routes

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body, headers = outer[self.path]
                self.send_response(200)
                for key, value in headers.items():
                    self.send_header(key, value)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self._httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self._httpd.server_port}"
        threading.Thread(target=self._httpd.serve_forever, daemon=True).start()

    def close(self):
        self._httpd.shutdown()
        self._httpd.server_close()


@pytest.fixture
def served(monkeypatch):
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    monkeypatch.setenv("no_proxy", "127.0.0.1")
    servers = []

    def start(routes):
        server = _Server(routes)
        servers.append(server)
        return server.base

    yield start
    for server in servers:
        server.close()


def test_route_stream_reads_a_plain_gzip_file(served):
    base = served({"/r.csv.gz": (gzip.compress(_ROUTES_CSV.encode()), {})})
    rows = list(rdb._stream_csv_gz(base + "/r.csv.gz"))
    assert len(rows) == 9
    assert rows[0]["Callsign"] == "BAW1"


def test_route_stream_reads_a_gzip_file_that_is_also_transport_compressed(served):
    inner = gzip.compress(_ROUTES_CSV.encode())
    base = served({"/r.csv.gz": (gzip.compress(inner), {"Content-Encoding": "gzip"})})
    rows = list(rdb._stream_csv_gz(base + "/r.csv.gz"))
    assert [row["Callsign"] for row in rows][:2] == ["BAW1", "BAW2"]
    assert len(rows) == 9


def test_route_index_is_compact_tuples_with_shared_codes():
    rows = [
        {"Callsign": "baw1", "AirportCodes": "EGLL-KJFK"},
        {"Callsign": "baw2", "AirportCodes": "EGLL-KJFK"},
        {"Callsign": "xxx1", "AirportCodes": "EGLL"},
        {"Callsign": "", "AirportCodes": "EGLL-KJFK"},
    ]
    index = rdb._build_route_index(rows)
    assert index == {"BAW1": ("EGLL", "KJFK"), "BAW2": ("EGLL", "KJFK")}
    assert index["BAW1"][0] is index["BAW2"][0]


def test_lookup_route_resolves_from_the_compact_index(monkeypatch):
    monkeypatch.setattr(rdb, "_routes_by_callsign", {"BAW1": ("EGLL", "EDDF", "KJFK")})
    monkeypatch.setattr(
        rdb,
        "_airports_by_icao",
        {
            "EGLL": {"name": "Heathrow", "iata": "LHR", "country": "GB", "lat": 51.0, "lon": -0.5},
            "KJFK": {"name": "Kennedy", "iata": "JFK", "country": "US", "lat": 40.6, "lon": -73.8},
        },
    )
    route = rdb.lookup_route("baw1")
    assert route["orig_name"] == "LHR: Heathrow"
    assert route["dest_loc"] == [-73.8, 40.6]
    assert rdb.lookup_route("nope") is None


def test_failed_route_download_keeps_the_previous_index(served, monkeypatch):
    good = gzip.compress(_ROUTES_CSV.encode())
    base = served(
        {
            "/airports.csv.gz": (gzip.compress(b"ICAO,Name,IATA,CountryISO2,Latitude,Longitude\nEGLL,H,LHR,GB,1,2\n"), {}),
            "/routes.csv.gz": (good[: len(good) - 20], {}),
        }
    )
    monkeypatch.setattr(rdb, "_AIRPORTS_URL", base + "/airports.csv.gz")
    monkeypatch.setattr(rdb, "_ROUTES_URL", base + "/routes.csv.gz")
    monkeypatch.setattr(rdb, "_routes_by_callsign", {"OLD1": ("EGLL", "KJFK")})
    monkeypatch.setattr(rdb, "_last_refresh", 0.0)
    rdb.refresh_route_database(force=True)
    assert rdb._routes_by_callsign == {"OLD1": ("EGLL", "KJFK")}


def test_route_index_bytes_per_entry_stay_small():
    codes = [f"K{a}{b}{c}" for a in "ABCDEFGH" for b in "ABCDEFGH" for c in "ABCDEFGH"]
    rows = (
        {"Callsign": f"AB{n:06d}", "AirportCodes": f"{codes[n % 512]}-{codes[(n * 7) % 512]}"}
        for n in range(150_000)
    )
    tracemalloc.start()
    index = rdb._build_route_index(rows)
    used = tracemalloc.get_traced_memory()[0]
    tracemalloc.stop()
    assert len(index) == 150_000
    assert used / len(index) < 260


_AIRCRAFT_HEADER = "icao24,registration,manufacturerName,model,typecode,operator"


def _aircraft_csv(count: int) -> str:
    models = [(f"B7{i:02d}", f"Boeing 7{i:02d}-800", "Boeing") for i in range(40)]
    operators = [f"Operator Number {i} Airways" for i in range(300)]
    lines = [_AIRCRAFT_HEADER]
    for n in range(count):
        typecode, model, mfr = models[n % 40]
        lines.append(f"{n + 1:06x},N{n:05d}X,'{mfr}','{model}',{typecode},'{operators[n % 300]}'")
    return "\n".join(lines) + "\n"


def test_aircraft_index_is_compact_and_lookup_keeps_its_shape(served, monkeypatch):
    base = served({"/a.csv": (_aircraft_csv(20_000).encode(), {})})
    monkeypatch.setattr(adb, "_aircraft_db_user_agent", lambda: "test")
    tracemalloc.start()
    index = adb._stream_csv_index(base + "/a.csv")
    used = tracemalloc.get_traced_memory()[0]
    tracemalloc.stop()
    assert len(index) == 20_000
    assert used / len(index) < 330
    first, second = index["000001"], index["000029"]
    assert first[0] is second[0]
    monkeypatch.setattr(adb, "_aircraft_by_hex", index)
    entry = adb.lookup_aircraft("000001")
    assert entry == {
        "typecode": "B700",
        "model": "Boeing 700-800",
        "manufacturer": "Boeing",
        "registration": "N00000X",
        "operator": "Operator Number 0 Airways",
    }
    assert adb.lookup_aircraft_type("000001") == "B700"
    assert adb.lookup_aircraft("ffffff") is None


def test_release_free_memory_is_safe_to_call():
    release_free_memory()


def test_trim_and_log_reports_non_negative_release(caplog):
    with caplog.at_level("INFO", logger="services.heap_trim"):
        released = trim_and_log()
    assert released >= 0
    assert any("heap_trim released_mb=" in record.message for record in caplog.records)

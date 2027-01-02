import asyncio
import gzip
import io
import json
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient

from services.timemachine_store import SnapshotStore, iter_json_array


def _snap(n: int, ts: float | None = None) -> dict:
    return {
        "id": f"snap-{n:04d}",
        "timestamp": f"2026-01-01T00:{n % 60:02d}:00Z",
        "unix_ts": float(1_700_000_000 + n if ts is None else ts),
        "format": "compressed_v1",
        "layers": ["ships"],
        "layer_counts": {"ships": 3},
        "profile": "auto_high_freq",
        "data": {"ships": [{"mmsi": n * 10 + i, "lat": 1.0 + i, "lng": 2.0 + i} for i in range(3)]},
    }


def test_append_get_round_trip_and_index_holds_no_payload(tmp_path):
    store = SnapshotStore(tmp_path, max_snapshots=10)
    store.append(_snap(1))
    assert len(store) == 1
    assert all("data" not in meta for meta in store.metas())
    loaded = store.get("snap-0001")
    assert loaded["data"]["ships"][2]["mmsi"] == 12
    assert store.get("missing") is None


def test_prune_keeps_the_newest_and_deletes_old_files(tmp_path):
    store = SnapshotStore(tmp_path, max_snapshots=3)
    for n in range(6):
        store.append(_snap(n))
    assert [m["id"] for m in store.metas()] == ["snap-0003", "snap-0004", "snap-0005"]
    assert sorted(p.name for p in tmp_path.glob("*.data.json.gz")) == [
        "snap-0003.data.json.gz",
        "snap-0004.data.json.gz",
        "snap-0005.data.json.gz",
    ]


def test_restart_reloads_index_and_cleans_orphans(tmp_path):
    store = SnapshotStore(tmp_path, max_snapshots=10)
    for n in range(3):
        store.append(_snap(n))
    (tmp_path / "snap-9999.data.json.gz").write_bytes(b"orphan")
    (tmp_path / "snap-0001.meta.json.tmp").write_bytes(b"half")
    fresh = SnapshotStore(tmp_path, max_snapshots=10)
    assert fresh.load() == 3
    assert not (tmp_path / "snap-9999.data.json.gz").exists()
    assert not list(tmp_path.glob("*.tmp"))
    assert fresh.get("snap-0002")["data"]["ships"][0]["mmsi"] == 20


def test_remove_before_and_clear(tmp_path):
    store = SnapshotStore(tmp_path, max_snapshots=10)
    for n in range(5):
        store.append(_snap(n))
    assert store.remove_before(1_700_000_003) == 3
    assert [m["id"] for m in store.metas()] == ["snap-0003", "snap-0004"]
    assert store.clear() == 2
    assert len(store) == 0
    assert not list(tmp_path.glob("snap-*"))


def test_unique_id_never_collides(tmp_path):
    store = SnapshotStore(tmp_path, max_snapshots=10)
    store.append(_snap(1))
    assert store.unique_id("snap-0001") == "snap-0001-1"
    assert store.unique_id("snap-0002") == "snap-0002"


def test_streaming_array_reader_handles_chunk_boundaries():
    items = [{"id": i, "text": "x" * (i * 7), "nested": {"a": [1, 2, {"b": "]"}]}} for i in range(40)]
    text = json.dumps(items, separators=(",", ":"))
    assert list(iter_json_array(io.StringIO(text), chunk_chars=16)) == items
    assert list(iter_json_array(io.StringIO("[]"))) == []
    with pytest.raises(ValueError):
        list(iter_json_array(io.StringIO('{"a": 1}')))


def test_legacy_file_is_migrated_one_snapshot_at_a_time(tmp_path):
    legacy = [_snap(n) for n in range(25)]
    with gzip.open(tmp_path / "snapshots.json.gz", "wt", encoding="utf-8") as handle:
        json.dump(legacy, handle)
    store = SnapshotStore(tmp_path, max_snapshots=20)
    store.load()
    assert store.migrate_legacy() == 25
    assert not (tmp_path / "snapshots.json.gz").exists()
    assert len(store) == 20
    assert store.metas()[0]["id"] == "snap-0005"
    assert store.get("snap-0024")["data"]["ships"][0]["mmsi"] == 240


def test_truncated_legacy_file_keeps_what_was_read_and_the_file(tmp_path):
    text = json.dumps([_snap(n) for n in range(5)])
    with gzip.open(tmp_path / "snapshots.json.gz", "wt", encoding="utf-8") as handle:
        handle.write(text[: len(text) - 40])
    store = SnapshotStore(tmp_path, max_snapshots=20)
    migrated = store.migrate_legacy()
    assert 0 < migrated < 5
    assert not (tmp_path / "snapshots.json.gz").exists()
    assert (tmp_path / "snapshots.json.gz.damaged").exists()


def test_damaged_legacy_file_is_not_imported_again_after_clearing(tmp_path):
    text = json.dumps([_snap(n) for n in range(5)])
    with gzip.open(tmp_path / "snapshots.json.gz", "wt", encoding="utf-8") as handle:
        handle.write(text[: len(text) - 40])
    first = SnapshotStore(tmp_path, max_snapshots=20)
    first.migrate_legacy()
    first.clear()
    restarted = SnapshotStore(tmp_path, max_snapshots=20)
    restarted.load()
    assert restarted.migrate_legacy() == 0
    assert len(restarted) == 0


def _slow_legacy(store, after, action):
    def reader(handle):
        for index, snapshot in enumerate(iter_json_array(handle)):
            yield snapshot
            if index + 1 == after:
                action()

    return reader


def test_clear_during_migration_stops_it_and_removes_the_old_file(tmp_path):
    with gzip.open(tmp_path / "snapshots.json.gz", "wt", encoding="utf-8") as handle:
        json.dump([_snap(n) for n in range(10)], handle)
    store = SnapshotStore(tmp_path, max_snapshots=20)
    with patch("services.timemachine_store.iter_json_array", _slow_legacy(store, 3, store.clear)):
        store.migrate_legacy()
    assert len(store) == 0
    assert not list(tmp_path.glob("*.data.json.gz"))
    assert not (tmp_path / "snapshots.json.gz").exists()


def test_remove_before_during_migration_keeps_older_snapshots_out(tmp_path):
    with gzip.open(tmp_path / "snapshots.json.gz", "wt", encoding="utf-8") as handle:
        json.dump([_snap(n) for n in range(10)], handle)
    store = SnapshotStore(tmp_path, max_snapshots=20)
    cutoff = 1_700_000_000 + 6
    with patch(
        "services.timemachine_store.iter_json_array",
        _slow_legacy(store, 3, lambda: store.remove_before(cutoff)),
    ):
        store.migrate_legacy()
    assert [m["id"] for m in store.metas()] == ["snap-0006", "snap-0007", "snap-0008", "snap-0009"]


def test_unreadable_index_file_keeps_its_data_file(tmp_path):
    store = SnapshotStore(tmp_path, max_snapshots=10)
    store.append(_snap(1))
    store.append(_snap(2))
    (tmp_path / "snap-0001.meta.json").write_bytes(b"{not json")
    fresh = SnapshotStore(tmp_path, max_snapshots=10)
    assert fresh.load() == 1
    assert (tmp_path / "snap-0001.data.json.gz").exists()


class _Client:
    def __init__(self, headers):
        from main import app

        self._loop = asyncio.new_event_loop()
        self._transport = ASGITransport(app=app, client=("127.0.0.1", 12345))
        self._headers = headers

    def request(self, method, url, **kw):
        async def go():
            async with AsyncClient(
                transport=self._transport, base_url="http://127.0.0.1:8000", headers=self._headers
            ) as ac:
                return await ac.request(method, url, **kw)

        return self._loop.run_until_complete(go())


@pytest.fixture
def operator(tmp_path):
    import routers.ai_intel as ai_intel

    key = "tm-operator-key-" + "x" * 32
    store = SnapshotStore(tmp_path, max_snapshots=5)
    with patch("auth._current_admin_key", return_value=key), patch.object(ai_intel, "_store", store):
        yield _Client({"X-Admin-Key": key}), store


def test_routes_round_trip_against_the_disk_store(operator):
    client, store = operator
    from services.fetchers._store import _data_lock, latest_data

    with _data_lock:
        latest_data["ships"] = [{"mmsi": 111, "lat": 1.0, "lng": 2.0, "name": "A"}]
    created = client.request(
        "POST", "/api/ai/timemachine/snapshot", json={"layers": ["ships"], "compress": True}
    ).json()
    snapshot_id = created["snapshot_id"]
    assert len(store) == 1

    listed = client.request("GET", "/api/ai/timemachine/snapshots").json()
    assert [s["id"] for s in listed["snapshots"]] == [snapshot_id]

    fetched = client.request("GET", f"/api/ai/timemachine/snapshot/{snapshot_id}", params={"layer": "ships"}).json()
    assert fetched["count"] == 1

    playback = client.request("GET", f"/api/ai/timemachine/playback/{snapshot_id}").json()
    assert playback["data"]["ships"][0]["mmsi"] == 111

    assert client.request("GET", "/api/ai/timemachine/snapshot/nope").status_code == 404

    cleared = client.request("DELETE", "/api/ai/timemachine/snapshots").json()
    assert cleared["removed"] == 1 and cleared["remaining"] == 0


def test_saving_one_snapshot_writes_one_file_not_every_snapshot(operator):
    client, store = operator
    for _ in range(3):
        client.request("POST", "/api/ai/timemachine/snapshot", json={"layers": ["ships"], "compress": True})
    before = {p.name: p.stat().st_mtime_ns for p in store.directory.glob("*.data.json.gz")}
    client.request("POST", "/api/ai/timemachine/snapshot", json={"layers": ["ships"], "compress": True})
    after = {p.name: p.stat().st_mtime_ns for p in store.directory.glob("*.data.json.gz")}
    assert len(after) == 4
    assert all(after[name] == mtime for name, mtime in before.items())

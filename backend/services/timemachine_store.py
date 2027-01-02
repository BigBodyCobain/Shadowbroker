"""On-disk Time Machine snapshot store.

Intent: keep only a small index in memory and one compressed file per
snapshot on disk, so retention depth costs disk, not RAM, and saving a new
snapshot writes one file instead of rewriting every snapshot.
"""

from __future__ import annotations

import bisect
import gzip
import json
import logging
import os
import threading
from pathlib import Path
from typing import Any, Iterator, TextIO

logger = logging.getLogger(__name__)

_META_SUFFIX = ".meta.json"
_DATA_SUFFIX = ".data.json.gz"
_LEGACY_NAMES = ("snapshots.json.gz", "snapshots.json")
_DAMAGED_SUFFIX = ".damaged"
_CHUNK_CHARS = 4 * 1024 * 1024


def iter_json_array(handle: TextIO, chunk_chars: int = _CHUNK_CHARS) -> Iterator[Any]:
    decoder = json.JSONDecoder()
    buffer = ""
    position = 0
    exhausted = False
    opened = False
    while True:
        if not exhausted and len(buffer) - position < chunk_chars:
            more = handle.read(chunk_chars)
            if more:
                buffer = buffer[position:] + more
                position = 0
            else:
                exhausted = True
        while position < len(buffer) and buffer[position] in " \t\r\n,":
            position += 1
        if position >= len(buffer):
            if exhausted:
                return
            continue
        if not opened:
            if buffer[position] != "[":
                raise ValueError("snapshot file is not a JSON array")
            opened = True
            position += 1
            continue
        if buffer[position] == "]":
            return
        try:
            value, end = decoder.raw_decode(buffer, position)
        except json.JSONDecodeError:
            if exhausted:
                raise
            more = handle.read(chunk_chars)
            if not more:
                exhausted = True
            buffer = buffer[position:] + more
            position = 0
            continue
        position = end
        yield value


class SnapshotStore:
    def __init__(self, directory: Path, max_snapshots: int) -> None:
        self._directory = Path(directory)
        self._max = max_snapshots
        self._lock = threading.RLock()
        self._metas: list[dict[str, Any]] = []
        self._by_id: dict[str, dict[str, Any]] = {}
        self._keys: list[float] = []
        self._generation = 0
        self._floor = 0.0

    def __len__(self) -> int:
        with self._lock:
            return len(self._metas)

    @property
    def directory(self) -> Path:
        return self._directory

    @staticmethod
    def _meta_of(snapshot: dict[str, Any]) -> dict[str, Any]:
        return {key: value for key, value in snapshot.items() if key != "data"}

    def _paths(self, snapshot_id: str) -> tuple[Path, Path]:
        return (
            self._directory / f"{snapshot_id}{_META_SUFFIX}",
            self._directory / f"{snapshot_id}{_DATA_SUFFIX}",
        )

    @staticmethod
    def _write_atomic(path: Path, payload: bytes) -> None:
        tmp = path.with_name(path.name + ".tmp")
        with open(tmp, "wb") as handle:
            handle.write(payload)
        os.replace(tmp, path)

    def _index(self, meta: dict[str, Any]) -> None:
        key = float(meta.get("unix_ts") or 0)
        at = bisect.bisect_right(self._keys, key)
        self._keys.insert(at, key)
        self._metas.insert(at, meta)
        self._by_id[meta["id"]] = meta

    def _unindex(self, meta: dict[str, Any]) -> None:
        at = self._metas.index(meta)
        del self._metas[at]
        del self._keys[at]
        self._by_id.pop(meta["id"], None)

    def _delete_files(self, snapshot_id: str) -> None:
        for path in self._paths(snapshot_id):
            try:
                path.unlink()
            except FileNotFoundError:
                pass
            except OSError as exc:
                logger.warning("Time Machine: could not remove %s: %s", path, exc)

    def load(self) -> int:
        with self._lock:
            self._metas.clear()
            self._keys.clear()
            self._by_id.clear()
            if not self._directory.is_dir():
                return 0
            committed: set[str] = set()
            for path in sorted(self._directory.glob(f"*{_META_SUFFIX}")):
                try:
                    meta = json.loads(path.read_text(encoding="utf-8"))
                    snapshot_id = meta["id"]
                except (OSError, ValueError, KeyError):
                    logger.warning("Time Machine: skipping unreadable index file %s", path)
                    committed.add(path.name[: -len(_META_SUFFIX)])
                    continue
                committed.add(snapshot_id)
                if not self._paths(snapshot_id)[1].exists():
                    continue
                self._index(meta)
            for path in self._directory.glob(f"*{_DATA_SUFFIX}"):
                if path.name[: -len(_DATA_SUFFIX)] not in committed:
                    path.unlink(missing_ok=True)
            for path in self._directory.glob("*.tmp"):
                path.unlink(missing_ok=True)
            self._prune_locked()
            return len(self._metas)

    def _prune_locked(self) -> None:
        while len(self._metas) > self._max:
            oldest = self._metas[0]
            self._unindex(oldest)
            self._delete_files(oldest["id"])

    def unique_id(self, stem: str) -> str:
        with self._lock:
            candidate = stem
            suffix = 0
            while candidate in self._by_id:
                suffix += 1
                candidate = f"{stem}-{suffix}"
            return candidate

    def append(self, snapshot: dict[str, Any]) -> dict[str, Any]:
        meta = self._meta_of(snapshot)
        meta_path, data_path = self._paths(meta["id"])
        self._directory.mkdir(parents=True, exist_ok=True)
        payload = gzip.compress(json.dumps(snapshot, separators=(",", ":")).encode("utf-8"), compresslevel=6)
        with self._lock:
            self._write_atomic(data_path, payload)
            self._write_atomic(meta_path, json.dumps(meta, separators=(",", ":")).encode("utf-8"))
            self._index(meta)
            self._prune_locked()
        return meta

    def metas(self) -> list[dict[str, Any]]:
        with self._lock:
            return list(self._metas)

    def meta(self, snapshot_id: str) -> dict[str, Any] | None:
        with self._lock:
            return self._by_id.get(snapshot_id)

    def get(self, snapshot_id: str) -> dict[str, Any] | None:
        with self._lock:
            meta = self._by_id.get(snapshot_id)
            if meta is None:
                return None
            data_path = self._paths(meta["id"])[1]
        try:
            with gzip.open(data_path, "rt", encoding="utf-8") as handle:
                return json.load(handle)
        except (OSError, ValueError) as exc:
            logger.warning("Time Machine: could not read snapshot %s: %s", snapshot_id, exc)
            return None

    def remove_before(self, unix_ts: float) -> int:
        with self._lock:
            self._floor = max(self._floor, unix_ts)
            doomed = [meta for meta in self._metas if float(meta.get("unix_ts") or 0) < unix_ts]
            for meta in doomed:
                self._unindex(meta)
                self._delete_files(meta["id"])
            return len(doomed)

    def clear(self) -> int:
        with self._lock:
            self._generation += 1
            doomed = list(self._metas)
            for meta in doomed:
                self._unindex(meta)
                self._delete_files(meta["id"])
            for name in _LEGACY_NAMES:
                (self._directory / name).unlink(missing_ok=True)
            return len(doomed)

    def _append_migrated(self, snapshot: dict[str, Any], generation: int) -> bool | None:
        with self._lock:
            if generation != self._generation:
                return None
            if snapshot["id"] in self._by_id or float(snapshot.get("unix_ts") or 0) < self._floor:
                return False
            self.append(snapshot)
            return True

    def _set_aside_damaged(self, legacy: Path) -> None:
        target = legacy.with_name(legacy.name + _DAMAGED_SUFFIX)
        try:
            os.replace(legacy, target)
        except OSError as exc:
            logger.warning("Time Machine: could not set aside %s: %s", legacy, exc)

    def migrate_legacy(self) -> int:
        migrated = 0
        with self._lock:
            generation = self._generation
        for name in _LEGACY_NAMES:
            legacy = self._directory / name
            if not legacy.exists():
                continue
            opener = gzip.open if name.endswith(".gz") else open
            try:
                with opener(legacy, "rt", encoding="utf-8") as handle:
                    for snapshot in iter_json_array(handle):
                        if not isinstance(snapshot, dict) or "id" not in snapshot:
                            continue
                        added = self._append_migrated(snapshot, generation)
                        if added is None:
                            logger.info("Time Machine: legacy migration stopped by a clear")
                            return migrated
                        migrated += int(added)
            except (OSError, ValueError, EOFError) as exc:
                logger.warning("Time Machine: legacy migration of %s stopped: %s", legacy, exc)
                self._set_aside_damaged(legacy)
                return migrated
            legacy.unlink(missing_ok=True)
            logger.info("Time Machine: migrated %d snapshots from %s", migrated, legacy)
        return migrated

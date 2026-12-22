"""Meshtastic message feed, optionally kept on disk across restarts.

Off by default: messages stay in memory and nothing is written. With
MESH_MESSAGE_HISTORY_ENABLED=true, public channel messages are also appended to
``mesh_messages.jsonl`` in the data directory and read back on startup.
Messages addressed to a single node are never written to disk.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

HISTORY_FILENAME = "mesh_messages.jsonl"
DEFAULT_MAX_MESSAGES = 500
MAX_MESSAGES_CAP = 20_000


def _data_dir() -> Path:
    base = Path(os.environ.get("SB_DATA_DIR") or Path(__file__).resolve().parents[1] / "data")
    return base if base.is_absolute() else Path(__file__).resolve().parents[1] / base


def _is_broadcast(message: dict[str, Any]) -> bool:
    return str(message.get("to") or "broadcast").strip().lower() in {"broadcast", "^all"}


def _message_time(message: dict[str, Any]) -> float | None:
    try:
        parsed = datetime.fromisoformat(str(message.get("timestamp")).replace("Z", "+00:00"))
    except ValueError:
        return None
    return (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).timestamp()


class MeshMessageLog(deque):
    """Bounded message feed, newest first. ``path=None`` keeps it in memory only."""

    def __init__(self, maxlen: int, max_age_hours: float = 0, path: Path | None = None):
        super().__init__(maxlen=maxlen)
        self._max_age_s = max(0.0, max_age_hours) * 3600
        self._path = path
        self._io_lock = threading.Lock()
        self._lines = 0
        self._write_failed = False
        if path is not None:
            self._load()

    def appendleft(self, message: dict[str, Any]) -> None:
        with self._io_lock:
            super().appendleft(message)
            self._drop_expired()
            if self._path is None or not _is_broadcast(message):
                return
            try:
                if self._lines >= 2 * (self.maxlen or DEFAULT_MAX_MESSAGES):
                    self._rewrite()
                else:
                    self._path.parent.mkdir(parents=True, exist_ok=True)
                    with open(self._path, "a", encoding="utf-8") as out:
                        out.write(json.dumps(message, ensure_ascii=False) + "\n")
                    self._lines += 1
                self._write_failed = False
            except (OSError, TypeError, ValueError) as exc:
                if not self._write_failed:  # once per outage, not once per message
                    logger.warning("mesh message history not saved: %s", exc)
                self._write_failed = True

    def _expired(self, message: dict[str, Any]) -> bool:
        if not self._max_age_s:
            return False
        sent = _message_time(message)
        return sent is None or sent < datetime.now(timezone.utc).timestamp() - self._max_age_s

    def _drop_expired(self) -> None:
        while self and self._expired(self[-1]):
            self.pop()

    def _load(self) -> None:
        try:
            with open(self._path, encoding="utf-8", errors="replace") as src:
                lines = src.readlines()
        except FileNotFoundError:
            return
        except OSError as exc:
            logger.warning("mesh message history not loaded: %s", exc)
            return
        for line in lines:
            try:
                message = json.loads(line)
            except ValueError:
                continue  # for example a line cut short by a power loss
            if isinstance(message, dict) and message.get("text") and not self._expired(message):
                super().appendleft(message)
        try:
            self._rewrite()
        except OSError as exc:
            logger.warning("mesh message history not compacted: %s", exc)

    def _rewrite(self) -> None:
        """Replace the file with exactly the public messages still held in memory."""
        kept = [m for m in reversed(self) if _is_broadcast(m)]
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_name(self._path.name + ".tmp")
        with open(tmp, "w", encoding="utf-8") as out:
            out.writelines(json.dumps(m, ensure_ascii=False) + "\n" for m in kept)
        os.replace(tmp, self._path)
        self._lines = len(kept)


def create_message_log() -> MeshMessageLog:
    from services.config import get_settings

    settings = get_settings()
    return MeshMessageLog(
        maxlen=min(max(1, settings.MESH_MESSAGE_HISTORY_MAX), MAX_MESSAGES_CAP),
        max_age_hours=settings.MESH_MESSAGE_HISTORY_MAX_AGE_HOURS,
        path=_data_dir() / HISTORY_FILENAME if settings.MESH_MESSAGE_HISTORY_ENABLED else None,
    )

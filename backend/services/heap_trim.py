"""Return freed heap pages to the operating system after a large transient load."""

from __future__ import annotations

import ctypes
import logging

logger = logging.getLogger(__name__)


def release_free_memory() -> None:
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except OSError as exc:
        logger.debug("malloc_trim unavailable: %s", exc)


def _rss_kb() -> int:
    try:
        with open("/proc/self/status", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1])
    except OSError:
        pass
    return 0


def trim_and_log() -> int:
    """Trim the heap and log how much resident memory it returned, in MB."""
    before = _rss_kb()
    release_free_memory()
    released = max(before - _rss_kb(), 0) // 1024
    logger.info("heap_trim released_mb=%d rss_before_mb=%d", released, before // 1024)
    return released

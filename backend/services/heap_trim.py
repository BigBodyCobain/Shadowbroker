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

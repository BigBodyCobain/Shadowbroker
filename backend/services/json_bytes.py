"""Compact JSON bytes using only the standard library.

The backend used orjson for its hot serialization paths until orjson 3.13.0
(the latest release) shipped with unpatched heap-overflow bugs in ``dumps()``
(PYSEC-2026-4404 and PYSEC-2026-4406) that attacker-controlled feed strings can
reach. This module keeps the output the backend relied on:

* compact separators, UTF-8 bytes;
* non-string dict keys (int, float, bool, None) written as strings;
* NaN and +/-Infinity written as ``null`` so browsers can parse the result;
* datetimes, dates and times as ISO 8601, UUIDs as strings, enums as their
  value and dataclass instances as objects.
"""

from __future__ import annotations

import dataclasses
import datetime as _dt
import enum
import json
import math
import uuid
from typing import Any, Callable

_SEPARATORS = (",", ":")
_PLAIN_KEY_TYPES = (str, int, float, bool, type(None))


def _convert(value: Any) -> Any:
    """Return a JSON-ready stand-in for common non-JSON types, or raise TypeError."""
    if isinstance(value, (_dt.datetime, _dt.date, _dt.time)):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, enum.Enum):
        return value.value
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return dataclasses.asdict(value)
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")


def _key(key: Any) -> Any:
    if isinstance(key, float) and not math.isfinite(key):
        return "null"
    if isinstance(key, _PLAIN_KEY_TYPES):
        return key
    converted = _convert(key)
    return converted if isinstance(converted, _PLAIN_KEY_TYPES) else str(converted)


def _normalize(value: Any) -> Any:
    """Copy ``value`` with non-finite floats as None and dict keys made encodable."""
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {_key(k): _normalize(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_normalize(v) for v in value]
    return value


def dumps(value: Any, *, default: Callable[[Any], Any] | None = None) -> bytes:
    """Serialize ``value`` to compact UTF-8 JSON bytes.

    ``default`` is called for objects this module cannot convert itself, as in
    :func:`json.dumps`; without it such objects raise ``TypeError``.
    """

    def _default(obj: Any) -> Any:
        try:
            converted = _convert(obj)
        except TypeError:
            if default is None:
                raise
            converted = default(obj)
        return _normalize(converted)

    def _encode(obj: Any, ensure_ascii: bool) -> str:
        return json.dumps(
            obj,
            ensure_ascii=ensure_ascii,
            separators=_SEPARATORS,
            allow_nan=False,
            default=_default,
        )

    # Fast path: the C encoder handles the usual payload in one pass.
    try:
        text = _encode(value, False)
    except ValueError as exc:
        if "ircular" in str(exc):
            raise
        # A NaN or Infinity somewhere: rewrite them as null and encode again.
        value = _normalize(value)
        text = _encode(value, False)
    except TypeError as exc:
        if not str(exc).startswith("keys must be"):
            raise
        value = _normalize(value)
        text = _encode(value, False)
    try:
        return text.encode("utf-8")
    except UnicodeEncodeError:
        # Lone surrogates cannot be UTF-8; escape them instead of failing.
        return _encode(value, True).encode("ascii")

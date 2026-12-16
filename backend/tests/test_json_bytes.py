"""The stdlib JSON helper keeps the output the backend relied on from orjson."""

import dataclasses
import datetime as dt
import enum
import json
import uuid

import pytest

from services import json_bytes


def test_compact_utf8_bytes():
    out = json_bytes.dumps({"a": [1, 2.5, "x"], "name": "Новости 新闻"})
    assert isinstance(out, bytes)
    assert out == '{"a":[1,2.5,"x"],"name":"Новости 新闻"}'.encode("utf-8")


def test_non_string_keys_become_strings():
    out = json_bytes.dumps({1: "a", 2.5: "b", None: "d"})
    assert json.loads(out) == {"1": "a", "2.5": "b", "null": "d"}
    assert json.loads(json_bytes.dumps({True: "c"})) == {"true": "c"}


def test_non_finite_floats_become_null_at_any_depth():
    payload = {
        "lat": float("nan"),
        "items": [{"alt": float("inf"), "trail": [[1.0, float("-inf")]]}],
        "ok": 1.5,
    }
    decoded = json.loads(json_bytes.dumps(payload))
    assert decoded == {"lat": None, "items": [{"alt": None, "trail": [[1.0, None]]}], "ok": 1.5}


def test_output_is_strict_json():
    out = json_bytes.dumps({"x": float("nan"), "y": [float("inf")]})
    assert b"NaN" not in out and b"Infinity" not in out
    json.loads(out, parse_constant=lambda c: pytest.fail(f"non-standard constant {c}"))


class Colour(enum.Enum):
    RED = "red"


@dataclasses.dataclass
class Point:
    lat: float
    lng: float


def test_common_python_types():
    when = dt.datetime(2026, 12, 12, 10, 30, 0, 123456, tzinfo=dt.timezone.utc)
    ident = uuid.UUID("12345678-1234-5678-1234-567812345678")
    out = json.loads(
        json_bytes.dumps(
            {
                "when": when,
                "day": dt.date(2026, 12, 12),
                "id": ident,
                "colour": Colour.RED,
                "point": Point(1.0, float("nan")),
                "tuple": (1, 2),
            }
        )
    )
    assert out == {
        "when": "2026-12-12T10:30:00.123456+00:00",
        "day": "2026-12-12",
        "id": "12345678-1234-5678-1234-567812345678",
        "colour": "red",
        "point": {"lat": 1.0, "lng": None},
        "tuple": [1, 2],
    }


def test_unknown_types_use_default_or_raise():
    class Opaque:
        def __str__(self):
            return "opaque"

    assert json.loads(json_bytes.dumps({"v": Opaque()}, default=str)) == {"v": "opaque"}
    with pytest.raises(TypeError):
        json_bytes.dumps({"v": Opaque()})


def test_exotic_keys_are_converted():
    out = json.loads(json_bytes.dumps({dt.date(2026, 1, 2): 1, Colour.RED: 2}))
    assert out == {"2026-01-02": 1, "red": 2}


def test_lone_surrogate_is_escaped_not_fatal():
    out = json_bytes.dumps({"text": "bad \ud800 char"})
    assert json.loads(out) == {"text": "bad \ud800 char"}


def test_circular_reference_still_raises():
    loop: list = []
    loop.append(loop)
    with pytest.raises(ValueError):
        json_bytes.dumps(loop)


def test_live_data_serializer_handles_nested_nan():
    from routers.data import _live_data_json_bytes

    body = _live_data_json_bytes({"flights": [{"lat": float("nan"), "lng": 2.0}], 7: "x"})
    assert json.loads(body) == {"flights": [{"lat": None, "lng": 2.0}], "7": "x"}

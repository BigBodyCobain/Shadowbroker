import base64

import pytest

from services.sigint_bridge import MeshtasticBridge

TOPIC = "msh/EU_868/2/json/LongFast/!aabbccdd"


def _message(payload, **extra):
    return {"from": 0xAABBCCDD, "to": 0xFFFFFFFF, "payload": payload, **extra}


def _extract(data):
    return MeshtasticBridge()._extract_json_text_message(data, TOPIC)


def test_plain_text_passes_through():
    result = _extract(_message("hello mesh", type="text"))
    assert result["text"] == "hello mesh"


def test_long_single_word_is_not_mistaken_for_a_blob():
    result = _extract(_message("Internationalization", type="text"))
    assert result["text"] == "Internationalization"


def test_base64_encoded_text_is_decoded():
    encoded = base64.b64encode(b"Copy, direct connection").decode()
    assert _extract(_message(encoded))["text"] == "Copy, direct connection"


@pytest.mark.parametrize(
    "blob",
    [
        "DTwFAAASDwhlHSIiwkAlVjTSPSi8CgQ=",
        "DQAAWhcVAAAaDRimBCXAXMFqKAG4AQ==",
        base64.b64encode(bytes(range(0, 60))).decode(),
    ],
)
def test_binary_base64_payload_is_never_a_chat_message(blob):
    assert _extract(_message(blob)) is None


@pytest.mark.parametrize("kind", ["telemetry", "position", "nodeinfo", "neighborinfo"])
def test_non_text_packet_types_are_dropped(kind):
    assert _extract(_message("looks like text", type=kind)) is None

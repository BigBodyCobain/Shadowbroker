"""A fresh install keeps the shared fleet peer secret.

Reticulum is on by default and a fresh .env has no MESH_PEER_PUSH_SECRET.
Startup used to treat that as a missing secret and write a random one, so
the seed and every peer rejected the new node with 403 and its gate posts
and DMs never left the machine. With fleet join on, an empty secret means
the shared testnet secret, which is what peers expect.
"""

from types import SimpleNamespace
from unittest.mock import patch

import auth
from services import env_check
from services.mesh import mesh_fleet_defaults


def _settings(**overrides):
    values = dict(
        MESH_PEER_PUSH_SECRET="",
        MESH_RELAY_PEERS="",
        MESH_RNS_PEERS="",
        MESH_RNS_ENABLED=True,
        MESH_INFONET_FLEET_JOIN=True,
        MESH_INFONET_FLEET_JOIN_DISABLED=False,
        MESH_DEBUG_MODE=False,
    )
    values.update(overrides)
    return SimpleNamespace(**values)


def test_empty_secret_with_fleet_join_is_not_replaced():
    settings = _settings()
    with (
        patch("auth.get_settings", return_value=settings),
        patch("services.config.get_settings", return_value=settings),
        patch("auth._auto_generate_peer_push_secret") as generate,
    ):
        auth._validate_peer_push_secret()
    generate.assert_not_called()


def test_empty_secret_without_fleet_join_still_gets_a_private_one():
    settings = _settings(MESH_INFONET_FLEET_JOIN=False)
    with (
        patch("auth.get_settings", return_value=settings),
        patch("services.config.get_settings", return_value=settings),
        patch("auth._auto_generate_peer_push_secret", return_value="x" * 43) as generate,
    ):
        auth._validate_peer_push_secret()
    generate.assert_called_once()


def test_fresh_node_signs_with_the_fleet_secret():
    settings = _settings()
    with patch("services.config.get_settings", return_value=settings):
        assert mesh_fleet_defaults.effective_peer_push_secret() == mesh_fleet_defaults.FLEET_PEER_PUSH_SECRET


def test_env_check_counts_the_fleet_secret_as_set():
    assert env_check._effective_peer_push_secret(_settings()) == mesh_fleet_defaults.FLEET_PEER_PUSH_SECRET
    assert env_check._invalid_peer_push_secret_reason(env_check._effective_peer_push_secret(_settings())) == ""
    assert env_check._effective_peer_push_secret(_settings(MESH_INFONET_FLEET_JOIN=False)) == ""
    assert env_check._effective_peer_push_secret(_settings(MESH_INFONET_FLEET_JOIN_DISABLED=True)) == ""
    own = "a-private-secret-of-my-own-choosing"
    assert env_check._effective_peer_push_secret(_settings(MESH_PEER_PUSH_SECRET=own)) == own

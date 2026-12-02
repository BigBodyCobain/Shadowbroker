"""A fresh install has no local bootstrap manifest file, and that is normal.

It finds peers through the bundled seed and the seed's signed swarm
manifest. Reporting the missing default file as a bootstrap error put a
"bootstrap warning" on every new node's NODE button.
"""

from types import SimpleNamespace

import pytest

from services.mesh import mesh_bootstrap_manifest as manifest_mod


def _settings(path: str):
    return SimpleNamespace(MESH_BOOTSTRAP_DISABLED=False, MESH_BOOTSTRAP_MANIFEST_PATH=path)


@pytest.fixture
def signer(monkeypatch):
    from services.mesh import mesh_fleet_defaults

    monkeypatch.setattr(mesh_fleet_defaults, "effective_bootstrap_signer_public_key_b64", lambda: "c2lnbmVy")


@pytest.mark.parametrize("configured", ["", "data/bootstrap_peers.json"])
def test_missing_default_manifest_is_not_an_error(monkeypatch, tmp_path, signer, configured):
    monkeypatch.setattr(manifest_mod, "get_settings", lambda: _settings(configured))
    monkeypatch.setattr(manifest_mod, "_resolve_manifest_path", lambda raw: tmp_path / "bootstrap_peers.json")
    assert manifest_mod.load_bootstrap_manifest_from_settings() is None


def test_missing_configured_manifest_still_fails(monkeypatch, tmp_path, signer):
    custom = tmp_path / "custom_manifest.json"
    monkeypatch.setattr(manifest_mod, "get_settings", lambda: _settings(str(custom)))
    with pytest.raises(manifest_mod.BootstrapManifestError, match="not found"):
        manifest_mod.load_bootstrap_manifest_from_settings()

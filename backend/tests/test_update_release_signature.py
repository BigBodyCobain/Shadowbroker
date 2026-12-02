"""Signed source updates.

A ZIP install can only trust a newer release through something the release
channel cannot forge. The release ZIP is signed with the same key as the
desktop installers (``cargo tauri signer sign``); the updater checks that
signature against the public key shipped in the installed code.
"""

import base64
import hashlib
import json
import time
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from services import updater

ASSET = "ShadowBroker_v9.9.9.zip"
KEY_ID = bytes.fromhex("0102030405060708")


def _public_key_text(private: Ed25519PrivateKey, key_id: bytes = KEY_ID) -> str:
    raw = private.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    body = base64.b64encode(b"Ed" + key_id + raw).decode()
    text = f"untrusted comment: minisign public key: {key_id.hex().upper()}\n{body}\n"
    return base64.b64encode(text.encode()).decode()


def _sign(private: Ed25519PrivateKey, data: bytes, file_name: str, key_id: bytes = KEY_ID) -> str:
    """Build a signature the way ``cargo tauri signer sign`` writes it."""
    sig = private.sign(hashlib.blake2b(data, digest_size=64).digest())
    trusted = f"timestamp:{int(time.time())}\tfile:{file_name}"
    global_sig = private.sign(sig + trusted.encode())
    text = (
        "untrusted comment: signature from tauri secret key\n"
        f"{base64.b64encode(b'ED' + key_id + sig).decode()}\n"
        f"trusted comment: {trusted}\n"
        f"{base64.b64encode(global_sig).decode()}\n"
    )
    return base64.b64encode(text.encode()).decode()


@pytest.fixture
def release(tmp_path, monkeypatch):
    private = Ed25519PrivateKey.generate()
    monkeypatch.setattr(updater, "_RELEASE_SIGNING_PUBLIC_KEY", _public_key_text(private))
    monkeypatch.delenv("MESH_UPDATE_SHA256", raising=False)
    monkeypatch.setattr(updater, "_load_baked_in_release_digests", lambda: {})
    monkeypatch.setattr(updater, "_fetch_sha256sums", lambda _url: {})
    archive = tmp_path / ASSET
    archive.write_bytes(b"release archive bytes")
    return private, archive


def test_signed_archive_is_trusted(release):
    private, archive = release
    note = updater._validate_zip_hash(
        str(archive),
        asset_name=ASSET,
        release_tag="v9.9.9",
        signature=_sign(private, archive.read_bytes(), ASSET),
    )
    assert "release signature" in note


def test_tampered_archive_is_refused(release):
    private, archive = release
    signature = _sign(private, archive.read_bytes(), ASSET)
    archive.write_bytes(b"release archive bytes, plus a payload")
    with pytest.raises(RuntimeError, match="does not match"):
        updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9", signature=signature)


def test_signature_for_another_file_is_refused(release):
    private, archive = release
    signature = _sign(private, archive.read_bytes(), "ShadowBroker_v9.9.8.zip")
    with pytest.raises(RuntimeError, match="names ShadowBroker_v9.9.8.zip"):
        updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9", signature=signature)


def test_signature_from_another_key_is_refused(release):
    _private, archive = release
    other = Ed25519PrivateKey.generate()
    signature = _sign(other, archive.read_bytes(), ASSET, key_id=bytes.fromhex("0807060504030201"))
    with pytest.raises(RuntimeError, match="unknown key"):
        updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9", signature=signature)
    forged = _sign(other, archive.read_bytes(), ASSET)  # right key id, wrong key
    with pytest.raises(RuntimeError, match="does not match"):
        updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9", signature=forged)


def test_malformed_signature_is_refused(release):
    _private, archive = release
    with pytest.raises(RuntimeError, match="malformed"):
        updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9", signature="not base64!")


def test_bad_signature_refuses_even_with_a_baked_digest(release, monkeypatch):
    private, archive = release
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    monkeypatch.setattr(updater, "_load_baked_in_release_digests", lambda: {"v9.9.9": {ASSET: digest}})
    signature = _sign(Ed25519PrivateKey.generate(), archive.read_bytes(), ASSET)
    with pytest.raises(RuntimeError):
        updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9", signature=signature)


def test_operator_pin_still_wins(release, monkeypatch):
    _private, archive = release
    monkeypatch.setenv("MESH_UPDATE_SHA256", hashlib.sha256(archive.read_bytes()).hexdigest())
    note = updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9", signature="junk")
    assert "MESH_UPDATE_SHA256" in note


def test_unsigned_release_without_digest_is_still_refused(release):
    _private, archive = release
    with pytest.raises(RuntimeError, match="no independent archive digest"):
        updater._validate_zip_hash(str(archive), asset_name=ASSET, release_tag="v9.9.9")


def test_download_finds_the_archive_signature(tmp_path, monkeypatch):
    base = "https://github.com/BigBodyCobain/Shadowbroker/releases/download/v9.9.9/"
    release_json = {
        "tag_name": "v9.9.9",
        "html_url": "https://github.com/BigBodyCobain/Shadowbroker/releases/tag/v9.9.9",
        "assets": [
            {"name": ASSET, "browser_download_url": base + ASSET},
            {"name": ASSET + ".sig", "browser_download_url": base + ASSET + ".sig"},
            {"name": "ShadowBroker_9.9.9_x64-setup.exe.sig", "browser_download_url": base + "x.sig"},
            {"name": "SHA256SUMS.txt", "browser_download_url": base + "SHA256SUMS.txt"},
        ],
    }
    zip_bytes = (Path(__file__).parent / "__init__.py").read_bytes()
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("README.md", zip_bytes)

    class _Resp:
        def __init__(self, url, payload=None, content=b""):
            self.url = url
            self._payload = payload
            self.content = content

        def raise_for_status(self):
            return None

        def json(self):
            return self._payload

        def iter_content(self, chunk_size=0):
            yield self.content

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def _get(url, **_kwargs):
        if url == updater.GITHUB_RELEASES_URL:
            return _Resp(url, payload=release_json)
        return _Resp(url, content=buf.getvalue())

    monkeypatch.setattr(updater.requests, "get", _get)
    result = updater._download_release(str(tmp_path))
    assert result[4] == ASSET
    assert result[6] == base + ASSET + ".sig"


def test_shipped_key_is_the_desktop_updater_key():
    conf = Path(__file__).resolve().parents[2] / "desktop-shell" / "tauri-skeleton" / "src-tauri" / "tauri.conf.json"
    if not conf.is_file():
        pytest.skip("desktop shell config not in this checkout")
    pubkey = json.loads(conf.read_text(encoding="utf-8"))["plugins"]["updater"]["pubkey"]
    assert updater._RELEASE_SIGNING_PUBLIC_KEY == pubkey

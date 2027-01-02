"""Regression tests for public API doc/help pages.

Covers the review on PR #752:
- /docs serves Swagger UI with a CSP that allows the inline bootstrap script.
- /redoc serves ReDoc using a classic (non-module) standalone bundle.
- /help escapes host-derived content and links only to real endpoints.
- Every page sends its own CSP, scoped to one pinned package, with no
  'unsafe-inline'/'unsafe-eval' in script-src.
"""

import asyncio
import base64
import hashlib
import re

from fastapi.testclient import TestClient

import main


client = TestClient(main.app, raise_server_exceptions=False)

_SWAGGER_PKG = "https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.36.0/"
_REDOC_PKG = "https://cdn.jsdelivr.net/npm/redoc@2.5.0/"


def _csp_parts(response):
    csp = response.headers.get("content-security-policy", "")
    return [part.strip() for part in csp.split(";") if part.strip()]


def _directive(response, name):
    for part in _csp_parts(response):
        if part.startswith(name + " "):
            return part
    return ""


def _script_src(response):
    return _directive(response, "script-src")


def test_docs_page_returns_csp_and_swagger_assets():
    r = client.get("/docs")
    assert r.status_code == 200
    assert "text/html" in r.headers.get("content-type", "")
    assert "style-src 'self' 'unsafe-inline'" in _directive(r, "style-src")
    assert "object-src 'none'" in _csp_parts(r)
    assert "swagger-ui-bundle.js" in r.text
    assert 'integrity="sha384-' in r.text


def test_docs_inline_bootstrap_is_allowlisted_by_csp_hash():
    r = client.get("/docs")
    assert r.status_code == 200
    # Extract the inline bootstrap script (the one without src=).
    inline_scripts = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", r.text, re.DOTALL)
    assert len(inline_scripts) == 1
    script_body = inline_scripts[0]
    expected_hash = "sha256-" + base64.b64encode(hashlib.sha256(script_body.encode()).digest()).decode()
    script_src = _script_src(r)
    assert f"'{expected_hash}'" in script_src, f"missing inline-script hash in {script_src!r}"
    # Sanity: the bootstrap targets the default OpenAPI URL.
    assert "url:'/openapi.json'" in script_body


def test_redoc_page_uses_classic_bundle_and_csp():
    r = client.get("/redoc")
    assert r.status_code == 200
    assert "text/html" in r.headers.get("content-type", "")
    # Must use the 2.x classic standalone bundle (3.2.0 fails as a classic script with import.meta).
    assert "redoc@2.5.0/bundles/redoc.standalone.js" in r.text
    assert "redoc@3.2.0/" not in r.text
    assert 'integrity="sha384-' in r.text
    assert '<redoc spec-url="/openapi.json"></redoc>' in r.text


def test_doc_csp_is_scoped_to_one_pinned_package():
    """Each page may load scripts/styles from its own pinned package only — not the
    other package, and not all of jsdelivr."""
    cases = {
        "/docs": (_SWAGGER_PKG, _REDOC_PKG),
        "/redoc": (_REDOC_PKG, _SWAGGER_PKG),
    }
    for path, (allowed, forbidden) in cases.items():
        r = client.get(path)
        script_src = _script_src(r)
        style_src = _directive(r, "style-src")
        assert allowed in script_src, f"{path} script-src missing its package: {script_src!r}"
        assert allowed in style_src, f"{path} style-src missing its package: {style_src!r}"
        for directive, value in (("script-src", script_src), ("style-src", style_src)):
            assert forbidden not in value, f"{path} {directive} allows the other package: {value!r}"
            # A bare host means the whole CDN, not just the pinned package path.
            assert value.rstrip() != f"{directive} 'self' https://cdn.jsdelivr.net", f"{path} {directive} is unpinned"
            assert "https://cdn.jsdelivr.net " not in value, f"{path} {directive} allows all of jsdelivr: {value!r}"


def test_doc_csp_drops_unused_origins():
    """fastapi.tiangolo.com was never fetched by these pages; img-src must not offer it."""
    for path in ("/docs", "/redoc", "/help"):
        r = client.get(path)
        img_src = _directive(r, "img-src")
        assert img_src, f"{path} missing img-src"
        assert "fastapi.tiangolo.com" not in img_src, f"{path} img-src still allows fastapi.tiangolo.com"
        # ReDoc's footer logo is the only off-origin image on any of these pages.
        if path == "/redoc":
            assert "https://cdn.redoc.ly" in img_src
        else:
            assert "cdn.redoc.ly" not in img_src


def test_all_doc_pages_serve_strict_script_src():
    """The doc pages exist precisely because the app's default CSP would block CDN
    scripts. Their own CSP must stay strict: no 'unsafe-inline'/'unsafe-eval' in
    script-src, because both bundles only reach their `new Function` fallback when
    `globalThis` is missing (never in a modern browser)."""
    for path in ("/docs", "/redoc", "/help"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert r.headers.get("content-security-policy"), f"{path} missing CSP header"
        script_src = _script_src(r)
        assert script_src, f"{path} missing script-src directive"
        assert "'unsafe-inline'" not in script_src, f"{path} script-src allows unsafe-inline"
        assert "'unsafe-eval'" not in script_src, f"{path} script-src allows unsafe-eval"
        assert "default-src 'self'" in _csp_parts(r), f"{path} missing default-src 'self'"
    # /help loads no third-party script at all, so it needs no CDN origin.
    assert _script_src(client.get("/help")) == "script-src 'self'"


def test_help_page_escapes_host_header_and_has_csp():
    # 1. Fetch over HTTP: page returns 200 with the doc CSP header and expected content.
    r = client.get("/help")
    assert r.status_code == 200
    assert "text/html" in r.headers.get("content-type", "")
    assert r.headers.get("content-security-policy")
    assert "Swagger UI" in r.text
    assert "ReDoc" in r.text
    assert "/openapi.json" in r.text
    # The backend has no root route, so a "/" link would 404 on most setups.
    assert "Web UI" not in r.text
    assert 'href="/"' not in r.text

    # 2. request.base_url is host-derived; verify it is HTML-escaped before interpolation.
    class _FakeBaseUrl:
        def __str__(self):
            return "http://evil.example.com/<script>alert(1)</script>/"

    class _FakeRequest:
        base_url = _FakeBaseUrl()

    response = asyncio.run(main.api_help(_FakeRequest()))
    body = bytes(response.body).decode()

    assert response.status_code == 200
    # Raw host-derived value must not be reflected into HTML.
    assert "<script>alert(1)</script>" not in body
    assert "http://evil.example.com/&lt;script&gt;alert(1)&lt;/script&gt;" in body

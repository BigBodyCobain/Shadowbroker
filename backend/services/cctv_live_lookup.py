"""Public cameras whose current picture is looked up when someone opens them.

These agencies publish a camera list, but the current picture or stream of
each camera is only named on that camera's own page (a time-stamped file
name, or a stream address handed out per visit). Reading every camera's page
on every cycle would poll the agency thousands of times an hour, so instead:

* the camera list is read on the normal cycle, one request per source;
* each camera's ``media_url`` is a backend path, ``/api/cctv/live/<source>/<id>``;
* when someone opens the camera, the backend looks up the current media once,
  checks it is on the source's own hosts, keeps the answer for a while, and
  serves it through the usual camera media proxy.

Sources (checked Dec 2026, all published by their owners for the public):

* JMA volcano cameras, Japan (Public Data License 1.0, credit the JMA).
* Seoul TOPIS traffic cameras, South Korea.
* Gyeonggi-do GITS traffic cameras, South Korea.
"""

from __future__ import annotations

import html
import logging
import re
import sqlite3
import threading
import time
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlparse

from services import cctv_pipeline as _cp
from services.cctv_sources_more import _camera, _media_on, _point

logger = logging.getLogger(__name__)

LIVE_PATH_PREFIX = "/api/cctv/live/"

JMA_HOST = "www.data.jma.go.jp"
SEOUL_STREAM_HOSTS = tuple(f"strm{n}.spatic.go.kr" for n in range(1, 10))
GYEONGGI_STREAM_HOST = "cctvsec.ktict.co.kr"
GYEONGGI_STREAM_PORT = 8082

# Hosts the looked-up media is served from. The proxy allows these.
LIVE_IMAGE_HOSTS = (JMA_HOST,)
LIVE_HLS_HOSTS = (*SEOUL_STREAM_HOSTS, GYEONGGI_STREAM_HOST)
LIVE_MEDIA_HOSTS = (*LIVE_IMAGE_HOSTS, *LIVE_HLS_HOSTS)


def _live_path(source: str, camera_id: str) -> str:
    return f"{LIVE_PATH_PREFIX}{source}/{camera_id}"


def _session_post_form(url: str, data: Dict[str, str], timeout: int = 15):
    """Form-encoded POST with the project's own session and User-Agent."""
    from services.network_utils import _session, default_user_agent

    return _session.post(url, data=data, timeout=(3, timeout), headers={"User-Agent": default_user_agent()})


def _get_text(url: str, timeout: int = 15) -> str:
    resp = _cp.fetch_with_curl(url, timeout=timeout)
    if resp is None or getattr(resp, "status_code", 0) != 200:
        return ""
    return str(getattr(resp, "text", "") or "")


# --- camera lists (normal cycle) -------------------------------------------

class JMAVolcanoIngestor(_cp.BaseCCTVIngestor):
    """Japan Meteorological Agency volcano monitoring cameras."""

    URL = "https://www.data.jma.go.jp/vois/data/obs/volcam/param/geojson/camicon.geojson"
    BOUNDS = (24.0, 46.0, 122.0, 154.0)

    def fetch_data(self) -> List[Dict[str, Any]]:
        data = _cp._get_feed_json(self.URL, timeout=20)
        features = data.get("features") if isinstance(data, dict) else None
        cameras = []
        for feat in features if isinstance(features, list) else []:
            props = (feat or {}).get("properties") if isinstance(feat, dict) else None
            code = str((props or {}).get("code") or "")
            if not re.fullmatch(r"\d{5}", code):
                continue
            coords = _point(feat.get("geometry"), self.BOUNDS)
            if not coords:
                continue
            name = html.unescape(re.sub(r"<rt>.*?</rt>|<[^>]+>", "", str(props.get("name") or ""))).strip()
            cameras.append(_camera(f"JMA-{code}", "Japan Meteorological Agency", coords, name,
                                   _live_path("jma", code), "image"))
        return cameras


class SeoulTopisIngestor(_cp.BaseCCTVIngestor):
    """Seoul TOPIS traffic cameras (KML list)."""

    URL = "https://topis.seoul.go.kr/map/cctvKml.do"
    BOUNDS = (37.4, 37.75, 126.7, 127.25)

    def fetch_data(self) -> List[Dict[str, Any]]:
        import defusedxml.ElementTree as ET

        text = _get_text(self.URL, timeout=25)
        if not text:
            return []
        try:
            root = ET.fromstring(text.encode("utf-8"))
        except Exception:
            logger.warning("Seoul TOPIS camera list is not valid KML")
            return []
        cameras = []
        for mark in root.iter():
            if not str(mark.tag).endswith("Placemark"):
                continue
            fields = {}
            name = coords_text = ""
            for el in mark.iter():
                tag = str(el.tag).rsplit("}", 1)[-1]
                if tag == "Data":
                    value = next((v.text for v in el if str(v.tag).endswith("value")), "")
                    fields[str(el.get("name") or "")] = str(value or "").strip()
                elif tag == "name" and not name:
                    name = str(el.text or "").strip()
                elif tag == "coordinates":
                    coords_text = str(el.text or "").strip()
            code = fields.get("code", "")
            if not re.fullmatch(r"\d{1,6}", code) or fields.get("layerGubn", "CCTV") != "CCTV":
                continue
            parts = coords_text.split(",")
            if len(parts) < 2:
                continue
            coords = _cp._lat_lon_in(parts[1], parts[0], self.BOUNDS)
            if not coords:
                continue
            cameras.append(_camera(f"SEOUL-{code}", "Seoul TOPIS", coords, name, _live_path("seoul", code), "hls"))
        return cameras


class GyeonggiGitsIngestor(_cp.BaseCCTVIngestor):
    """Gyeonggi-do traffic information centre cameras (also some Incheon and national roads)."""

    URL = "https://gits.gg.go.kr/web/map/webLoadCCTVData.do"
    BOUNDS = (36.8, 38.4, 126.0, 128.0)

    def fetch_data(self) -> List[Dict[str, Any]]:
        text = _get_text(self.URL, timeout=25)
        cameras, seen = [], set()
        for record in text.split("@"):
            fields = record.strip().split("/")
            if len(fields) != 7 or not re.fullmatch(r"\d{1,6}", fields[0].strip()):
                continue
            cam_id = fields[0].strip()
            coords = _cp._lat_lon_in(fields[3], fields[2], self.BOUNDS)
            if not coords or cam_id in seen:
                continue
            seen.add(cam_id)
            cameras.append(_camera(f"GGITS-{cam_id}", "Gyeonggi-do GITS", coords, fields[1],
                                   _live_path("gyeonggi", cam_id), "hls"))
        return cameras


# --- click-time lookups ----------------------------------------------------

def _lookup_jma(code: str) -> str:
    page = _get_text(f"https://www.data.jma.go.jp/vois/data/obs/volcam/volcam.php?VC={code}", timeout=15)
    match = re.search(r'file_array\[0\]\s*=\s*"\.\./camera/([0-9A-Za-z_]+/\d{14}\.jpg)"', page)
    if not match:
        return ""
    return f"https://{JMA_HOST}/vois/data/obs/camera/{match.group(1)}"


def _lookup_seoul(code: str) -> str:
    resp = _session_post_form("https://topis.seoul.go.kr/map/selectCctvInfo.do",
                              {"camId": code, "cctvSourceCd": "HP"})
    if getattr(resp, "status_code", 0) != 200:
        return ""
    try:
        rows = resp.json().get("rows") or []
    except Exception:
        return ""
    url = _media_on(rows[0].get("remark5") if rows and isinstance(rows[0], dict) else "", SEOUL_STREAM_HOSTS)
    return url if re.fullmatch(r"https://strm\d\.spatic\.go\.kr/live/[\w.-]+/playlist\.m3u8", url) else ""


def _lookup_gyeonggi(cam_id: str) -> str:
    page = _get_text(f"https://gits.gg.go.kr/web/popup/webCctvPopup.do?cctvId={cam_id}", timeout=15)
    match = re.search(r'["\']//gitsview\.gg\.go\.kr/(\d{1,6})/([A-Za-z0-9+/=]+)!hls["\']', page)
    if not match or match.group(1) != cam_id:
        return ""
    answer = _get_text(f"https://gitsview.gg.go.kr/{cam_id}/{match.group(2)}!hls", timeout=15).strip()
    url = _media_on(answer, (GYEONGGI_STREAM_HOST,), port=GYEONGGI_STREAM_PORT)
    parsed = urlparse(url)
    if not re.fullmatch(r"(?:/[\w.-]+)+\.m3u8", parsed.path or "") or ".." in parsed.path:
        return ""
    return url


# source -> (id prefix, id pattern, lookup, seconds to keep an answer)
_SOURCES: Dict[str, tuple] = {
    "jma": ("JMA", r"\d{5}", _lookup_jma, 120),          # new frame every 2 minutes
    "seoul": ("SEOUL", r"\d{1,6}", _lookup_seoul, 1800),  # stream address is stable
    "gyeonggi": ("GGITS", r"\d{1,6}", _lookup_gyeonggi, 3600),  # stream token lasts 2 hours
}

_cache: Dict[str, tuple] = {}
_cache_lock = threading.Lock()
_CACHE_MAX = 2000


def _camera_listed(camera_key: str) -> bool:
    try:
        conn = sqlite3.connect(str(_cp.DB_PATH))
        try:
            return conn.execute("SELECT 1 FROM cameras WHERE id = ? LIMIT 1", (camera_key,)).fetchone() is not None
        finally:
            conn.close()
    except sqlite3.Error:
        return False


def resolve_live_media(source: str, camera_id: str, *, now: Optional[float] = None,
                       listed: Callable[[str], bool] = _camera_listed) -> str:
    """The current media URL for a listed camera, or '' when there is none.

    Only cameras in the camera database are looked up, so the endpoint cannot
    be used to make the backend call the agencies for arbitrary ids.
    """
    entry = _SOURCES.get(str(source or ""))
    camera_id = str(camera_id or "")
    if not entry or not re.fullmatch(entry[1], camera_id):
        return ""
    prefix, _pattern, lookup, keep_s = entry
    key = f"{prefix}-{camera_id}"
    now = time.time() if now is None else now
    with _cache_lock:
        cached = _cache.get(key)
        if cached and now - cached[1] < keep_s:
            return cached[0]
    if not listed(key):
        return ""
    try:
        url = lookup(camera_id)
    except Exception as exc:
        logger.warning("Camera lookup failed for %s: %s", key, type(exc).__name__)
        url = ""
    host = str(urlparse(url).hostname or "").lower()
    if url and host not in LIVE_MEDIA_HOSTS:
        url = ""
    with _cache_lock:
        if len(_cache) >= _CACHE_MAX:
            _cache.clear()
        # Remember failures briefly too, so a broken camera is not retried on every click.
        _cache[key] = (url, now if url else now - keep_s + 60)
    return url


def live_cctv_ingestors() -> List[tuple]:
    return [
        (JMAVolcanoIngestor(), "cctv_jp_jma_volcano"),
        (SeoulTopisIngestor(), "cctv_kr_seoul"),
        (GyeonggiGitsIngestor(), "cctv_kr_gyeonggi"),
    ]

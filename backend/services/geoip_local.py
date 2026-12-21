"""Offline IP geolocation from the free DB-IP Lite databases.

IP lookups never leave the machine: country, region, city, coordinates and the
network owner (ASN) come from two database files stored in the data folder.

DB-IP publishes a new City Lite and ASN Lite file on the 1st of each month
(about 60 MB and 5 MB compressed). Nothing is downloaded until the first IP
lookup. After that a daily check fetches a file only when this month's file is
missing, so on most days it makes no network request at all. Only one copy of
each file is kept.

Set SB_GEOIP_AUTO_UPDATE=0 to never download; place
``dbip-city-lite-YYYY-MM.mmdb`` and ``dbip-asn-lite-YYYY-MM.mmdb`` in the
``geoip`` data folder yourself.

The data is licensed CC BY 4.0: wherever results are shown, credit
"IP Geolocation by DB-IP" with a link to https://db-ip.com.

Opt-in second provider: SB_GEOIP_PROVIDER=ip2location reads the IP2Location
LITE DB11 and ASN LITE MMDB files instead (same lookups, plus time zone). They
are updated on the 1st and 15th, are downloaded with the free account's
SB_IP2LOCATION_TOKEN under the same size caps, and are stored as
``ip2location-lite-db11-YYYY-MM-DD.mmdb`` and ``ip2location-lite-asn-YYYY-MM-DD.mmdb``.
When they are missing, lookups say so and never fall back to DB-IP. The data
is licensed CC BY-SA 4.0: credit IP2Location with a link to
https://www.ip2location.com.
"""
from __future__ import annotations

import gzip
import logging
import os
import re
import shutil
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

logger = logging.getLogger(__name__)

ATTRIBUTION = "IP Geolocation by DB-IP"
ATTRIBUTION_URL = "https://db-ip.com"
SOURCE_LABEL = "DB-IP Lite (offline)"

KINDS = ("city", "asn")
DOWNLOAD_URL = "https://download.db-ip.com/free/dbip-{kind}-lite-{month}.mmdb.gz"
_FILE_RE = re.compile(r"^dbip-(city|asn)-lite-(\d{4}-\d{2})\.mmdb$")

IP2LOCATION = "ip2location"
IP2LOCATION_ATTRIBUTION = (
    "ShadowBroker uses the IP2Location LITE database for IP geolocation and the "
    "IP2Location ASN LITE database for autonomous system lookup (CC BY-SA 4.0)"
)
IP2LOCATION_ATTRIBUTION_URL = "https://www.ip2location.com"
IP2LOCATION_SOURCE_LABEL = "IP2Location LITE (offline)"
IP2LOCATION_DOWNLOAD_URL = "https://www.ip2location.com/download"
IP2LOCATION_CODES = {"city": "DB11LITEMMDB", "asn": "DBASNLITEMMDB"}
IP2LOCATION_FILE_KINDS = {"city": "db11", "asn": "asn"}
_IP2LOCATION_FILE_RE = re.compile(r"^ip2location-lite-(db11|asn)-(\d{4}-\d{2}-\d{2})\.mmdb$")
# The token link answers with one redirect to a short-lived signed link on this storage host.
_IP2LOCATION_REDIRECT_HOST = ".r2.cloudflarestorage.com"

# The City Lite file is about 60 MB compressed and 130 MB unpacked; these caps
# only stop a runaway download.
MAX_COMPRESSED_BYTES = 250 * 1024 * 1024
MAX_UNPACKED_BYTES = 700 * 1024 * 1024
# A well-known address each new file must answer for before it replaces the old one.
_PROBE_IP = "1.1.1.1"

_lock = threading.Lock()  # guards _readers
_update_lock = threading.Lock()  # one download at a time
_readers: dict[tuple[str, str], tuple[str, Any]] = {}  # (provider, kind) -> (version, reader)
_last_error: str | None = None


def _data_dir() -> Path:
    base = Path(os.environ.get("SB_DATA_DIR", str(Path(__file__).resolve().parent.parent / "data")))
    if not base.is_absolute():
        base = Path(__file__).resolve().parent.parent / base
    return base / "geoip"


def auto_update_enabled() -> bool:
    return os.environ.get("SB_GEOIP_AUTO_UPDATE", "1").strip().lower() not in {"0", "false", "no", "off"}


def provider() -> str:
    """``ip2location`` only when the operator opts in; anything else means DB-IP."""
    value = os.environ.get("SB_GEOIP_PROVIDER", "").strip().lower()
    return IP2LOCATION if value == IP2LOCATION else "dbip"


def _ip2location_token() -> str:
    return os.environ.get("SB_IP2LOCATION_TOKEN", "").strip()


def _scrub(text: str) -> str:
    """Keep the download token out of logs and error messages."""
    token = _ip2location_token()
    return text.replace(token, "***") if token else text


def _this_release(now: datetime | None = None) -> str:
    """The IP2Location LITE release a date falls in: the 1st or the 15th of the month."""
    now = now or datetime.now(timezone.utc)
    return now.strftime("%Y-%m-") + ("15" if now.day >= 15 else "01")


def _this_month(now: datetime | None = None) -> str:
    return (now or datetime.now(timezone.utc)).strftime("%Y-%m")


def _previous_month(month: str) -> str:
    year, mon = (int(x) for x in month.split("-"))
    return f"{year - 1}-12" if mon == 1 else f"{year}-{mon - 1:02d}"


def _files_on_disk(kind: str) -> list[tuple[str, Path]]:
    """(version, path) for each stored file of this kind from the selected provider, newest first."""
    folder = _data_dir()
    if not folder.is_dir():
        return []
    if provider() == IP2LOCATION:
        pattern, name = _IP2LOCATION_FILE_RE, IP2LOCATION_FILE_KINDS[kind]
    else:
        pattern, name = _FILE_RE, kind
    found = []
    for path in folder.iterdir():
        m = pattern.match(path.name)
        if m and m.group(1) == name:
            found.append((m.group(2), path))
    return sorted(found, reverse=True)


def _open_reader(path: Path) -> Any:
    import maxminddb

    return maxminddb.open_database(str(path))


def _check_reader(kind: str, reader: Any) -> None:
    """Refuse a file that is not the expected database or cannot answer a lookup."""
    db_type = str(getattr(reader.metadata(), "database_type", "") or "").lower()
    wanted = "city" if kind == "city" else "asn"
    if wanted not in db_type:
        raise ValueError(f"unexpected database type {db_type!r}")
    if not reader.get(_PROBE_IP):
        raise ValueError(f"no answer for {_PROBE_IP}")


def _load_newest(kind: str) -> None:
    """Open the newest stored file of this kind and drop any older ones."""
    files = _files_on_disk(kind)
    if not files:
        return
    month, path = files[0]
    key = (provider(), kind)
    with _lock:
        current = _readers.get(key)
        if current and current[0] == month:
            return
    reader = _open_reader(path)
    with _lock:
        old = _readers.get(key)
        _readers[key] = (month, reader)
        if old:
            try:
                old[1].close()
            except Exception:
                pass
    for _old_month, old_path in files[1:]:
        try:
            old_path.unlink()
        except OSError as exc:  # still open elsewhere on Windows; the next check retries
            logger.debug("geoip: could not remove %s: %s", old_path.name, exc)


def _download(kind: str, month: str) -> bool:
    """Fetch one month's file, check it, and store it. False when DB-IP has not published it."""
    import requests

    from services.network_utils import outbound_user_agent

    folder = _data_dir()
    folder.mkdir(parents=True, exist_ok=True)
    url = DOWNLOAD_URL.format(kind=kind, month=month)
    final = folder / f"dbip-{kind}-lite-{month}.mmdb"
    tmp_gz = folder / f".{final.name}.gz.part"
    tmp_db = folder / f".{final.name}.part"
    try:
        with requests.get(
            url,
            stream=True,
            timeout=(15, 120),
            allow_redirects=False,
            headers={"User-Agent": outbound_user_agent("geoip-database")},
        ) as resp:
            if resp.status_code == 404:
                return False
            if resp.status_code != 200:
                raise RuntimeError(f"DB-IP HTTP {resp.status_code}")
            size = 0
            with open(tmp_gz, "wb") as out:
                for chunk in resp.iter_content(chunk_size=1024 * 1024):
                    size += len(chunk)
                    if size > MAX_COMPRESSED_BYTES:
                        raise RuntimeError("download larger than expected")
                    out.write(chunk)
        size = 0
        with gzip.open(tmp_gz, "rb") as src, open(tmp_db, "wb") as out:
            while True:
                block = src.read(1024 * 1024)
                if not block:
                    break
                size += len(block)
                if size > MAX_UNPACKED_BYTES:
                    raise RuntimeError("unpacked file larger than expected")
                out.write(block)
        reader = _open_reader(tmp_db)
        try:
            _check_reader(kind, reader)
        finally:
            reader.close()
        os.replace(tmp_db, final)
        logger.info("geoip: stored %s (%.0f MB)", final.name, final.stat().st_size / 1e6)
        return True
    finally:
        for tmp in (tmp_gz, tmp_db):
            try:
                tmp.unlink()
            except OSError:
                pass


def _download_ip2location(kind: str, release: str) -> str:
    """Fetch the current IP2Location LITE file with the download token, check it, and store it.

    ``release`` is the release window at download time (the 1st or 15th, YYYY-MM-DD), and
    the file is named for it. The zip entry's own timestamp is not used: a file built a
    little before the 1st or 15th would be named for the previous release, and the daily
    check would then download it again every day. The token is never logged.
    """
    import zipfile

    import requests

    from services.network_utils import outbound_user_agent

    token = _ip2location_token()
    if not token:
        raise RuntimeError("SB_IP2LOCATION_TOKEN is not set")
    folder = _data_dir()
    folder.mkdir(parents=True, exist_ok=True)
    stem = f"ip2location-lite-{IP2LOCATION_FILE_KINDS[kind]}"
    tmp_zip = folder / f".{stem}.zip.part"
    tmp_db = folder / f".{stem}.mmdb.part"
    headers = {"User-Agent": outbound_user_agent("geoip-database")}
    try:
        try:
            resp = requests.get(
                IP2LOCATION_DOWNLOAD_URL,
                params={"token": token, "file": IP2LOCATION_CODES[kind]},
                stream=True,
                timeout=(15, 120),
                allow_redirects=False,
                headers=headers,
            )
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("Location", "")
                resp.close()
                target = urlsplit(location)
                if target.scheme != "https" or not (target.hostname or "").endswith(_IP2LOCATION_REDIRECT_HOST):
                    raise RuntimeError("IP2Location redirected to an unexpected host")
                resp = requests.get(location, stream=True, timeout=(15, 120), allow_redirects=False, headers=headers)
            with resp:
                if resp.status_code != 200:
                    raise RuntimeError(f"IP2Location HTTP {resp.status_code}")
                size = 0
                with open(tmp_zip, "wb") as out:
                    for chunk in resp.iter_content(chunk_size=1024 * 1024):
                        size += len(chunk)
                        if size > MAX_COMPRESSED_BYTES:
                            raise RuntimeError("download larger than expected")
                        out.write(chunk)
        except requests.RequestException as exc:
            # The exception text carries the request URL, and with it the token.
            raise RuntimeError(f"IP2Location download failed ({type(exc).__name__})") from None
        if not zipfile.is_zipfile(tmp_zip):
            # A wrong token or a used-up download quota answers with a short text, not a file.
            answer = tmp_zip.read_bytes()[:80].decode("utf-8", "replace").strip()
            raise RuntimeError(f"IP2Location refused the download: {_scrub(answer) or 'empty answer'}")
        with zipfile.ZipFile(tmp_zip) as archive:
            member = next((i for i in archive.infolist() if i.filename.lower().endswith(".mmdb")), None)
            if member is None:
                raise RuntimeError("no MMDB file in the IP2Location download")
            size = 0
            with archive.open(member) as src, open(tmp_db, "wb") as out:
                while True:
                    block = src.read(1024 * 1024)
                    if not block:
                        break
                    size += len(block)
                    if size > MAX_UNPACKED_BYTES:
                        raise RuntimeError("unpacked file larger than expected")
                    out.write(block)
        reader = _open_reader(tmp_db)
        try:
            _check_reader(kind, reader)
        finally:
            reader.close()
        final = folder / f"{stem}-{release}.mmdb"
        if not final.exists():  # same window downloaded again (for example after the other file was removed)
            os.replace(tmp_db, final)
            logger.info("geoip: stored %s (%.0f MB)", final.name, final.stat().st_size / 1e6)
        return release
    finally:
        for tmp in (tmp_zip, tmp_db):
            try:
                tmp.unlink()
            except OSError:
                pass


def update_databases(now: datetime | None = None, *, only_existing: bool = False) -> dict[str, Any]:
    """Make sure this month's files are stored and loaded.

    Makes no network request when this month's files are already on disk. With
    ``only_existing`` (the daily check), kinds that were never downloaded are
    left alone, so installs that never use IP lookups never download anything.
    """
    global _last_error
    if not _update_lock.acquire(blocking=False):
        return {"ok": True, "skipped": "update already running"}
    try:
        ip2location = provider() == IP2LOCATION
        month = _this_release(now) if ip2location else _this_month(now)
        result: dict[str, Any] = {"ok": True}
        for kind in KINDS:
            files = _files_on_disk(kind)
            if files and files[0][0] >= month:
                result[kind] = files[0][0]
                continue
            if (
                (only_existing and not files)
                or not auto_update_enabled()
                or (ip2location and not _ip2location_token())
            ):
                result[kind] = files[0][0] if files else None
                continue
            try:
                if ip2location:
                    result[kind] = _download_ip2location(kind, month)
                    continue
                stored = month if _download(kind, month) else None
                if stored is None and not files:
                    # Early on the 1st the new file may not be out yet; last month's will do.
                    earlier = _previous_month(month)
                    stored = earlier if _download(kind, earlier) else None
                result[kind] = stored or (files[0][0] if files else None)
            except Exception as exc:
                _last_error = _scrub(f"{kind}: {exc}")
                logger.warning("geoip: %s download failed: %s", kind, _last_error)
                result["ok"] = False
                result[kind] = files[0][0] if files else None
        for kind in KINDS:
            try:
                _load_newest(kind)
            except Exception as exc:
                _last_error = f"{kind}: {exc}"
                logger.warning("geoip: could not open the %s database: %s", kind, exc)
                result["ok"] = False
        if result["ok"]:
            _last_error = None
        return result
    finally:
        _update_lock.release()


def daily_check() -> dict[str, Any]:
    """Scheduled job: refresh files that were already downloaded."""
    return update_databases(only_existing=True)


def _start_background_update() -> None:
    if not auto_update_enabled() or _update_lock.locked():
        return
    if provider() == IP2LOCATION and not _ip2location_token():
        return
    threading.Thread(target=update_databases, name="geoip-download", daemon=True).start()


def status() -> dict[str, Any]:
    selected = provider()
    with _lock:
        loaded = {kind: entry[0] for (name, kind), entry in _readers.items() if name == selected}
    return {
        "provider": selected,
        "ready": "city" in loaded,
        "city": loaded.get("city"),
        "asn": loaded.get("asn"),
        "downloading": _update_lock.locked(),
        "auto_update": auto_update_enabled(),
        "last_error": _last_error,
    }


def unavailable_reason() -> str:
    if provider() == IP2LOCATION:
        if _update_lock.locked():
            return "The IP2Location LITE database is downloading (one time, about 50 MB). Try again in a minute."
        missing = (
            "IP2Location LITE is selected (SB_GEOIP_PROVIDER=ip2location) but its database files are missing, "
            "so no location is shown. DB-IP is not used instead."
        )
        if not auto_update_enabled():
            return (
                f"{missing} SB_GEOIP_AUTO_UPDATE is off: place ip2location-lite-db11-YYYY-MM-DD.mmdb and "
                "ip2location-lite-asn-YYYY-MM-DD.mmdb in the geoip data folder."
            )
        if not _ip2location_token():
            return f"{missing} Set SB_IP2LOCATION_TOKEN (free account) to download them."
        if _last_error:
            return f"{missing} The download failed ({_last_error})."
        return "The IP2Location LITE database is not available yet."
    if _update_lock.locked():
        return "The offline IP database is downloading (one time, about 65 MB). Try again in a minute."
    if not auto_update_enabled():
        return "No offline IP database found and SB_GEOIP_AUTO_UPDATE is off."
    if _last_error:
        return f"The offline IP database could not be downloaded ({_last_error})."
    return "The offline IP database is not available yet."


def _reader_for(kind: str) -> Any | None:
    key = (provider(), kind)
    with _lock:
        entry = _readers.get(key)
    if entry:
        return entry[1]
    try:
        _load_newest(kind)
    except Exception as exc:
        logger.warning("geoip: could not open the %s database: %s", kind, exc)
    with _lock:
        entry = _readers.get(key)
    return entry[1] if entry else None


def _name(record: dict[str, Any] | None) -> str | None:
    names = (record or {}).get("names") or {}
    return names.get("en") or next(iter(names.values()), None)


def lookup(ip: str) -> dict[str, Any] | None:
    """Location and network for an IP, or None when the database is not ready.

    The first call on a new install starts the one-time download in the
    background and returns None; use ``unavailable_reason()`` to tell the user.
    Only the selected provider's files are read.
    """
    selected = provider()
    if _reader_for("city") is None:
        _start_background_update()
        return None
    _reader_for("asn")
    with _lock:  # readers are only closed under this lock, so they stay open here
        month, city_reader = _readers[(selected, "city")]
        asn_reader = _readers.get((selected, "asn"), (None, None))[1]
        city = city_reader.get(ip) or {}
        asn = (asn_reader.get(ip) if asn_reader else None) or {}
    subdivisions = city.get("subdivisions") or []
    location = city.get("location") or {}
    country = city.get("country") or {}
    as_number = asn.get("autonomous_system_number")
    if selected == IP2LOCATION:
        label, attribution, attribution_url = (
            IP2LOCATION_SOURCE_LABEL,
            IP2LOCATION_ATTRIBUTION,
            IP2LOCATION_ATTRIBUTION_URL,
        )
    else:
        label, attribution, attribution_url = SOURCE_LABEL, ATTRIBUTION, ATTRIBUTION_URL
    return {
        "found": bool(city or asn),
        "continent": _name(city.get("continent")),
        "country": _name(country),
        "country_code": country.get("iso_code"),
        "region": _name(subdivisions[0]) if subdivisions else None,
        "city": _name(city.get("city")),
        "lat": location.get("latitude"),
        "lon": location.get("longitude"),
        "time_zone": location.get("time_zone"),
        "as_number": f"AS{as_number}" if as_number else None,
        "as_name": asn.get("autonomous_system_organization"),
        "source": f"{label}, {month}" if month else label,
        "attribution": attribution,
        "attribution_url": attribution_url,
    }


def _reset_for_tests() -> None:
    global _last_error
    with _lock:
        for _month, reader in _readers.values():
            try:
                reader.close()
            except Exception:
                pass
        _readers.clear()
    _last_error = None

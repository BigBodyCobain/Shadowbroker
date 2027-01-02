"""
API Settings management — serves the API key registry and allows updates.
Keys are stored in the backend .env file and loaded via python-dotenv.
"""

import os
import re
import tempfile
import threading
from pathlib import Path

# Path to the backend .env file
ENV_PATH = Path(__file__).parent.parent / ".env"
# Path to the example template that ships with the repo
ENV_EXAMPLE_PATH = Path(__file__).parent.parent.parent / ".env.example"
DATA_DIR = Path(os.environ.get("SB_DATA_DIR", str(Path(__file__).parent.parent / "data")))
if not DATA_DIR.is_absolute():
    DATA_DIR = Path(__file__).parent.parent / DATA_DIR
OPERATOR_KEYS_ENV_PATH = Path(
    os.environ.get("SHADOWBROKER_OPERATOR_KEYS_ENV", str(DATA_DIR / "operator_api_keys.env"))
)
OPENCLAW_ENV_PATH = Path(
    os.environ.get("SHADOWBROKER_OPENCLAW_ENV", str(DATA_DIR / "openclaw.env"))
)
OPENCLAW_PERSISTED_KEYS = frozenset({"OPENCLAW_HMAC_SECRET", "OPENCLAW_ACCESS_TIER"})
_ENV_KEY_RE = re.compile(r"^[A-Z][A-Z0-9_]*$")

# ---------------------------------------------------------------------------
# API Registry — every external service the dashboard depends on
# ---------------------------------------------------------------------------
API_REGISTRY = [
    {
        "id": "opensky_client_id",
        "env_key": "OPENSKY_CLIENT_ID",
        "name": "OpenSky Network — Client ID",
        "description": "OAuth2 client ID for the OpenSky Network API. Provides global flight state vectors with 400 requests/day.",
        "category": "Aviation",
        "url": "https://opensky-network.org/",
        "required": True,
    },
    {
        "id": "opensky_client_secret",
        "env_key": "OPENSKY_CLIENT_SECRET",
        "name": "OpenSky Network — Client Secret",
        "description": "OAuth2 client secret paired with the Client ID above. Used for authenticated token refresh.",
        "category": "Aviation",
        "url": "https://opensky-network.org/",
        "required": True,
    },
    {
        "id": "ais_api_key",
        "env_key": "AIS_API_KEY",
        "name": "AIS Stream",
        "description": "WebSocket API key for real-time Automatic Identification System (AIS) vessel tracking data worldwide.",
        "category": "Maritime",
        "url": "https://aisstream.io/",
        "required": True,
    },
    {
        "id": "aishub_username",
        "env_key": "AISHUB_USERNAME",
        "name": "AISHub Username (backup)",
        "description": "Free AISHub account username used as a slow REST backup when AISStream is silent or offline. Does not replace live AIS — polls about every 20 minutes into the same ships layer. Register at aishub.net/api.",
        "category": "Maritime",
        "url": "https://www.aishub.net/api",
        "required": False,
    },
    {
        "id": "gfw_api_token",
        "env_key": "GFW_API_TOKEN",
        "name": "Global Fishing Watch",
        "description": "Bearer token for Global Fishing Watch fishing-vessel activity events (Fishing Activity map layer). Free registration at globalfishingwatch.org.",
        "category": "Maritime",
        "url": "https://globalfishingwatch.org/our-apis/",
        "required": False,
    },
    {
        "id": "adsb_lol",
        "env_key": "ADSB_LOL_API_KEY",
        "name": "adsb.lol (Optional API Key)",
        "description": "Community-maintained ADS-B flight tracking API (ODbL 1.0). Works keyless within free limits; optional feeder/sponsor key raises regional & military limits. Feed or sign up at api.adsb.lol.",
        "category": "Aviation",
        "url": "https://api.adsb.lol/",
        "required": False,
    },
    {
        "id": "adsb_fi",
        "env_key": None,
        "name": "adsb.fi (Remote & Island Gap-Fill)",
        "description": "Community ADS-B network polled serially across 22 remote Africa, Eurasia, and oceanic-island hotspots (Azores, Reykjavik, Bermuda, Hawaii, Guam, Fiji, etc.) on a 30-minute cache interval. No sign-up or key required.",
        "category": "Aviation",
        "url": "https://adsb.fi/",
        "required": False,
    },
    {
        "id": "avioadsb_api_key",
        "env_key": "AVIOADSB_API_KEY",
        "name": "AvioADSB — Oceanic ADS-C (Optional Key)",
        "description": "Real-time oceanic & remote ADS-C satellite/HFDL position reports (CC BY-NC 4.0, non-commercial). Works out-of-the-box keyless at 1 req / 18 min (<=80/day, under the 100/day anonymous cap). Feed ADS-C/HFDL or request a free contributor key at avioadsb.org to upgrade to 5-min cadence (<=10,000/mo, 500 aircraft/call).",
        "category": "Aviation",
        "url": "https://avioadsb.org/",
        "required": False,
    },
    {
        "id": "airplanes_live_api_key",
        "env_key": "AIRPLANES_LIVE_API_KEY",
        "name": "Airplanes.live — Optional API Key",
        "description": "Optional supplemental military & remote-region ADS-B feed. Skipped automatically when unset to avoid 403 errors. Sign up for a feeder or API plan key at airplanes.live/api-plans to enable.",
        "category": "Aviation",
        "url": "https://airplanes.live/api-plans/",
        "required": False,
    },
    {
        "id": "swim_jms_url",
        "env_key": "SWIM_JMS_URL",
        "name": "FAA SWIM TFMS — JMS Connection URL (Oceanic)",
        "description": "Free official FAA SWIM Cloud Distribution Service (SCDS, non-operational) live Atlantic, Pacific, Arctic/Alaska & US oceanic flight tracks via Solace TLS (tcps://<host>:55443). Sign up free at portal.swim.faa.gov → Create New Subscription → TFMS → TFMData Flight (Track Information) → open Connection Details. Stored write-only; create a separate free TFMS subscription if running two ShadowBroker instances at once (SCDS queues are exclusive).",
        "category": "Aviation",
        "url": "https://portal.swim.faa.gov/",
        "required": False,
    },
    {
        "id": "swim_message_vpn",
        "env_key": "SWIM_MESSAGE_VPN",
        "name": "FAA SWIM TFMS — Message VPN",
        "description": "Solace Message VPN name from your FAA SWIFT Portal TFMS subscription Connection Details (typically 'TFMS'). Stored write-only.",
        "category": "Aviation",
        "url": "https://portal.swim.faa.gov/",
        "required": False,
    },
    {
        "id": "swim_queue_name",
        "env_key": "SWIM_QUEUE_NAME",
        "name": "FAA SWIM TFMS — Queue Name",
        "description": "Provisioned Solace durable queue name assigned to your FAA SWIFT Portal TFMS subscription. Stored write-only and never exposed.",
        "category": "Aviation",
        "url": "https://portal.swim.faa.gov/",
        "required": False,
    },
    {
        "id": "swim_username",
        "env_key": "SWIM_USERNAME",
        "name": "FAA SWIM TFMS — Client Username",
        "description": "Auto-generated Solace JMS Client Username from your FAA SWIFT Portal TFMS subscription Connection Details. Stored write-only.",
        "category": "Aviation",
        "url": "https://portal.swim.faa.gov/",
        "required": False,
    },
    {
        "id": "swim_password",
        "env_key": "SWIM_PASSWORD",
        "name": "FAA SWIM TFMS — Client Password",
        "description": "Auto-generated Solace JMS Client Password from your FAA SWIFT Portal TFMS subscription Connection Details. Stored write-only, masked, and redacted from all logs.",
        "category": "Aviation",
        "url": "https://portal.swim.faa.gov/",
        "required": False,
    },
    {
        "id": "usgs_earthquakes",
        "env_key": None,
        "name": "USGS Earthquake Hazards",
        "description": "Real-time earthquake data feed from the United States Geological Survey. No key required.",
        "category": "Geophysical",
        "url": "https://earthquake.usgs.gov/",
        "required": False,
    },
    {
        "id": "firms_map_key",
        "env_key": "FIRMS_MAP_KEY",
        "name": "NASA FIRMS — MAP Key (optional)",
        "description": "Free key from NASA that adds live fires in the Middle East, Ukraine, Taiwan and Cuba, about half an hour after a weather satellite sees them. Without it, fires come from satellites that pass a few times a day and can be many hours old.",
        "category": "Geophysical",
        "url": "https://firms.modaps.eosdis.nasa.gov/api/area/",
        "required": False,
    },
    {
        "id": "airframes_api_key",
        "env_key": "AIRFRAMES_API_KEY",
        "name": "Airframes.io — API Key",
        "description": "ACARS/VDL/HFDL/SATCOM datalink for plane dossiers and oceanic/remote position enrichment. Bulk-ingested evenly within a 450 req/day safe-zone budget (~1 call / 192s, respecting server quota headers) and extracts oceanic positions with zero extra API calls. Get a key at app.airframes.io → Dashboard → API Key.",
        "category": "Aviation",
        "url": "https://app.airframes.io/user/dashboard",
        "required": False,
    },
    {
        "id": "celestrak",
        "env_key": None,
        "name": "CelesTrak (NORAD TLEs)",
        "description": "Satellite orbital element data from CelesTrak. Provides TLE sets for 2,000+ active satellites. No key required.",
        "category": "Space",
        "url": "https://celestrak.org/",
        "required": False,
    },
    {
        "id": "gdelt",
        "env_key": None,
        "name": "GDELT Project",
        "description": "Global Database of Events, Language, and Tone. Monitors news media for geopolitical events worldwide. No key required.",
        "category": "Intelligence",
        "url": "https://www.gdeltproject.org/",
        "required": False,
    },
    {
        "id": "nominatim",
        "env_key": None,
        "name": "Nominatim (OpenStreetMap)",
        "description": "Reverse geocoding service. Converts lat/lng coordinates to human-readable location names. No key required.",
        "category": "Geolocation",
        "url": "https://nominatim.openstreetmap.org/",
        "required": False,
    },
    {
        "id": "rainviewer",
        "env_key": None,
        "name": "RainViewer",
        "description": "Weather radar tile overlay. Provides global precipitation data as map tiles. No key required.",
        "category": "Weather",
        "url": "https://www.rainviewer.com/",
        "required": False,
    },
    {
        "id": "rss_feeds",
        "env_key": None,
        "name": "RSS News Feeds",
        "description": "Aggregates from NPR, BBC, Al Jazeera, NYT, Reuters, and AP for global news coverage. No key required.",
        "category": "Intelligence",
        "url": None,
        "required": False,
    },
    {
        "id": "xquik_api_key",
        "env_key": "XQUIK_API_KEY",
        "name": "Xquik — API Key",
        "description": "Server-side key for opt-in X post search in the shared news and threat feed.",
        "category": "Intelligence",
        "url": "https://docs.xquik.com/",
        "required": False,
    },
    {
        "id": "yfinance",
        "env_key": None,
        "name": "Yahoo Finance (yfinance)",
        "description": "Defense sector stock tickers and commodity prices. Uses the yfinance Python library. No key required.",
        "category": "Markets",
        "url": "https://finance.yahoo.com/",
        "required": False,
    },
    {
        "id": "openmhz",
        "env_key": None,
        "name": "OpenMHz",
        "description": "Public radio scanner feeds for SIGINT interception. Streams police/fire/EMS radio traffic. No key required.",
        "category": "SIGINT",
        "url": "https://openmhz.com/",
        "required": False,
    },
    {
        "id": "shodan_api_key",
        "env_key": "SHODAN_API_KEY",
        "name": "Shodan — Operator API Key",
        "description": "Paid Shodan API key for local operator-driven searches and temporary map overlays. Results are attributed to Shodan and are not merged into ShadowBroker core feeds.",
        "category": "Reconnaissance",
        "url": "https://account.shodan.io/billing",
        "required": False,
    },
    {
        "id": "vpndetection_api_key",
        "env_key": "VPNDETECTION_API_KEY",
        "name": "VPNDetection — API Key",
        "description": "Optional key for the opt-in VPN, Tor and relay flags in the recon IP dossier (VPNDETECTION_ENABLED). The flags work without one.",
        "category": "Reconnaissance",
        "url": "https://vpndetection.io/",
        "required": False,
    },
    {
        "id": "finnhub_api_key",
        "env_key": "FINNHUB_API_KEY",
        "name": "Finnhub — API Key",
        "description": "Free market data API. Defense stock quotes, congressional trading disclosures, and insider transactions. 60 calls/min free tier.",
        "category": "Financial",
        "url": "https://finnhub.io/register",
        "required": False,
    },
    # Issue #298 (tg12): Sentinel Hub / Copernicus Data Space Ecosystem
    # credentials were previously held in browser localStorage / sessionStorage
    # by the Settings panel. Moved server-side to the same .env-backed
    # store every other third-party API key lives in. The Sentinel proxy
    # routes (POST /api/sentinel/token, /tile) now fall back to these
    # env values when the request body omits credentials — see
    # backend/routers/tools.py for the resolution order.
    {
        "id": "sentinel_client_id",
        "env_key": "SENTINEL_CLIENT_ID",
        "name": "Sentinel Hub / Copernicus — Client ID",
        "description": "OAuth2 client ID for Copernicus Data Space Ecosystem (CDSE). Required for the Sentinel-2 imagery overlay and the right-click Sentinel-2 Intel Card. Sign in at dataspace.copernicus.eu and create OAuth credentials.",
        "category": "Imagery",
        "url": "https://dataspace.copernicus.eu/",
        "required": False,
    },
    {
        "id": "sentinel_client_secret",
        "env_key": "SENTINEL_CLIENT_SECRET",
        "name": "Sentinel Hub / Copernicus — Client Secret",
        "description": "OAuth2 client secret paired with the Client ID above. Used by the backend to mint short-lived access tokens against the CDSE identity provider. Stored in the backend .env; never sent to the browser.",
        "category": "Imagery",
        "url": "https://dataspace.copernicus.eu/",
        "required": False,
    },
    # AI Voice Agent — provider keys are brokered server-side only: the browser
    # never holds a provider key and never dials a third-party host
    # (docs/OUTBOUND_DATA.md). Values are disclosed as is_set booleans only.
    {
        "id": "voice_openai_api_key",
        "env_key": "VOICE_OPENAI_API_KEY",
        "name": "Voice Agent — OpenAI API Key",
        "description": "Server-side key for the operator-configured OpenAI realtime voice endpoint. Used only by the backend voice broker when the voice agent is explicitly enabled; operator speech is sent to the configured endpoint (docs/OUTBOUND_DATA.md).",
        "category": "Voice",
        "url": "https://platform.openai.com/api-keys",
        "required": False,
    },
    {
        "id": "voice_gemini_api_key",
        "env_key": "VOICE_GEMINI_API_KEY",
        "name": "Voice Agent — Gemini Live API Key",
        "description": "Server-side Google Gemini API key for the Gemini Live realtime voice provider. Used only by the backend voice broker when the voice agent is explicitly enabled; operator speech is sent to Google's Live API (Google's free tier may use uploaded audio for product improvement; paid tiers do not — docs/OUTBOUND_DATA.md). Values are disclosed as is_set booleans only.",
        "category": "Voice",
        "url": "https://aistudio.google.com/apikey",
        "required": False,
    },
    {
        "id": "voice_anthropic_api_key",
        "env_key": "VOICE_ANTHROPIC_API_KEY",
        "name": "Voice Agent — Anthropic API Key",
        "description": "Server-side Anthropic API key for the voice agent's Claude TEXT leg. Anthropic has no realtime speech API — this enables the typed console and HUD briefs only; the microphone/realtime path stays closed. Used only by the backend voice broker when the voice agent is explicitly enabled (docs/OUTBOUND_DATA.md). Values are disclosed as is_set booleans only.",
        "category": "Voice",
        "url": "https://console.anthropic.com/settings/keys",
        "required": False,
    },
    {
        "id": "voice_compat_api_key",
        "env_key": "VOICE_COMPAT_API_KEY",
        "name": "Voice Agent — Compatible Gateway API Key",
        "description": "Server-side key for an OpenAI-compatible gateway (e.g. a local Ollama/LM Studio proxy or internal gateway) used by the voice agent. Optional for local endpoints that need no auth.",
        "category": "Voice",
        "url": None,
        "required": False,
    },
    {
        "id": "voice_unsloth_api_key",
        "env_key": "VOICE_UNSLOTH_API_KEY",
        "name": "AI Console — Unsloth API Key",
        "description": "Server-side key for the Unsloth OpenAI-compatible API (Unsloth Studio or api.unsloth.ai) used by the AI console and missions. Required: the Unsloth endpoint authenticates every call.",
        "category": "Voice",
        "url": None,
        "required": False,
    },
    {
        "id": "voice_xai_api_key",
        "env_key": "VOICE_XAI_API_KEY",
        "name": "AI Console — xAI API Key",
        "description": "Server-side xAI credential for Grok text commands. Never returned to the browser.",
        "category": "Voice",
        "url": "https://console.x.ai/",
        "required": False,
    },
    {
        "id": "voice_stt_api_key",
        "env_key": "VOICE_STT_API_KEY",
        "name": "AI Console — Speech Input API Key",
        "description": "Server-side credential for the explicitly selected speech-to-text API. Optional for a local speech server.",
        "category": "Voice",
        "url": None,
        "required": False,
    },
    {
        "id": "voice_openrouter_api_key",
        "env_key": "VOICE_OPENROUTER_API_KEY",
        "name": "AI Console — OpenRouter API Key",
        "description": "Server-side OpenRouter credential, including hosted Meta/Llama models. Never returned to the browser.",
        "category": "Voice",
        "url": "https://openrouter.ai/settings/keys",
        "required": False,
    },
    {
        "id": "carto_api_key",
        "env_key": "CARTO_API_KEY",
        "name": "CARTO Basemaps",
        "description": "Optional CARTO raster-basemap override. ShadowBroker defaults to the keyless OpenFreeMap dark/light styles when this is unset. When configured, the browser receives this key from GET /api/basemap-config and sends it to CARTO on tile requests.",
        "category": "Imagery",
        "url": "https://carto.com/basemaps/apikey",
        "required": False,
    },
]

# Voice-agent behavioral settings (two-step opt-in switches and provider
# coordinates) deliberately do NOT get API_REGISTRY rows: the keys panel
# renders registry rows as credential slots ("CONFIGURED / NOT CONFIGURED"
# badge for a secret), which would misrepresent consent toggles and base URLs
# as API keys. They ride ALLOWED_ENV_KEYS via this explicit frozenset union
# instead — that is what makes them persistable through _write_env_values and
# loadable by load_persisted_api_keys_into_environ, under the standing rule
# that real process environment variables always win over persisted file rows
# (the loader only fills unset/empty vars).
VOICE_PERSISTED_SETTING_ENV_KEYS = frozenset({
    "VOICE_STT_PROVIDER",
    "VOICE_STT_MODEL",
    "VOICE_STT_BASE_URL",
    "VOICE_PROVIDER",
    "VOICE_API_PROVIDER",
    "VOICE_API_STYLE",
    "VOICE_AGENT_OUTBOUND_ENABLE",
    "VOICE_AGENT_OUTBOUND_ACKNOWLEDGE",
    "VOICE_CHAT_MODEL",
    "VOICE_GEMINI_MODEL",
    "VOICE_MODEL_STANDARD",
    "VOICE_LOCAL_TTS_ENABLE",
    "VOICE_COMPAT_BASE_URL",
    "VOICE_UNSLOTH_BASE_URL",
})

ALLOWED_ENV_KEYS = {
    str(api["env_key"])
    for api in API_REGISTRY
    if api.get("env_key")
} | VOICE_PERSISTED_SETTING_ENV_KEYS

# Not an API key, but persisted in operator_api_keys.env so it survives
# container recreation: pinned layers guard (see routers/data.py).
ALLOWED_ENV_KEYS.add("SB_PIN_LAYERS")


def _parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return values
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not _ENV_KEY_RE.match(key):
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        values[key] = value
    return values


def _quote_env_value(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def _atomic_replace_env_file(path: Path, lines: list[str]) -> None:
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f"{path.name}.tmp.", text=True)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write("\n".join(lines).rstrip() + "\n")
        if os.name != "nt":
            os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, path)
        if os.name != "nt":
            os.chmod(path, 0o600)
    finally:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass


def _write_env_values(path: Path, updates: dict[str, str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    seen: set[str] = set()
    next_lines: list[str] = []
    for raw_line in lines:
        stripped = raw_line.strip()
        if "=" not in stripped or stripped.startswith("#"):
            next_lines.append(raw_line)
            continue
        key = stripped.split("=", 1)[0].strip()
        if key in updates:
            next_lines.append(f"{key}={_quote_env_value(updates[key])}")
            seen.add(key)
        else:
            next_lines.append(raw_line)
    for key, value in updates.items():
        if key not in seen:
            next_lines.append(f"{key}={_quote_env_value(value)}")

    # Upsert semantics: an existing row for a key is REPLACED in place (the
    # loop above rewrites it and marks it seen) — saving a new key over an old
    # one therefore replaces the stored value instead of appending a duplicate.
    _atomic_replace_env_file(path, next_lines)


def _remove_env_values(path: Path, keys: set[str]) -> None:
    """Drop every matching ``KEY=...`` row from the env file (upsert's inverse).

    Idempotent: removing keys that are absent succeeds without touching the
    file. Comments, blank lines, and unrelated rows are preserved verbatim.
    """
    key_set = {str(k).strip().upper() for k in keys if str(k or "").strip()}
    if not path.exists() or not key_set:
        return
    kept: list[str] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        stripped = raw_line.strip()
        if (
            "=" in stripped
            and not stripped.startswith("#")
            and stripped.split("=", 1)[0].strip() in key_set
        ):
            continue
        kept.append(raw_line)
    _atomic_replace_env_file(path, kept)


def load_persisted_api_keys_into_environ() -> None:
    """Load persisted operator API keys if no process env value exists."""
    for key, value in _parse_env_file(OPERATOR_KEYS_ENV_PATH).items():
        if key in ALLOWED_ENV_KEYS and value and not os.environ.get(key):
            os.environ[key] = value


def load_persisted_openclaw_into_environ() -> None:
    """Load OpenClaw secrets from the data volume when env is unset/empty.

    Docker Compose often injects ``OPENCLAW_HMAC_SECRET=`` as an empty string,
    which blocks pydantic from reading backend/.env. Persisting bootstrap output
    under ``data/openclaw.env`` (on the backend_data volume) keeps remote HMAC
    working across container restarts (#424).
    """
    persisted = _parse_env_file(OPENCLAW_ENV_PATH)
    if not persisted.get("OPENCLAW_HMAC_SECRET"):
        # One-time migration from legacy backend/.env writes inside the image.
        persisted = {**_parse_env_file(ENV_PATH), **persisted}

    for key, value in persisted.items():
        if key not in OPENCLAW_PERSISTED_KEYS:
            continue
        cleaned = str(value or "").strip()
        if cleaned and not str(os.environ.get(key, "")).strip():
            os.environ[key] = cleaned


def persist_openclaw_env_value(key: str, value: str) -> None:
    """Persist OpenClaw runtime settings to the data volume."""
    if key not in OPENCLAW_PERSISTED_KEYS:
        return
    _write_env_values(OPENCLAW_ENV_PATH, {key: value})


def get_env_path_info() -> dict:
    """Return absolute paths for the backend .env and .env.example template.

    Surfaced to the frontend so the API Keys settings panel can tell users
    exactly where to put their keys when in-app editing fails (admin-not-set,
    file permissions, read-only filesystem, etc.).
    """
    env_path = ENV_PATH.resolve()
    example_path = ENV_EXAMPLE_PATH.resolve()
    return {
        "env_path": str(env_path),
        "env_path_exists": env_path.exists(),
        "env_path_writable": os.access(env_path.parent, os.W_OK)
            and (not env_path.exists() or os.access(env_path, os.W_OK)),
        "env_example_path": str(example_path),
        "env_example_path_exists": example_path.exists(),
        "operator_keys_env_path": str(OPERATOR_KEYS_ENV_PATH.resolve()),
        "operator_keys_env_path_exists": OPERATOR_KEYS_ENV_PATH.exists(),
        "operator_keys_env_path_writable": os.access(OPERATOR_KEYS_ENV_PATH.parent, os.W_OK)
            and (not OPERATOR_KEYS_ENV_PATH.exists() or os.access(OPERATOR_KEYS_ENV_PATH, os.W_OK)),
        "openclaw_env_path": str(OPENCLAW_ENV_PATH.resolve()),
        "openclaw_env_path_exists": OPENCLAW_ENV_PATH.exists(),
        "openclaw_env_path_writable": os.access(OPENCLAW_ENV_PATH.parent, os.W_OK)
            and (not OPENCLAW_ENV_PATH.exists() or os.access(OPENCLAW_ENV_PATH, os.W_OK)),
    }


def get_api_keys():
    """Return the API registry with a binary set/unset flag per key.

    Key values themselves are NEVER returned to the client — not even an
    obfuscated prefix. Users edit the .env file directly; the panel uses
    `is_set` to render a CONFIGURED / NOT CONFIGURED badge and the path
    info from `get_env_path_info()` to tell them where to put each key.
    """
    load_persisted_api_keys_into_environ()
    result = []
    for api in API_REGISTRY:
        entry = {
            "id": api["id"],
            "name": api["name"],
            "description": api["description"],
            "category": api["category"],
            "url": api["url"],
            "required": api["required"],
            "has_key": api["env_key"] is not None,
            "env_key": api["env_key"],
            "is_set": False,
        }
        if api["env_key"]:
            raw = os.environ.get(api["env_key"], "")
            entry["is_set"] = bool(raw)
        result.append(entry)
    return result


def get_basemap_config() -> dict:
    """Public config for the browser map: the CARTO key (or empty when unset)."""
    load_persisted_api_keys_into_environ()
    key = os.environ.get("CARTO_API_KEY", "").strip()
    return {"carto": {"configured": bool(key), "key": key}}


def save_api_keys(updates: dict[str, str]) -> dict:
    """Persist allowed API keys from a local operator request.

    Values are accepted write-only: the response includes only configured flags.
    """
    clean: dict[str, str] = {}
    for key, value in updates.items():
        env_key = str(key or "").strip().upper()
        if env_key not in ALLOWED_ENV_KEYS:
            continue
        clean_value = str(value or "").strip()
        if clean_value:
            clean[env_key] = clean_value
    if not clean:
        return {"ok": False, "detail": "No supported API keys were provided."}

    _write_env_values(OPERATOR_KEYS_ENV_PATH, clean)
    try:
        _write_env_values(ENV_PATH, clean)
    except OSError:
        # The persistent operator key file is the source of truth for Docker.
        pass
    for key, value in clean.items():
        os.environ[key] = value
    if "AIS_API_KEY" in clean:
        try:
            from services import ais_stream
            ais_stream.API_KEY = clean["AIS_API_KEY"]
        except Exception:
            pass
    if "OPENSKY_CLIENT_ID" in clean or "OPENSKY_CLIENT_SECRET" in clean:
        try:
            from services.fetchers import flights
            flights.opensky_client.client_id = os.environ.get("OPENSKY_CLIENT_ID", "")
            flights.opensky_client.client_secret = os.environ.get("OPENSKY_CLIENT_SECRET", "")
            flights.opensky_client.token = None
            flights.opensky_client.expires_at = 0
        except Exception:
            pass
    if any(k in clean for k in ("AVIOADSB_API_KEY", "AIRPLANES_LIVE_API_KEY", "ADSB_LOL_API_KEY")):
        try:
            from services.fetchers import flights, military
            flights.reset_flight_provider_backoffs()
            military.reset_military_provider_backoffs()
        except Exception:
            pass
    if "AIRFRAMES_API_KEY" in clean:
        try:
            from services.fetchers.airframes import reset_airframes_rate_limits, sync_airframes_messages

            reset_airframes_rate_limits()
            threading.Thread(
                target=lambda: sync_airframes_messages(force=True),
                daemon=True,
                name="airframes-initial-sync",
            ).start()
        except Exception:
            pass
    if any(
        k in clean
        for k in (
            "SWIM_JMS_URL",
            "SWIM_MESSAGE_VPN",
            "SWIM_QUEUE_NAME",
            "SWIM_USERNAME",
            "SWIM_PASSWORD",
        )
    ):
        try:
            from services.fetchers.swim_tfms import restart_swim_stream

            threading.Thread(
                target=restart_swim_stream,
                daemon=True,
                name="swim-tfms-restart",
            ).start()
        except Exception:
            pass

    try:
        from services.config import get_settings
        get_settings.cache_clear()
    except Exception:
        pass

    return {
        "ok": True,
        "updated": sorted(clean.keys()),
        "keys": get_api_keys(),
        "env": get_env_path_info(),
    }

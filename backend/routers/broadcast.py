"""Station and channel lists for the live TV and radio player windows."""

import logging

from fastapi import APIRouter, HTTPException, Query, Request

from limiter import limiter
from services.fetchers import broadcast

logger = logging.getLogger(__name__)
router = APIRouter()

_UPSTREAM_ERRORS = (ConnectionError, TimeoutError, OSError, ValueError, TypeError)


@router.get("/api/broadcast/tv")
@limiter.limit("30/minute")
def tv_guide(request: Request):
    """News channels grouped by country (iptv-org)."""
    try:
        return {"countries": broadcast.get_tv_guide()}
    except _UPSTREAM_ERRORS as exc:
        logger.warning("TV guide unavailable: %s", exc)
        raise HTTPException(status_code=502, detail="Channel list unavailable right now") from exc


@router.get("/api/broadcast/radio/countries")
@limiter.limit("30/minute")
def radio_countries(request: Request):
    """Countries that have stations, with station counts (Radio Browser)."""
    try:
        return {"countries": broadcast.get_radio_countries()}
    except _UPSTREAM_ERRORS as exc:
        logger.warning("Radio country list unavailable: %s", exc)
        raise HTTPException(status_code=502, detail="Station list unavailable right now") from exc


@router.get("/api/broadcast/radio")
@limiter.limit("60/minute")
def radio_stations(request: Request, country: str = Query(..., min_length=2, max_length=2, pattern="^[A-Za-z]{2}$")):
    """The most listened-to stations in one country (Radio Browser)."""
    try:
        return {"country": country.upper(), "stations": broadcast.get_radio_stations_for_country(country)}
    except _UPSTREAM_ERRORS as exc:
        logger.warning("Radio stations for %s unavailable: %s", country, exc)
        raise HTTPException(status_code=502, detail="Station list unavailable right now") from exc

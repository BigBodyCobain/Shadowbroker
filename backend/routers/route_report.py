"""Route and traffic report endpoint.

GET /api/route-report?from=<place or lat,lon>&to=<place or lat,lon>

Operator-only, like the recon tools: it makes outbound requests to the public
geocoding and routing services (and to TomTom when TOMTOM_API_KEY is set).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from starlette.concurrency import run_in_threadpool

from auth import require_local_operator
from services.route_report import MAX_CAMERAS, RouteReportError, report_from_store

router = APIRouter(dependencies=[Depends(require_local_operator)])


@router.get("/api/route-report")
async def route_report(
    start: str = Query(..., alias="from", min_length=1, max_length=200),
    destination: str = Query(..., alias="to", min_length=1, max_length=200),
    cameras: int = Query(MAX_CAMERAS, ge=0, le=20),
    traffic: bool = Query(True),
):
    try:
        return await run_in_threadpool(report_from_store, start, destination, cameras, traffic)
    except RouteReportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

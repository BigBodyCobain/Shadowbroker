/**
 * Gets a route and traffic report. In the full app the backend builds it
 * (/api/route-report), so place lookups and routing go out from your own
 * machine and the TomTom key, if set, never reaches the browser.
 *
 * The public viewer replaces this file with one that builds the report in
 * the browser (viewer/web/overlay/src/lib/routeReportClient.ts).
 */

import { API_BASE } from '@/lib/api';
import type { RouteReport } from '@/lib/routeReport';

export const ROUTE_REPORT_HAS_LIVE_TRAFFIC = true;
export const ROUTE_REPORT_PRIVACY_NOTE = 'Place lookups and routing go out from this machine (Photon, Valhalla or OSRM).';

export async function fetchRouteReport(from: string, to: string, signal?: AbortSignal): Promise<RouteReport> {
  const params = new URLSearchParams({ from, to });
  const res = await fetch(`${API_BASE}/api/route-report?${params}`, { signal });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      /* keep the status text */
    }
    if (res.status === 403) detail = 'Route reports need the operator session (sign in as the operator).';
    throw new Error(detail);
  }
  return (await res.json()) as RouteReport;
}

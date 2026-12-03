/**
 * Route and traffic report: the shape of a report, the one report currently
 * shown on the map, and the map shapes for it.
 *
 * The report itself comes from routeReportClient.ts: in the full app that asks
 * the backend (/api/route-report); the public viewer swaps in a version that
 * builds the report in the browser.
 */

import { useSyncExternalStore } from 'react';

export type RoutePlace = { name: string; lat: number; lon: number };

export type RouteStep = { instruction: string; distance_km: number; roads?: string[] };

export type RouteIncident = {
  id?: string;
  type?: string;
  description?: string;
  road?: string;
  /** the incident's road is one the route drives */
  on_route?: boolean;
  /** 1 = most important for this trip */
  rank?: number;
  severity?: string;
  closure?: boolean;
  start?: string;
  end?: string;
  source?: string;
  lat: number;
  lon: number;
  along_km: number;
  off_route_km: number;
};

export type RouteCamera = {
  id?: string;
  name: string;
  agency?: string;
  lat: number;
  lon: number;
  media_url?: string;
  media_type?: string;
  along_km: number;
  off_route_km: number;
};

export type RouteFlowSample = {
  along_km: number;
  lat: number;
  lon: number;
  current_kmh: number;
  free_flow_kmh: number;
  speed_ratio: number;
  closed: boolean;
};

export type RouteReport = {
  from: RoutePlace;
  to: RoutePlace;
  route: {
    engine: string;
    distance_km: number;
    distance_mi: number;
    duration_min: number;
    steps: RouteStep[];
    /** [[lon, lat], ...] */
    geometry: [number, number][];
  };
  incidents: RouteIncident[];
  cameras: { near_route: number; picked: RouteCamera[] };
  traffic: { available: boolean; source?: string | null; note?: string; samples?: RouteFlowSample[]; slow_points?: number };
  summary: string;
  /** set while the incident feeds are still loading */
  incidents_note?: string;
  attribution?: string[];
};

// ── The report currently shown on the map ────────────────────────────────

let current: RouteReport | null = null;
const listeners = new Set<() => void>();

export function setRouteReport(next: RouteReport | null): void {
  current = next;
  for (const fn of listeners) fn();
}

export function getRouteReport(): RouteReport | null {
  return current;
}

export function useRouteReport(): RouteReport | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => null,
  );
}

// ── Map shapes ───────────────────────────────────────────────────────────

/** The route line, incident markers and picked cameras as one GeoJSON collection. */
export function routeReportGeoJSON(report: RouteReport | null): GeoJSON.FeatureCollection | null {
  if (!report || report.route.geometry.length < 2) return null;
  const features: GeoJSON.Feature[] = [
    {
      type: 'Feature',
      properties: { kind: 'route' },
      geometry: { type: 'LineString', coordinates: report.route.geometry },
    },
    { type: 'Feature', properties: { kind: 'end', label: 'A' }, geometry: { type: 'Point', coordinates: [report.from.lon, report.from.lat] } },
    { type: 'Feature', properties: { kind: 'end', label: 'B' }, geometry: { type: 'Point', coordinates: [report.to.lon, report.to.lat] } },
  ];
  for (const inc of report.incidents) {
    features.push({
      type: 'Feature',
      properties: { kind: 'incident', label: inc.type || 'incident' },
      geometry: { type: 'Point', coordinates: [inc.lon, inc.lat] },
    });
  }
  report.cameras.picked.forEach((cam, i) => {
    features.push({
      type: 'Feature',
      properties: { kind: 'camera', label: String(i + 1) },
      geometry: { type: 'Point', coordinates: [cam.lon, cam.lat] },
    });
  });
  for (const s of report.traffic.samples ?? []) {
    if (s.closed || s.speed_ratio < 0.6) {
      features.push({
        type: 'Feature',
        properties: { kind: 'slow', label: s.closed ? 'closed' : `${Math.round(s.current_kmh)} km/h` },
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/** [[west, south], [east, north]] around the route, for fitting the map to it. */
export function routeBounds(report: RouteReport): [[number, number], [number, number]] | null {
  const g = report.route.geometry;
  if (g.length < 2) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lon, lat] of g) {
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}

export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

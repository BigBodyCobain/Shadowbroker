/**
 * Route and traffic report for the public viewer, built in the visitor's own
 * browser. Replaces frontend/src/lib/routeReportClient.ts (which asks the
 * owner's backend) at build time.
 *
 * Where things go:
 *   - place names: Photon by komoot (photon.komoot.io), unless typed as lat,lon
 *   - routing: the FOSSGIS Valhalla server, or the OSRM demo server if that fails
 *   - cameras and incidents: the viewer's already-published data files
 * Nothing goes to ShadowBroker or its owner, and no key is used anywhere.
 * Live speeds need a key, so they are only in the full app.
 */

import { readDataKey } from '@/hooks/useDataStore';
import { RouteIndex, decodePolyline, haversineKm, itemsNearRoute, parseLatLon, spreadAlong, thinLine, type LatLon } from '@/lib/routeGeometry';
import type { RouteCamera, RouteIncident, RoutePlace, RouteReport, RouteStep } from '@/lib/routeReport';

export const ROUTE_REPORT_HAS_LIVE_TRAFFIC = false;
export const ROUTE_REPORT_PRIVACY_NOTE =
  'Place names you type go to Photon (komoot) and the route to Valhalla or OSRM, straight from your browser. Nothing goes to ShadowBroker.';

const PHOTON_URL = 'https://photon.komoot.io/api/';
const VALHALLA_URL = 'https://valhalla1.openstreetmap.de/route';
const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving';

// Same limits as backend/services/route_report.py
const CAMERA_RADIUS_KM = 0.6;
const INCIDENT_RADIUS_KM = 0.4;
const MAX_CAMERAS = 8;
const MAX_INCIDENTS = 40;
const MAX_STEPS = 200;
const MAX_ROUTE_KM = 3000;
const GEOMETRY_POINTS = 400;
// The free servers ask for fair use: one report at a time, a short gap between.
const MIN_GAP_MS = 2500;

const INCIDENT_CREDITS: Record<string, string> = {
  wzdx: 'US state DOT work zones (WZDx)',
  caltrans: 'Caltrans lane closures',
  tfl: 'Powered by TfL Open Data',
  ndw: 'NDW (Netherlands) open data',
};

let lastCall = 0;
const cache = new Map<string, { at: number; report: RouteReport }>();

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function geocode(text: string, signal?: AbortSignal): Promise<RoutePlace> {
  const t = (text || '').trim();
  if (!t) throw new Error('A start and a destination are both needed.');
  if (t.length > 200) throw new Error('That place name is too long.');
  const direct = parseLatLon(t);
  if (direct) return { name: `${direct[0].toFixed(5)}, ${direct[1].toFixed(5)}`, lat: direct[0], lon: direct[1] };
  const params = new URLSearchParams({ q: t, limit: '1', lang: 'en' });
  let data: { features?: { geometry?: { coordinates?: number[] }; properties?: Record<string, string> }[] };
  try {
    data = (await getJson(`${PHOTON_URL}?${params}`, signal)) as typeof data;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new Error(`Could not look up '${t}' right now.`);
  }
  const f = data?.features?.[0];
  const [lon, lat] = f?.geometry?.coordinates ?? [];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error(`No place found for '${t}'.`);
  const p = f?.properties ?? {};
  const name = [...new Set([p.name, p.city, p.state, p.country].filter(Boolean))].join(', ') || t;
  return { name, lat, lon };
}

type Route = { engine: string; line: LatLon[]; distance_km: number; duration_min: number; steps: RouteStep[] };

async function routeValhalla(a: RoutePlace, b: RoutePlace, signal?: AbortSignal): Promise<Route> {
  const body = {
    locations: [
      { lat: a.lat, lon: a.lon },
      { lat: b.lat, lon: b.lon },
    ],
    costing: 'auto',
    units: 'kilometers',
    directions_options: { units: 'kilometers', language: 'en-US' },
  };
  // GET with ?json= keeps it a plain read (the viewer never sends POSTs)
  const data = (await getJson(`${VALHALLA_URL}?json=${encodeURIComponent(JSON.stringify(body))}`, signal)) as {
    trip?: { summary?: { length?: number; time?: number }; legs?: { shape?: string; maneuvers?: { instruction?: string; length?: number; street_names?: string[] }[] }[] };
  };
  const legs = data?.trip?.legs ?? [];
  if (!legs.length) throw new Error('No driving route found between those places.');
  const line: LatLon[] = [];
  const steps: RouteStep[] = [];
  for (const leg of legs) {
    const pts = decodePolyline(leg.shape ?? '', 6);
    line.push(...(line.length ? pts.slice(1) : pts));
    for (const m of leg.maneuvers ?? []) {
      steps.push({ instruction: String(m.instruction ?? '').trim(), distance_km: Math.round((m.length ?? 0) * 100) / 100, roads: (m.street_names ?? []).slice(0, 3).map(String) });
    }
  }
  return { engine: 'valhalla', line, distance_km: data.trip?.summary?.length ?? 0, duration_min: (data.trip?.summary?.time ?? 0) / 60, steps };
}

async function routeOsrm(a: RoutePlace, b: RoutePlace, signal?: AbortSignal): Promise<Route> {
  const url = `${OSRM_URL}/${a.lon.toFixed(6)},${a.lat.toFixed(6)};${b.lon.toFixed(6)},${b.lat.toFixed(6)}?overview=full&geometries=polyline6&steps=true`;
  const data = (await getJson(url, signal)) as {
    code?: string;
    routes?: { geometry?: string; distance?: number; duration?: number; legs?: { steps?: { name?: string; distance?: number; maneuver?: { type?: string; modifier?: string } }[] }[] }[];
  };
  const r = data?.routes?.[0];
  if (data?.code !== 'Ok' || !r) throw new Error('No driving route found between those places.');
  const steps: RouteStep[] = [];
  for (const leg of r.legs ?? []) {
    for (const s of leg.steps ?? []) {
      const kind = [s.maneuver?.type, s.maneuver?.modifier].filter(Boolean).join(' ');
      const cap = kind ? kind[0].toUpperCase() + kind.slice(1) : '';
      const road = s.name ?? '';
      steps.push({ instruction: road ? `${cap} onto ${road}` : cap, distance_km: Math.round((s.distance ?? 0) / 10) / 100, roads: road ? [road] : [] });
    }
  }
  return { engine: 'osrm', line: decodePolyline(r.geometry ?? '', 6), distance_km: (r.distance ?? 0) / 1000, duration_min: (r.duration ?? 0) / 60, steps };
}

async function findRoute(a: RoutePlace, b: RoutePlace, signal?: AbortSignal): Promise<Route> {
  let last = 'No driving route found.';
  for (const engine of [routeValhalla, routeOsrm]) {
    try {
      const r = await engine(a, b, signal);
      if (r.line.length >= 2) return r;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      last = (err as Error)?.message?.startsWith('No driving') ? (err as Error).message : 'The routing service did not answer.';
    }
  }
  throw new Error(last);
}

function roadKey(text: unknown): string {
  return String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

const CRASH_TYPES = new Set(['crash', 'accident', 'collision', 'stopped vehicle', 'obstruction', 'animal on road']);
const NO_IMPACT = new Set(['all lanes open', 'no impact', 'minimal']);

/**
 * The incidents that matter most for this trip, in route order. Same scoring
 * as pick_incidents in backend/services/route_report.py: on a road the route
 * drives (more for a road carrying a tenth of the trip), crashes and
 * blockages, full closures and a stated severity count up; "all lanes open"
 * counts down.
 */
function pickIncidents<T extends Record<string, unknown> & { along_km: number; off_route_km: number }>(
  near: T[],
  steps: RouteStep[],
): (T & { on_route: boolean; rank: number })[] {
  const total = steps.reduce((sum, s) => sum + (s.distance_km || 0), 0) || 1;
  const roadKm = new Map<string, number>();
  for (const s of steps) {
    for (const r of s.roads ?? []) {
      const k = roadKey(r);
      if (k.length >= 2) roadKm.set(k, (roadKm.get(k) ?? 0) + (s.distance_km || 0));
    }
  }
  const scored = near.map((inc) => {
    const k = roadKey(inc.road);
    let share = -1;
    if (k) for (const [r, km] of roadKm) if (k.includes(r) || (k.length >= 3 && r.includes(k))) share = Math.max(share, km / total);
    const sev = String(inc.severity ?? '').toLowerCase();
    let points = share >= 0.1 ? 3 : share >= 0 ? 2 : 0;
    if (CRASH_TYPES.has(String(inc.type ?? '').toLowerCase())) points += 3;
    if (inc.closure === true) points += 2;
    if (sev && sev !== 'unknown' && !NO_IMPACT.has(sev)) points += 1;
    if (NO_IMPACT.has(sev)) points -= 1;
    return { points, inc: { ...inc, on_route: share >= 0 } };
  });
  scored.sort((a, b) => b.points - a.points || a.inc.off_route_km - b.inc.off_route_km);
  return scored
    .slice(0, MAX_INCIDENTS)
    .map((s, n) => ({ ...s.inc, rank: n + 1 }))
    .sort((a, b) => a.along_km - b.along_km);
}

function cameraView(c: Record<string, unknown> & { along_km: number; off_route_km: number }): RouteCamera {
  return {
    id: c.id == null ? undefined : String(c.id),
    name: String(c.direction_facing || c.name || c.source_agency || 'Camera'),
    agency: c.source_agency ? String(c.source_agency) : undefined,
    lat: Number(c.lat),
    lon: Number(c.lon),
    media_url: c.media_url ? String(c.media_url) : undefined,
    media_type: String(c.media_type || 'image'),
    along_km: c.along_km,
    off_route_km: c.off_route_km,
  };
}

function incidentView(i: Record<string, unknown> & { along_km: number; off_route_km: number }): RouteIncident {
  const s = (k: string) => (i[k] == null || i[k] === '' ? undefined : String(i[k]));
  return {
    id: s('id'),
    type: s('type'),
    description: s('description'),
    road: s('road'),
    on_route: i.on_route === true || undefined,
    rank: typeof i.rank === 'number' ? i.rank : undefined,
    severity: s('severity'),
    closure: i.closure === true || undefined,
    start: s('start'),
    end: s('end'),
    source: s('source'),
    lat: Number(i.lat),
    lon: Number(i.lon),
    along_km: i.along_km,
    off_route_km: i.off_route_km,
  };
}

function summarize(r: RouteReport): string {
  const lines = [
    `${r.from.name} to ${r.to.name}: ${Math.round(r.route.distance_km)} km (${Math.round(r.route.distance_mi)} mi), about ${Math.round(r.route.duration_min)} min without traffic.`,
  ];
  if (r.incidents.length) {
    lines.push(`${r.incidents.length} incident(s) or closure(s) near the route:`);
    const top = [...r.incidents].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999)).slice(0, 8);
    for (const inc of top.sort((a, b) => a.along_km - b.along_km)) {
      lines.push(`- at km ${Math.round(inc.along_km)}${inc.road ? ` on ${inc.road}` : ''}: ${(inc.description || inc.type || 'incident').slice(0, 140)}`);
    }
  } else {
    lines.push('No reported incidents or closures near the route in the incident feeds.');
  }
  if (r.cameras.picked.length) {
    lines.push(`${r.cameras.near_route} public camera(s) along the route; ${r.cameras.picked.length} picked, spread from start to end.`);
  }
  return lines.join('\n');
}

export async function fetchRouteReport(from: string, to: string, signal?: AbortSignal): Promise<RouteReport> {
  const key = `${from.trim().toLowerCase()}|${to.trim().toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.report;

  const wait = MIN_GAP_MS - (Date.now() - lastCall);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastCall = Date.now();

  const a = await geocode(from, signal);
  const b = await geocode(to, signal);
  if (haversineKm(a.lat, a.lon, b.lat, b.lon) > MAX_ROUTE_KM) {
    throw new Error(`Routes longer than ${MAX_ROUTE_KM} km straight-line are not supported.`);
  }
  const route = await findRoute(a, b, signal);
  const index = new RouteIndex(route.line);

  const nearCams = itemsNearRoute<Record<string, unknown>>(index, readDataKey('cctv'), CAMERA_RADIUS_KM);
  const picked = spreadAlong(nearCams, index.lengthKm, MAX_CAMERAS);
  const nearIncs = pickIncidents(itemsNearRoute<Record<string, unknown>>(index, readDataKey('traffic_incidents'), INCIDENT_RADIUS_KM), route.steps);

  const distanceKm = route.distance_km || index.lengthKm;
  const families = [...new Set(nearIncs.map((i) => String(i.source ?? '').split('-')[0]))].filter((f) => INCIDENT_CREDITS[f]).sort();
  const report: RouteReport = {
    from: a,
    to: b,
    route: {
      engine: route.engine,
      distance_km: Math.round(distanceKm * 10) / 10,
      distance_mi: Math.round(distanceKm * 0.621371 * 10) / 10,
      duration_min: Math.round(route.duration_min * 10) / 10,
      steps: route.steps.slice(0, MAX_STEPS),
      geometry: thinLine(route.line, GEOMETRY_POINTS).map(([lat, lon]) => [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]),
    },
    incidents: nearIncs.map(incidentView),
    cameras: { near_route: nearCams.length, picked: picked.map(cameraView) },
    traffic: { available: false, source: null, note: 'Live speeds are only in the full app.' },
    summary: '',
    attribution: [
      'Routing: Valhalla (FOSSGIS) / OSRM with OpenStreetMap data (ODbL)',
      'Geocoding: Photon by komoot, OpenStreetMap data',
      ...families.map((f) => `Incidents: ${INCIDENT_CREDITS[f]}`),
    ],
  };
  report.summary = summarize(report);
  cache.set(key, { at: Date.now(), report });
  if (cache.size > 50) cache.delete(cache.keys().next().value as string);
  return report;
}

/**
 * Route geometry for the route and traffic report.
 *
 * TypeScript twin of the pure helpers in backend/services/route_report.py:
 * decode the routing engine's line, find things near it, and spread a few
 * picks along it. The public viewer builds whole reports in the browser with
 * these, so keep the two versions in step.
 *
 * No imports, so it can be tested without a browser.
 */

export type LatLon = [number, number];

const EARTH_KM = 6371.0088;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const p1 = lat1 * r;
  const p2 = lat2 * r;
  const dp = p2 - p1;
  const dl = (lon2 - lon1) * r;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Decode a Google-style encoded polyline into [[lat, lon], ...]. */
export function decodePolyline(encoded: string, precision = 6): LatLon[] {
  const factor = 10 ** precision;
  const out: LatLon[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  while (index < encoded.length) {
    const deltas: number[] = [];
    for (let k = 0; k < 2; k++) {
      let shift = 0;
      let result = 0;
      let b: number;
      do {
        if (index >= encoded.length) throw new Error('truncated polyline');
        b = encoded.charCodeAt(index++) - 63;
        result += (b & 0x1f) * 2 ** shift;
        shift += 5;
      } while (b >= 0x20);
      deltas.push(result % 2 === 1 ? -(result + 1) / 2 : result / 2);
    }
    lat += deltas[0];
    lon += deltas[1];
    out.push([lat / factor, lon / factor]);
  }
  return out;
}

function pointSegment(lat: number, lon: number, a: LatLon, b: LatLon): [number, number] {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.574;
  const ax = (a[1] - lon) * kx;
  const ay = (a[0] - lat) * ky;
  const bx = (b[1] - lon) * kx;
  const by = (b[0] - lat) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const seg2 = dx * dx + dy * dy;
  const t = seg2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / seg2));
  return [Math.hypot(ax + t * dx, ay + t * dy), t];
}

/** Finds things near a route line quickly, using a coarse grid of segments. */
export class RouteIndex {
  readonly line: LatLon[];
  readonly along: number[];
  readonly lengthKm: number;
  private readonly cell: number;
  private readonly grid = new Map<string, number[]>();
  private readonly bbox: [number, number, number, number];

  constructor(line: LatLon[], cellDeg = 0.05) {
    if (line.length < 2) throw new Error('a route needs at least two points');
    this.line = line;
    this.cell = cellDeg;
    this.along = [0];
    for (let i = 1; i < line.length; i++) {
      this.along.push(this.along[i - 1] + haversineKm(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
    }
    this.lengthKm = this.along[this.along.length - 1];
    let s = Infinity;
    let w = Infinity;
    let n = -Infinity;
    let e = -Infinity;
    for (const [la, lo] of line) {
      s = Math.min(s, la);
      n = Math.max(n, la);
      w = Math.min(w, lo);
      e = Math.max(e, lo);
    }
    this.bbox = [s, w, n, e];
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      const [r0, r1] = [Math.floor(a[0] / cellDeg), Math.floor(b[0] / cellDeg)].sort((x, y) => x - y);
      const [c0, c1] = [Math.floor(a[1] / cellDeg), Math.floor(b[1] / cellDeg)].sort((x, y) => x - y);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const key = `${r}:${c}`;
          const list = this.grid.get(key);
          if (list) list.push(i);
          else this.grid.set(key, [i]);
        }
      }
    }
  }

  /** [distanceKm, kmAlongRoute] of the nearest point, if within radiusKm. */
  locate(lat: number, lon: number, radiusKm: number): [number, number] | null {
    const pad = radiusKm / 111 + 1e-9;
    const [s, w, n, e] = this.bbox;
    if (lat < s - pad || lat > n + pad) return null;
    const lonPad = pad / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    if (lon < w - lonPad || lon > e + lonPad) return null;
    const reachR = Math.ceil(pad / this.cell);
    const reachC = Math.ceil(lonPad / this.cell);
    const r0 = Math.floor(lat / this.cell);
    const c0 = Math.floor(lon / this.cell);
    const seen = new Set<number>();
    let best: [number, number] | null = null;
    for (let r = r0 - reachR; r <= r0 + reachR; r++) {
      for (let c = c0 - reachC; c <= c0 + reachC; c++) {
        for (const i of this.grid.get(`${r}:${c}`) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          const [d, t] = pointSegment(lat, lon, this.line[i], this.line[i + 1]);
          if (d <= radiusKm && (best === null || d < best[0])) {
            best = [d, this.along[i] + t * (this.along[i + 1] - this.along[i])];
          }
        }
      }
    }
    return best;
  }
}

export type Placed = { along_km: number; off_route_km: number };

function coordOf(item: Record<string, unknown>): LatLon | null {
  const lat = Number(item.lat ?? item.latitude);
  const lon = Number(item.lon ?? item.lng ?? item.longitude);
  if (item.lat == null && item.latitude == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return [lat, lon];
}

/** Items within radiusKm of the route, sorted by how far along it they are. */
export function itemsNearRoute<T extends Record<string, unknown>>(
  index: RouteIndex,
  items: unknown,
  radiusKm: number,
): (T & Placed)[] {
  if (!Array.isArray(items)) return [];
  const found: (T & Placed)[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as T;
    const c = coordOf(item);
    if (!c) continue;
    const hit = index.locate(c[0], c[1], radiusKm);
    if (!hit) continue;
    found.push({ ...item, off_route_km: Math.round(hit[0] * 1000) / 1000, along_km: Math.round(hit[1] * 100) / 100 });
  }
  return found.sort((a, b) => a.along_km - b.along_km);
}

/** Pick up to `limit` items spread evenly along the route (items sorted by along_km). */
export function spreadAlong<T extends { along_km: number }>(items: T[], lengthKm: number, limit: number): T[] {
  if (limit <= 0 || items.length === 0) return [];
  if (items.length <= limit) return [...items];
  const used = new Set<number>();
  const picked: T[] = [];
  for (let k = 0; k < limit; k++) {
    const target = ((k + 0.5) * lengthKm) / limit;
    let bestI = -1;
    for (let i = 0; i < items.length; i++) {
      if (used.has(i)) continue;
      if (bestI < 0 || Math.abs(items[i].along_km - target) < Math.abs(items[bestI].along_km - target)) bestI = i;
    }
    used.add(bestI);
    picked.push(items[bestI]);
  }
  return picked.sort((a, b) => a.along_km - b.along_km);
}

export function thinLine(line: LatLon[], maxPoints: number): LatLon[] {
  if (line.length <= maxPoints) return [...line];
  const step = (line.length - 1) / (maxPoints - 1);
  return Array.from({ length: maxPoints }, (_, i) => line[Math.round(i * step)]);
}

/** "lat,lon" typed by hand, or null. */
export function parseLatLon(text: string): LatLon | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text || '');
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? [lat, lon] : null;
}

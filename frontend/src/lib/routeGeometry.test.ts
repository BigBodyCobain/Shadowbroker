import { describe, expect, it } from 'vitest';
import { RouteIndex, decodePolyline, itemsNearRoute, parseLatLon, spreadAlong, thinLine, type LatLon } from './routeGeometry';
import { formatDuration, routeBounds, routeReportGeoJSON, type RouteReport } from './routeReport';

/** Reference polyline encoder, only used to build test input. */
function encode(points: LatLon[], precision = 6): string {
  const factor = 10 ** precision;
  let out = '';
  let plat = 0;
  let plon = 0;
  for (const [lat, lon] of points) {
    const ilat = Math.round(lat * factor);
    const ilon = Math.round(lon * factor);
    for (const d of [ilat - plat, ilon - plon]) {
      let v = d < 0 ? -2 * d - 1 : 2 * d;
      while (v >= 0x20) {
        out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
        v = Math.floor(v / 32);
      }
      out += String.fromCharCode(v + 63);
    }
    plat = ilat;
    plon = ilon;
  }
  return out;
}

// A straight road due north from Denver, about 100 km long (same as the backend tests).
const LINE: LatLon[] = Array.from({ length: 11 }, (_, i) => [39.7 + i * 0.09, -104.99]);

describe('route geometry (twin of backend/services/route_report.py)', () => {
  it('decodes polylines, and rejects a cut-off one', () => {
    const back = decodePolyline(encode(LINE));
    expect(back.map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)])).toEqual(LINE.map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]));
    expect(() => decodePolyline(encode(LINE).slice(0, -1))).toThrow();
  });

  it('finds points near the line and how far along they are', () => {
    const idx = new RouteIndex(LINE);
    expect(idx.lengthKm).toBeGreaterThan(98);
    expect(idx.lengthKm).toBeLessThan(102);
    const near = idx.locate(40.15, -104.985, 1);
    expect(near).not.toBeNull();
    expect(near![0]).toBeLessThan(0.6);
    expect(near![1]).toBeGreaterThan(48);
    expect(near![1]).toBeLessThan(52);
    expect(idx.locate(40.15, -104.9, 1)).toBeNull();
    expect(idx.locate(45, -104.99, 1)).toBeNull();
  });

  it('sorts nearby items along the route and skips bad rows', () => {
    const idx = new RouteIndex(LINE);
    const out = itemsNearRoute<{ id: string }>(
      idx,
      [
        { id: 'far', lat: 40, lon: -104.5 },
        { id: 'late', lat: 40.5, lon: -104.99 },
        { id: 'early', lat: 39.75, lon: -104.991 },
        { id: 'bad', lat: 'x', lon: null },
        'not an object',
      ],
      0.6,
    );
    expect(out.map((o) => o.id)).toEqual(['early', 'late']);
    expect(itemsNearRoute(idx, null, 1)).toEqual([]);
  });

  it('spreads picks evenly along the route', () => {
    const items = Array.from({ length: 100 }, (_, i) => ({ id: i, along_km: i }));
    const ids = spreadAlong(items, 100, 4).map((p) => p.id);
    expect([
      [12, 38, 62, 88],
      [12, 37, 62, 87],
    ]).toContainEqual(ids);
    expect(spreadAlong(items.slice(0, 3), 100, 4)).toEqual(items.slice(0, 3));
    expect(spreadAlong(items, 100, 0)).toEqual([]);
  });

  it('thins long lines and reads typed coordinates', () => {
    const long: LatLon[] = Array.from({ length: 1000 }, (_, i) => [i / 1000, 0]);
    const thin = thinLine(long, 10);
    expect(thin).toHaveLength(10);
    expect(thin[0]).toEqual(long[0]);
    expect(thin[9]).toEqual(long[999]);
    expect(parseLatLon(' 39.7392, -104.9903 ')).toEqual([39.7392, -104.9903]);
    expect(parseLatLon('Denver')).toBeNull();
    expect(parseLatLon('95, 10')).toBeNull();
  });
});

describe('route report map shapes', () => {
  const report: RouteReport = {
    from: { name: 'A', lat: 39.7, lon: -104.99 },
    to: { name: 'B', lat: 40.6, lon: -104.99 },
    route: { engine: 'valhalla', distance_km: 100, distance_mi: 62, duration_min: 65, steps: [], geometry: LINE.map(([la, lo]) => [lo, la]) },
    incidents: [{ lat: 40.3, lon: -104.995, along_km: 67, off_route_km: 0.4, type: 'crash' }],
    cameras: { near_route: 3, picked: [{ name: 'Cam', lat: 40, lon: -104.99, along_km: 33, off_route_km: 0 }] },
    traffic: {
      available: true,
      samples: [
        { along_km: 10, lat: 39.8, lon: -104.99, current_kmh: 30, free_flow_kmh: 100, speed_ratio: 0.3, closed: false },
        { along_km: 50, lat: 40.1, lon: -104.99, current_kmh: 95, free_flow_kmh: 100, speed_ratio: 0.95, closed: false },
      ],
    },
    summary: '',
  };

  it('draws the line, both ends, incidents, numbered cameras and only the slow samples', () => {
    const fc = routeReportGeoJSON(report)!;
    const kinds = fc.features.map((f) => f.properties!.kind);
    expect(kinds).toEqual(['route', 'end', 'end', 'incident', 'camera', 'slow']);
    expect(fc.features[4].properties!.label).toBe('1');
    expect(routeReportGeoJSON(null)).toBeNull();
  });

  it('gives bounds and readable durations', () => {
    const b = routeBounds(report)!;
    expect(b[0][0]).toBeCloseTo(-104.99);
    expect(b[0][1]).toBeCloseTo(39.7);
    expect(b[1][0]).toBeCloseTo(-104.99);
    expect(b[1][1]).toBeCloseTo(40.6);
    expect(formatDuration(65)).toBe('1 h 5 min');
    expect(formatDuration(42.4)).toBe('42 min');
  });
});

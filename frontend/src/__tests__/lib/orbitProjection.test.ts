import type * as GeoJSON from 'geojson';
import { describe, expect, it } from 'vitest';
import { orbitFor, orbitPointAt, parseTle } from '@/lib/orbitProjection';
import { buildTinygsGeoJSON } from '@/components/map/geoJSONBuilders';

// Reference positions from full SGP4 (python sgp4, the backend's own math).
const REF = {
  ISS: {
    l1: '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992',
    l2: '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442',
    epochMs: 1559736778000.045,
    rows: [
      [0, 3.0817, -15.1774, 415.3],
      [7, 23.929, 1.1739, 412.2],
      [30, 42.4347, 108.3686, 416.0],
      [90, -5.358, -44.7523, 416.7],
      [240, -27.0276, 125.2151, 429.2],
    ],
  },
  SSO: {
    l1: '1 43017U 17071Q   19156.57891829  .00000534  00000-0  38221-4 0  9996',
    l2: '2 43017  97.6303 219.0451 0013040 117.8516 242.3998 15.00000000 82810',
    epochMs: 1559742818540.244,
    rows: [
      [0, -0.0032, 116.9285, 581.3],
      [7, 25.981, 111.4322, 573.4],
      [30, 66.1048, -52.9589, 558.6],
      [90, -22.4604, 97.6047, 586.4],
      [240, 0.055, -123.0655, 572.9],
    ],
  },
};

function km(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

describe('orbitProjection', () => {
  for (const [name, ref] of Object.entries(REF)) {
    it(`${name}: stays within 30 km of full SGP4 for four hours`, () => {
      const el = parseTle(ref.l1, ref.l2);
      expect(el).not.toBeNull();
      expect(Math.abs(el!.epochMs - ref.epochMs)).toBeLessThan(5);
      for (const [mins, lat, lng, alt] of ref.rows) {
        const p = orbitPointAt(el!, ref.epochMs + mins * 60000);
        expect(km(p.lat, p.lng, lat, lng)).toBeLessThan(30);
        expect(Math.abs(p.altKm - alt)).toBeLessThan(30);
      }
    });
  }

  it('beats a straight-line guess by a wide margin seven minutes on', () => {
    const ref = REF.ISS;
    const el = parseTle(ref.l1, ref.l2)!;
    const p = orbitPointAt(el, ref.epochMs + 7 * 60000);
    const [, lat7, lng7] = ref.rows[1];
    expect(km(p.lat, p.lng, lat7, lng7)).toBeLessThan(30);
    // The start point itself is ~2,900 km from where the ISS is 7 minutes later.
    const [, lat0, lng0] = ref.rows[0];
    expect(km(lat0, lng0, lat7, lng7)).toBeGreaterThan(2500);
  });

  it('refuses things that are not orbits, and caches parsed ones', () => {
    expect(parseTle(undefined, undefined)).toBeNull();
    expect(parseTle('1 short', '2 short')).toBeNull();
    expect(parseTle(REF.ISS.l2, REF.ISS.l1)).toBeNull();
    const a = orbitFor(REF.ISS.l1, REF.ISS.l2);
    expect(a).not.toBeNull();
    expect(orbitFor(REF.ISS.l1, REF.ISS.l2)).toBe(a);
  });

  it('the map places a satellite from its orbit, not from a stale snapshot', () => {
    const ref = REF.ISS;
    const at = ref.epochMs + 7 * 60000;
    const fc = buildTinygsGeoJSON(
      [{ name: 'ISS', lat: 0, lng: 0, tle1: ref.l1, tle2: ref.l2 }],
      undefined,
      () => [0, 0],
      at,
    );
    const f = fc!.features[0] as GeoJSON.Feature<GeoJSON.Point>;
    const [lng, lat] = f.geometry.coordinates;
    expect(km(lat, lng, ref.rows[1][1], ref.rows[1][2])).toBeLessThan(30);
    expect(f.properties!.lat).toBeCloseTo(lat, 6);
  });

  it('a satellite without an orbit keeps the old placement', () => {
    const fc = buildTinygsGeoJSON([{ name: 'X', lat: 10, lng: 20 }], undefined, () => [21, 11]);
    const f = fc!.features[0] as GeoJSON.Feature<GeoJSON.Point>;
    expect(f.geometry.coordinates).toEqual([21, 11]);
  });
});

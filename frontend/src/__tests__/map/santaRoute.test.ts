import { describe, expect, it } from 'vitest';
import {
  buildSantaTrip,
  christmasMidnight,
  santaAt,
  santaSeason,
  santaTrail,
  SANTA_CITIES,
  TOTAL_PRESENTS,
} from '@/components/map/santa/santaRoute';

const MIN = 60_000;
const YEARS = [2026, 2027, 2028, 2030, 2035];
const trip = (year: number) => buildSantaTrip(santaSeason(Date.UTC(year, 11, 24, 12))!);

describe('Santa season', () => {
  it('opens on Christmas Eve and closes once he is home, every year', () => {
    for (const year of YEARS) {
      expect(santaSeason(Date.UTC(year, 11, 24) - 1)).toBeNull();
      expect(santaSeason(Date.UTC(year, 11, 24))?.year).toBe(year);
      expect(santaSeason(Date.UTC(year, 11, 25, 11, 59))?.year).toBe(year);
      expect(santaSeason(Date.UTC(year, 11, 25, 12))).toBeNull();
      expect(santaSeason(Date.UTC(year, 6, 1))).toBeNull();
    }
  });
});

describe('Santa trip', () => {
  it('reaches every city once, in the hour after midnight there', () => {
    for (const year of YEARS) {
      const { stops, takeoff, home } = trip(year);
      expect(stops).toHaveLength(SANTA_CITIES.length + 2);
      for (const stop of stops.slice(1, -1)) {
        const city = SANTA_CITIES.find((c) => c[0] === stop.city)!;
        const late = (stop.arrive - christmasMidnight(year, city[4], city[3])) / MIN;
        expect(late, stop.city).toBeGreaterThanOrEqual(0);
        expect(late, stop.city).toBeLessThan(60);
      }
      expect(stops[1].arrive).toBeGreaterThan(takeoff);
      expect(stops[stops.length - 2].depart).toBeLessThan(home);
      for (let i = 1; i < stops.length; i += 1) {
        expect(stops[i].arrive).toBeGreaterThan(stops[i - 1].depart);
        expect(Math.abs(stops[i].lng - stops[i - 1].lng)).toBeLessThanOrEqual(180);
        expect(stops[i].delivered).toBeGreaterThanOrEqual(stops[i - 1].delivered);
      }
    }
  });

  it('knows the time zones, daylight saving included', () => {
    expect(christmasMidnight(2026, 'America/Denver', -105)).toBe(Date.UTC(2026, 11, 25, 7));
    expect(christmasMidnight(2026, 'Asia/Kolkata', 77)).toBe(Date.UTC(2026, 11, 24, 18, 30));
    expect(christmasMidnight(2026, 'Pacific/Kiritimati', -157)).toBe(Date.UTC(2026, 11, 24, 10));
    expect(christmasMidnight(2026, 'Australia/Sydney', 151)).toBe(Date.UTC(2026, 11, 24, 13));
    expect(christmasMidnight(2026, 'Not/AZone', -105)).toBe(Date.UTC(2026, 11, 25, 7));
  });

  it('moves smoothly from the workshop round the world and back', () => {
    const t = trip(2026);
    expect(santaAt(t, t.opens).phase).toBe('waiting');
    let before = santaAt(t, t.takeoff);
    let presents = 0;
    for (let now = t.takeoff; now < t.home; now += 1000) {
      const s = santaAt(t, now);
      expect(Number.isFinite(s.lat + s.lng + s.heading)).toBe(true);
      const step = Math.hypot(s.lat - before.lat, (((s.lng - before.lng + 540) % 360) - 180) * Math.cos((s.lat * Math.PI) / 180));
      // Half a degree a second is a few pixels on a world view: quick, never a jump.
      expect(step, new Date(now).toISOString()).toBeLessThan(0.5);
      expect(s.delivered).toBeGreaterThanOrEqual(presents);
      presents = s.delivered;
      before = s;
    }
    expect(presents).toBe(TOTAL_PRESENTS);
    expect(santaAt(t, t.home - MIN).phase).toBe('returning');
  });

  it('draws a trail that ends at the sleigh and never cuts across the map', () => {
    const t = trip(2026);
    for (const now of [t.opens, t.takeoff + 5 * MIN, t.takeoff + 600 * MIN, t.home - 10 * MIN]) {
      const lines = santaTrail(t, now).features.filter((f) => f.geometry.type === 'LineString');
      if (now === t.opens) expect(lines).toHaveLength(0);
      for (const f of lines) {
        const c = (f.geometry as GeoJSON.LineString).coordinates;
        for (let i = 1; i < c.length; i += 1) expect(Math.abs(c[i][0] - c[i - 1][0])).toBeLessThan(60);
      }
    }
    const now = t.takeoff + 607 * MIN;
    const line = santaTrail(t, now).features.filter((f) => f.geometry.type === 'LineString').pop()!;
    const end = (line.geometry as GeoJSON.LineString).coordinates.pop()!;
    const s = santaAt(t, now);
    expect(end[1]).toBeCloseTo(s.lat, 3);
  });
});

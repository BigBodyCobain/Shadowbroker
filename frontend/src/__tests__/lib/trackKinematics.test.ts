import { describe, expect, it } from 'vitest';
import {
  destinationPoint,
  distanceM,
  initialBearingDeg,
  knotsToMps,
  metersToNauticalMiles,
  mpsToKnots,
  nauticalMilesToMeters,
  normalizeBearingDeg,
  normalizeTrack,
  projectPosition,
  relativeGeometry,
  velocityOf,
} from '@/lib/trackKinematics';

const equatorQuarter = 10018754.171394622;
const meridianQuarter = 10001965.729312724;

describe('unit edges', () => {
  it('converts knots and nautical miles to SI and back', () => {
    expect(knotsToMps(1)).toBeCloseTo(0.514444, 6);
    expect(mpsToKnots(knotsToMps(250))).toBeCloseTo(250, 9);
    expect(nauticalMilesToMeters(1)).toBe(1852);
    expect(metersToNauticalMiles(18520)).toBe(10);
  });
});

describe('bearing normalisation', () => {
  it('wraps into [0, 360)', () => {
    expect(normalizeBearingDeg(-90)).toBe(270);
    expect(normalizeBearingDeg(360)).toBe(0);
    expect(normalizeBearingDeg(725)).toBe(5);
    expect(normalizeBearingDeg(-0.0000000001)).toBeLessThan(360);
  });
});

describe('geodesic distance and bearing', () => {
  it('measures a quarter of the equator and a pole to equator arc', () => {
    expect(distanceM({ lat: 0, lon: 0 }, { lat: 0, lon: 90 })).toBeCloseTo(equatorQuarter, 3);
    expect(distanceM({ lat: 90, lon: 0 }, { lat: 0, lon: 0 })).toBeCloseTo(meridianQuarter, 3);
  });

  it('is zero for identical points and symmetric', () => {
    const a = { lat: 52.08, lon: 4.31 };
    const b = { lat: 51.47, lon: -0.45 };
    expect(distanceM(a, a)).toBe(0);
    expect(distanceM(a, b)).toBeCloseTo(distanceM(b, a), 6);
  });

  it('matches the known Amsterdam to London Heathrow distance', () => {
    const ams = { lat: 52.3086, lon: 4.7639 };
    const lhr = { lat: 51.47, lon: -0.4543 };
    expect(distanceM(ams, lhr) / 1000).toBeGreaterThan(360);
    expect(distanceM(ams, lhr) / 1000).toBeLessThan(375);
  });

  it('returns cardinal bearings', () => {
    const o = { lat: 0, lon: 0 };
    expect(initialBearingDeg(o, { lat: 1, lon: 0 })).toBeCloseTo(0, 9);
    expect(initialBearingDeg(o, { lat: 0, lon: 1 })).toBeCloseTo(90, 9);
    expect(initialBearingDeg(o, { lat: -1, lon: 0 })).toBeCloseTo(180, 9);
    expect(initialBearingDeg(o, { lat: 0, lon: -1 })).toBeCloseTo(270, 9);
    expect(initialBearingDeg(o, o)).toBe(0);
  });

  it('bends east along a great circle in the northern hemisphere', () => {
    const from = { lat: 50, lon: 0 };
    const to = { lat: 50, lon: 60 };
    expect(initialBearingDeg(from, to)).toBeLessThan(90);
    expect(initialBearingDeg(to, from)).toBeGreaterThan(270);
  });
});

describe('destination point', () => {
  it('travels a quarter of the equator east', () => {
    const p = destinationPoint({ lat: 0, lon: 0 }, 90, equatorQuarter);
    expect(p.lat).toBeCloseTo(0, 9);
    expect(p.lon).toBeCloseTo(90, 9);
  });

  it('round trips with distance and bearing', () => {
    const from = { lat: 52.08, lon: 4.31 };
    const to = destinationPoint(from, 37, 250000);
    expect(distanceM(from, to)).toBeCloseTo(250000, 3);
    expect(initialBearingDeg(from, to)).toBeCloseTo(37, 6);
  });

  it('wraps across the antimeridian', () => {
    const p = destinationPoint({ lat: 0, lon: 179.5 }, 90, 111195);
    expect(p.lon).toBeLessThan(-179);
    expect(p.lon).toBeGreaterThan(-180);
  });

  it('passes over the pole', () => {
    const p = destinationPoint({ lat: 89, lon: 10 }, 0, 222390.16);
    expect(p.lat).toBeCloseTo(89.008931304, 6);
    expect(p.lon).toBeCloseTo(-170, 6);
  });
});

describe('stationary and malformed tracks', () => {
  it('treats missing, zero, negative and non-finite speed as zero velocity', () => {
    for (const speedMps of [undefined, null, 0, -5, Number.NaN, Infinity]) {
      const t = normalizeTrack({ lat: 1, lon: 2, speedMps, headingDeg: 90 });
      expect(t.speedMps).toBe(0);
      expect(velocityOf({ lat: 1, lon: 2, speedMps, headingDeg: 90 })).toEqual({
        eastMps: 0,
        northMps: 0,
      });
    }
  });

  it('treats a moving track with no heading as zero velocity', () => {
    expect(normalizeTrack({ lat: 1, lon: 2, speedMps: 100, headingDeg: null }).speedMps).toBe(0);
    expect(normalizeTrack({ lat: 1, lon: 2, speedMps: 100 }).speedMps).toBe(0);
  });

  it('does not move a stationary track when projected', () => {
    expect(projectPosition({ lat: 10, lon: 20 }, 3600)).toEqual({ lat: 10, lon: 20 });
  });
});

describe('velocity and projection', () => {
  it('resolves heading into east and north components', () => {
    const v = velocityOf({ lat: 0, lon: 0, speedMps: 100, headingDeg: 90 });
    expect(v.eastMps).toBeCloseTo(100, 9);
    expect(v.northMps).toBeCloseTo(0, 9);
    const w = velocityOf({ lat: 0, lon: 0, speedMps: 100, headingDeg: 0 });
    expect(w.northMps).toBeCloseTo(100, 9);
    expect(w.eastMps).toBeCloseTo(0, 9);
  });

  it('projects forward by speed times time and behind with negative time', () => {
    const start = { lat: 52, lon: 4, speedMps: knotsToMps(450), headingDeg: 300 };
    const ahead = projectPosition(start, 600);
    expect(distanceM(start, ahead)).toBeCloseTo(knotsToMps(450) * 600, 3);
    expect(initialBearingDeg(start, ahead)).toBeCloseTo(300, 6);
    const behind = projectPosition(start, -600);
    expect(distanceM(start, behind)).toBeCloseTo(knotsToMps(450) * 600, 3);
    expect(initialBearingDeg(start, behind)).toBeCloseTo(120, 6);
  });

  it('returns the same position at zero seconds', () => {
    expect(projectPosition({ lat: 5, lon: 6, speedMps: 50, headingDeg: 10 }, 0)).toEqual({
      lat: 5,
      lon: 6,
    });
  });
});

describe('relative geometry', () => {
  const a = { lat: 0, lon: 0 };

  it('reports range and reciprocal bearings between two stationary tracks', () => {
    const g = relativeGeometry(a, { lat: 0, lon: 1 });
    expect(g.rangeM).toBeCloseTo(distanceM(a, { lat: 0, lon: 1 }), 6);
    expect(g.bearingDeg).toBeCloseTo(90, 9);
    expect(g.reciprocalBearingDeg).toBeCloseTo(270, 9);
    expect(g.closureRateMps).toBe(0);
  });

  it('adds closure for a head-on pair', () => {
    const g = relativeGeometry(
      { lat: 0, lon: 0, speedMps: 100, headingDeg: 90 },
      { lat: 0, lon: 1, speedMps: 150, headingDeg: 270 },
    );
    expect(g.closureRateMps).toBeCloseTo(250, 6);
  });

  it('is negative for a diverging pair and equal to speed difference in a tail chase', () => {
    const diverging = relativeGeometry(
      { lat: 0, lon: 0, speedMps: 100, headingDeg: 270 },
      { lat: 0, lon: 1, speedMps: 100, headingDeg: 90 },
    );
    expect(diverging.closureRateMps).toBeCloseTo(-200, 6);
    const chase = relativeGeometry(
      { lat: 0, lon: 0, speedMps: 200, headingDeg: 90 },
      { lat: 0, lon: 1, speedMps: 150, headingDeg: 90 },
    );
    expect(chase.closureRateMps).toBeCloseTo(50, 6);
  });

  it('is zero for a perpendicular crossing at the instant of the sample', () => {
    const g = relativeGeometry(
      { lat: 0, lon: 0, speedMps: 100, headingDeg: 0 },
      { lat: 0, lon: 1, speedMps: 100, headingDeg: 0 },
    );
    expect(g.closureRateMps).toBeCloseTo(0, 3);
  });

  it('matches a finite difference of range over a short step', () => {
    const p = { lat: 52, lon: 4, speedMps: 230, headingDeg: 75 };
    const q = { lat: 51, lon: 6, speedMps: 180, headingDeg: 200 };
    const dt = 1;
    const before = distanceM(projectPosition(p, -dt), projectPosition(q, -dt));
    const after = distanceM(projectPosition(p, dt), projectPosition(q, dt));
    expect(relativeGeometry(p, q).closureRateMps).toBeCloseTo((before - after) / (2 * dt), 1);
  });

  it('returns zeros for coincident tracks', () => {
    expect(relativeGeometry(a, a)).toEqual({
      rangeM: 0,
      bearingDeg: 0,
      reciprocalBearingDeg: 0,
      closureRateMps: 0,
    });
  });
});

const WGS84_REFERENCE = [
  { lat: 0, lon: 4, azimuth: 0, distance: 10000, lat2: 0.090436947, lon2: 4.0, bearing: 0.0 },
  { lat: 0, lon: 4, azimuth: 0, distance: 500000, lat2: 4.521753234, lon2: 4.0, bearing: 0.0 },
  { lat: 0, lon: 4, azimuth: 0, distance: 8000000, lat2: 72.070533931, lon2: 4.0, bearing: 0.0 },
  { lat: 0, lon: 4, azimuth: 45, distance: 10000, lat2: 0.063948566, lon2: 4.063520509, bearing: 45.0 },
  { lat: 0, lon: 4, azimuth: 45, distance: 500000, lat2: 3.195745413, lon2: 7.179301085, bearing: 45.0 },
  { lat: 0, lon: 4, azimuth: 45, distance: 8000000, lat2: 42.373808385, lon2: 69.228211069, bearing: 45.0 },
  { lat: 0, lon: 4, azimuth: 90, distance: 10000, lat2: 0.0, lon2: 4.089831528, bearing: 90.0 },
  { lat: 0, lon: 4, azimuth: 90, distance: 500000, lat2: 0.0, lon2: 8.491576421, bearing: 90.0 },
  { lat: 0, lon: 4, azimuth: 90, distance: 8000000, lat2: 0.0, lon2: 75.86522273, bearing: 90.0 },
  { lat: 0, lon: 4, azimuth: 135, distance: 10000, lat2: -0.063948566, lon2: 4.063520509, bearing: 135.0 },
  { lat: 0, lon: 4, azimuth: 135, distance: 500000, lat2: -3.195745413, lon2: 7.179301085, bearing: 135.0 },
  { lat: 0, lon: 4, azimuth: 135, distance: 8000000, lat2: -42.373808385, lon2: 69.228211069, bearing: 135.0 },
  { lat: 52, lon: 4, azimuth: 0, distance: 10000, lat2: 52.089872932, lon2: 4.0, bearing: 0.0 },
  { lat: 52, lon: 4, azimuth: 0, distance: 500000, lat2: 56.491983503, lon2: 4.0, bearing: 0.0 },
  { lat: 52, lon: 4, azimuth: 0, distance: 8000000, lat2: 56.287620078, lon2: -176.0, bearing: 0.0 },
  { lat: 52, lon: 4, azimuth: 45, distance: 10000, lat2: 52.063504831, lon2: 4.103105674, bearing: 45.0 },
  { lat: 52, lon: 4, azimuth: 45, distance: 500000, lat2: 55.054000733, lon2: 9.535170574, bearing: 45.0 },
  { lat: 52, lon: 4, azimuth: 45, distance: 8000000, lat2: 41.301381023, lon2: 120.572330994, bearing: 45.0 },
  { lat: 52, lon: 4, azimuth: 90, distance: 10000, lat2: 51.99991001, lon2: 4.145606807, bearing: 90.0 },
  { lat: 52, lon: 4, azimuth: 90, distance: 500000, lat2: 51.775695772, lon2: 11.256194124, bearing: 90.0 },
  { lat: 52, lon: 4, azimuth: 90, distance: 8000000, lat2: 14.109740628, lon2: 82.525397915, bearing: 90.0 },
  { lat: 52, lon: 4, azimuth: 135, distance: 10000, lat2: 51.936404489, lon2: 4.102814082, bearing: 135.0 },
  { lat: 52, lon: 4, azimuth: 135, distance: 500000, lat2: 48.71806286, lon2: 8.805490227, bearing: 135.0 },
  { lat: 52, lon: 4, azimuth: 135, distance: 8000000, lat2: -9.969947306, lon2: 46.970027876, bearing: 135.0 },
  { lat: 70, lon: 4, azimuth: 0, distance: 10000, lat2: 70.089635781, lon2: 4.0, bearing: 0.0 },
  { lat: 70, lon: 4, azimuth: 0, distance: 500000, lat2: 74.480746826, lon2: 4.0, bearing: 0.0 },
  { lat: 70, lon: 4, azimuth: 0, distance: 8000000, lat2: 38.24732436, lon2: -176.0, bearing: 0.0 },
  { lat: 70, lon: 4, azimuth: 45, distance: 10000, lat2: 70.063285613, lon2: 4.185735299, bearing: 45.0 },
  { lat: 70, lon: 4, azimuth: 45, distance: 500000, lat2: 72.885119201, lon2: 14.812271026, bearing: 45.0 },
  { lat: 70, lon: 4, azimuth: 45, distance: 8000000, lat2: 31.549388073, lon2: 131.932821643, bearing: 45.0 },
  { lat: 70, lon: 4, azimuth: 90, distance: 10000, lat2: 69.999807512, lon2: 4.261870758, bearing: 90.0 },
  { lat: 70, lon: 4, azimuth: 90, distance: 500000, lat2: 69.524421882, lon2: 16.897968607, bearing: 90.0 },
  { lat: 70, lon: 4, azimuth: 90, distance: 8000000, lat2: 16.950778699, lon2: 87.548074608, bearing: 90.0 },
  { lat: 70, lon: 4, azimuth: 135, distance: 10000, lat2: 69.936521441, lon2: 4.184610584, bearing: 135.0 },
  { lat: 70, lon: 4, azimuth: 135, distance: 500000, lat2: 66.623455429, lon2: 11.999885406, bearing: 135.0 },
  { lat: 70, lon: 4, azimuth: 135, distance: 8000000, lat2: 3.417834744, lon2: 46.296651271, bearing: 135.0 },
];

describe('agreement with GeographicLib WGS84 reference values', () => {
  it.each(WGS84_REFERENCE)(
    'lat $lat azimuth $azimuth distance $distance',
    ({ lat, lon, azimuth, distance, lat2, lon2, bearing }) => {
      const from = { lat, lon };
      const to = { lat: lat2, lon: lon2 };
      expect(distanceM(from, to)).toBeCloseTo(distance, 2);
      const gotBearing = initialBearingDeg(from, to);
      expect(Math.abs(((gotBearing - bearing + 540) % 360) - 180)).toBeLessThan(1e-6);
      const dest = destinationPoint(from, azimuth, distance);
      expect(dest.lat).toBeCloseTo(lat2, 7);
      expect(dest.lon).toBeCloseTo(lon2, 7);
    },
  );
});

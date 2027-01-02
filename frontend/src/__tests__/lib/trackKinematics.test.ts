import { describe, expect, it } from 'vitest';
import { distanceM } from '@/lib/trackKinematics';

const equatorQuarter = 10018754.171394622;
const meridianQuarter = 10001965.729312724;

describe('geodesic distance', () => {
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
});

const WGS84_REFERENCE = [
  { lat: 0, lon: 4, distance: 10000, lat2: 0.090436947, lon2: 4.0 },
  { lat: 0, lon: 4, distance: 500000, lat2: 4.521753234, lon2: 4.0 },
  { lat: 0, lon: 4, distance: 8000000, lat2: 72.070533931, lon2: 4.0 },
  { lat: 0, lon: 4, distance: 10000, lat2: 0.063948566, lon2: 4.063520509 },
  { lat: 0, lon: 4, distance: 500000, lat2: 3.195745413, lon2: 7.179301085 },
  { lat: 0, lon: 4, distance: 8000000, lat2: 42.373808385, lon2: 69.228211069 },
  { lat: 0, lon: 4, distance: 10000, lat2: 0.0, lon2: 4.089831528 },
  { lat: 0, lon: 4, distance: 500000, lat2: 0.0, lon2: 8.491576421 },
  { lat: 0, lon: 4, distance: 8000000, lat2: 0.0, lon2: 75.86522273 },
  { lat: 0, lon: 4, distance: 10000, lat2: -0.063948566, lon2: 4.063520509 },
  { lat: 0, lon: 4, distance: 500000, lat2: -3.195745413, lon2: 7.179301085 },
  { lat: 0, lon: 4, distance: 8000000, lat2: -42.373808385, lon2: 69.228211069 },
  { lat: 52, lon: 4, distance: 10000, lat2: 52.089872932, lon2: 4.0 },
  { lat: 52, lon: 4, distance: 500000, lat2: 56.491983503, lon2: 4.0 },
  { lat: 52, lon: 4, distance: 8000000, lat2: 56.287620078, lon2: -176.0 },
  { lat: 52, lon: 4, distance: 10000, lat2: 52.063504831, lon2: 4.103105674 },
  { lat: 52, lon: 4, distance: 500000, lat2: 55.054000733, lon2: 9.535170574 },
  { lat: 52, lon: 4, distance: 8000000, lat2: 41.301381023, lon2: 120.572330994 },
  { lat: 52, lon: 4, distance: 10000, lat2: 51.99991001, lon2: 4.145606807 },
  { lat: 52, lon: 4, distance: 500000, lat2: 51.775695772, lon2: 11.256194124 },
  { lat: 52, lon: 4, distance: 8000000, lat2: 14.109740628, lon2: 82.525397915 },
  { lat: 52, lon: 4, distance: 10000, lat2: 51.936404489, lon2: 4.102814082 },
  { lat: 52, lon: 4, distance: 500000, lat2: 48.71806286, lon2: 8.805490227 },
  { lat: 52, lon: 4, distance: 8000000, lat2: -9.969947306, lon2: 46.970027876 },
  { lat: 70, lon: 4, distance: 10000, lat2: 70.089635781, lon2: 4.0 },
  { lat: 70, lon: 4, distance: 500000, lat2: 74.480746826, lon2: 4.0 },
  { lat: 70, lon: 4, distance: 8000000, lat2: 38.24732436, lon2: -176.0 },
  { lat: 70, lon: 4, distance: 10000, lat2: 70.063285613, lon2: 4.185735299 },
  { lat: 70, lon: 4, distance: 500000, lat2: 72.885119201, lon2: 14.812271026 },
  { lat: 70, lon: 4, distance: 8000000, lat2: 31.549388073, lon2: 131.932821643 },
  { lat: 70, lon: 4, distance: 10000, lat2: 69.999807512, lon2: 4.261870758 },
  { lat: 70, lon: 4, distance: 500000, lat2: 69.524421882, lon2: 16.897968607 },
  { lat: 70, lon: 4, distance: 8000000, lat2: 16.950778699, lon2: 87.548074608 },
  { lat: 70, lon: 4, distance: 10000, lat2: 69.936521441, lon2: 4.184610584 },
  { lat: 70, lon: 4, distance: 500000, lat2: 66.623455429, lon2: 11.999885406 },
  { lat: 70, lon: 4, distance: 8000000, lat2: 3.417834744, lon2: 46.296651271 },
];

describe('agreement with GeographicLib WGS84 reference values', () => {
  it.each(WGS84_REFERENCE)(
    'from $lat,$lon to $lat2,$lon2 is $distance m',
    ({ lat, lon, distance, lat2, lon2 }) => {
      const from = { lat, lon };
      const to = { lat: lat2, lon: lon2 };
      expect(distanceM(from, to)).toBeCloseTo(distance, 2);
    },
  );
});

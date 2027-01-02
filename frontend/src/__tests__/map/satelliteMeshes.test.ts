import { describe, expect, it } from 'vitest';
import { buildSatelliteMesh, meshForMission, meshForSatellite, SATELLITE_MESHES } from '@/components/map/satelliteMeshes';
import { satelliteObjects } from '@/components/map/altitudeObjectsLayer';

describe('satellite models', () => {
  it.each(SATELLITE_MESHES.map((k) => [k]))('%s is a sound, light mesh', (kind) => {
    const m = buildSatelliteMesh(kind);
    expect(m.length).toBeGreaterThan(0);
    expect(m.length % 21).toBe(0); // whole triangles of 7-number vertices
    expect(m.length / 21).toBeLessThan(2000);
    for (let i = 0; i < m.length; i += 7) {
      expect(Number.isFinite(m[i] + m[i + 1] + m[i + 2] + m[i + 6])).toBe(true);
      expect(Math.max(Math.abs(m[i]), Math.abs(m[i + 1]), Math.abs(m[i + 2]))).toBeLessThanOrEqual(1.15);
      expect(Math.hypot(m[i + 3], m[i + 4], m[i + 5])).toBeCloseTo(1, 3);
    }
  });

  it('gives each kind of mission its own shape, and unknown ones the general shape', () => {
    const missions = ['navigation', 'military_recon', 'commercial_imaging', 'earth_observation', 'weather', 'sar', 'sigint', 'military_comms', 'early_warning', 'science', 'starlink', 'military'];
    expect(new Set(missions.map(meshForMission)).size).toBe(missions.length);
    expect(meshForMission('constructor')).toBe('satellite');
    expect(meshForMission(undefined)).toBe('satellite');
  });

  it('knows famous spacecraft by name', () => {
    expect(meshForSatellite('science', 'HST')).toBe('satScope');
    expect(meshForSatellite('weather', 'GOES 19')).toBe('satGeo');
    expect(meshForSatellite('weather', 'METEOSAT-11 (MSG-4)')).toBe('satWeather');
    expect(meshForSatellite('weather', 'CYGFM05')).toBe('satGull');
    expect(meshForSatellite('navigation', 'COSMOS 2545 (760)')).toBe('satGlonass');
    expect(meshForSatellite('navigation', 'GPS BIII-1  (PRN 04)')).toBe('satNav');
    expect(meshForSatellite('navigation', 'BEIDOU-3 M19 (C41)')).toBe('satGalileo');
    expect(meshForSatellite('sar', 'CALSPHERE 1')).toBe('satSphere');
    expect(meshForSatellite('science', 'SWARM A')).toBe('satRoof');
  });

  it('the satellite feed picks the shape from the mission', () => {
    const f = (id: number, mission: string, name = 'X') => ({
      type: 'Feature' as const,
      properties: { id, mission, name, alt_km: 500 },
      geometry: { type: 'Point' as const, coordinates: [0, 0] },
    });
    const objs = satelliteObjects({
      type: 'FeatureCollection',
      features: [f(1, 'navigation'), f(2, 'weather'), f(25544, 'space_station', 'ISS')],
    });
    expect(objs.map((o) => o.mesh)).toEqual(['satNav', 'satWeather', 'station']);
  });
});

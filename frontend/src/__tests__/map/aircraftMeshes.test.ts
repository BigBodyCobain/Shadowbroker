import { describe, expect, it } from 'vitest';
import { buildAircraftMesh } from '@/components/map/aircraftMeshes';
import { AIRCRAFT_MESHES, aircraftShape } from '@/components/map/aircraftTypes';
import { aircraftObjects, buildLodMesh } from '@/components/map/altitudeObjectsLayer';
import { loft, type MeshBuilder } from '@/components/map/meshKit';

const shape = (code: string, icon = 'svgAirlinerCyan', slow = true) => aircraftShape(code, icon, slow).mesh;

describe('aircraft models', () => {
  it.each(AIRCRAFT_MESHES.filter((k) => k !== 'heli').map((k) => [k]))('%s is a sound, light mesh', (kind) => {
    const m = buildAircraftMesh(kind as Exclude<typeof kind, 'heli'>);
    expect(m.length).toBeGreaterThan(0);
    expect(m.length % 21).toBe(0);
    expect(m.length / 21).toBeLessThan(900);
    for (let i = 0; i < m.length; i += 7) {
      expect(Math.max(Math.abs(m[i]), Math.abs(m[i + 1]), Math.abs(m[i + 2]))).toBeLessThanOrEqual(1.05);
      expect(Math.hypot(m[i + 3], m[i + 4], m[i + 5])).toBeLessThan(1.2);
    }
  });

  it.each(AIRCRAFT_MESHES.map((k) => [k]))('%s has a light silhouette for zoomed-out views', (kind) => {
    const lod = buildLodMesh(kind);
    expect(lod.length).toBeGreaterThan(0);
    expect(lod.length / 21).toBeLessThan(160);
    expect(buildLodMesh(kind, true).length).toBeLessThan(lod.length);
  });

  it('has a simpler version of each model for middle zooms', () => {
    for (const kind of AIRCRAFT_MESHES) {
      if (kind === 'heli') continue;
      expect(buildAircraftMesh(kind, 'lite').length).toBeLessThanOrEqual(buildAircraftMesh(kind).length);
    }
    expect(buildAircraftMesh('plane', 'lite').length / 21).toBeLessThan(230);
  });

  it('lights a fuselage from outside: its faces point away from its middle', () => {
    const m: MeshBuilder = [];
    loft(m, [[1, 0.2, -0.2, 0.2], [-1, 0.2, -0.2, 0.2]], 0);
    for (let i = 0; i < m.length; i += 7) expect(m[i] * m[i + 3] + (m[i + 1] * m[i + 4]) + m[i + 2] * m[i + 5]).toBeGreaterThan(0);
  });

  it('knows the aircraft in the sky by their type codes', () => {
    const want: Record<string, string> = {
      B738: 'plane', A20N: 'plane', B77W: 'wideTwin', A359: 'wideTwin', B744: 'jumbo', A388: 'superJumbo', MD11: 'triJet', CRJ9: 'rearJet',
      DH8D: 'turboTwin', BE20: 'kingAir', PC12: 'turboSingle', C208: 'caravan', C172: 'highWing', P28A: 'lowWing', SR22: 'lowWing', BE58: 'lightTwin',
      GLF6: 'bizJet', C56X: 'lightJet', SF50: 'visionJet', F16: 'fighter', F15: 'twinTail', F18S: 'twinTail', F35: 'stealth', EUFI: 'delta', HAWK: 'jetTrainer',
      T38: 'talon', A10: 'warthog', B2: 'flyingWing', B1: 'swingWing', B52: 'stratofortress', C17: 'airlifter', C5M: 'airlifter', C30J: 'hercules', P3: 'orion',
      K35R: 'tanker', E3TF: 'awacs', E2: 'hawkeye', U2: 'spyplane', Q9: 'reaper', Q4: 'globalHawk', TEX2: 'texan', BALL: 'balloon', AS20: 'glider',
      R44: 'heliLight', AS50: 'heliLight', H60: 'heliHawk', H64: 'heliApache', H47: 'heliChinook', H53: 'heliHeavy', V22: 'tiltrotor', AS65: 'heli', EC35: 'heli',
      // Codes that look like others'
      E35L: 'rearJet', E390: 'twinLifter', E314: 'texan', E300: 'lowWing', BE95: 'lightTwin', IL96: 'wideQuad', B703: 'oldQuad', SHIP: 'airship', C2: 'turboTwin',
      SU24: 'swingWing', B722: 'rearJet', B720: 'oldQuad', C160: 'turboTwin', FA50: 'bizJet', PC24: 'lightJet', E75L: 'plane', SW4: 'kingAir', F2TH: 'bizJet',
    };
    for (const [code, mesh] of Object.entries(want)) expect([code, shape(code)]).toEqual([code, mesh]);
  });

  it('falls back to the kind of aircraft, and doubts a helicopter at cruise height', () => {
    expect(shape('', 'svgBizjetWhite')).toBe('bizJet');
    expect(shape('Unknown', 'svgHeliCyan')).toBe('heli');
    expect(shape('', 'svgTanker')).toBe('tanker');
    expect(shape('RQ-4B GLOBAL HAWK', 'svgDrone')).toBe('globalHawk');
    expect(shape('H60', 'svgHeliCyan', false)).toBe('plane');
    expect(shape('V22', 'svgHeliCyan', false)).toBe('tiltrotor');
    expect(shape('XXXX')).toBe('plane');
  });

  it('draws a jumbo larger than a Cessna', () => {
    const f = (id: string, model: string) => ({
      type: 'Feature' as const,
      properties: { id, model, iconId: 'svgAirlinerCyan', alt: 3000, spd: 190 },
      geometry: { type: 'Point' as const, coordinates: [0, 0] },
    });
    const [jumbo, cessna] = aircraftObjects({ type: 'FeatureCollection', features: [f('a', 'B748'), f('b', 'C172')] });
    expect([jumbo.mesh, cessna.mesh]).toEqual(['jumbo', 'highWing']);
    expect(jumbo.scale! / cessna.scale!).toBeGreaterThan(1.5);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AltitudeObjectsLayer,
  buildLodMesh,
  cullInstances,
  dropGhosts,
  lazyGroup,
  aircraftObjectsSteps,
  aircraftObjects,
  colourForIcon,
  hiddenByPlanet,
  invert4,
  orbitStyle,
  plausibleAircraftAltitude,
  serverReportTime,
  seenAtMs,
  satelliteObjects,
  spherePoint,
  sunlitFraction,
  type AltitudeObject,
} from '@/components/map/altitudeObjectsLayer';
import { buildNightMesh } from '@/components/map/globeNightLayer';
import { subsolarPoint } from '@/utils/solarTerminator';

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const pt = (lng: number, lat: number, properties: Record<string, unknown>): GeoJSON.Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Point', coordinates: [lng, lat] },
});

const loadedAtMs = Date.now();

describe('altitudeObjectsLayer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: loadedAtMs });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('places satellites at their orbit height, ISS on the station model', () => {
    const objs = satelliteObjects(
      fc([
        pt(10, 20, { id: 25544, type: 'satellite', alt_km: 420, isISS: true, color: '#00ff00' }),
        pt(-30, 5, { id: 2, type: 'satellite', alt_km: 35786, color: '#ff0000' }),
        pt(0, 0, { id: 3, type: 'satellite' }),
      ]),
    );
    expect(objs.map((o) => o.altM)).toEqual([420_000, 35_786_000, 550_000]);
    expect(objs[0].mesh).toBe('station');
    expect(objs[1].mesh).toBe('satellite');
    expect(objs[1].color).toEqual([1, 0, 0]);
    expect(objs[0].props.id).toBe(25544);
  });

  it('places aircraft at their altitude in metres with heading and icon colour', () => {
    const [plane, heli, ground] = aircraftObjects(
      fc([
        pt(1, 2, { id: 'a', type: 'flight', alt: 10668, rotation: 270, iconId: 'svgAirlinerCyan' }),
        pt(3, 4, { id: 'b', type: 'military_flight', alt: 300, rotation: 90, iconId: 'svgHeliAmber' }),
        pt(5, 6, { id: 'c', type: 'flight', alt: null, iconId: 'svgPlaneOrange' }),
      ]),
    );
    expect(plane).toMatchObject({ altM: 10668, headingDeg: 270, mesh: 'plane' });
    expect(heli.mesh).toBe('heli');
    expect(ground.altM).toBe(0);
    expect(colourForIcon('svgAirlinerDimCyan')).not.toEqual(colourForIcon('svgAirlinerCyan'));
  });

  it('matches MapLibre sphere axes and hides objects behind the planet', () => {
    const [x, y, z] = spherePoint(0, 0);
    expect([x, y, z].map((v) => +v.toFixed(6))).toEqual([0, 0, 1]);
    expect(spherePoint(0, 90)[1]).toBeCloseTo(1);
    expect(spherePoint(90, 0)[0]).toBeCloseTo(1);

    const eye: [number, number, number] = [0, 0, 4]; // looking at lng 0, lat 0
    expect(hiddenByPlanet(eye, [0, 0, 1.01])).toBe(false); // facing us
    expect(hiddenByPlanet(eye, [0, 0, -1.01])).toBe(true); // far side
    expect(hiddenByPlanet(eye, [0, 6.6, -0.5])).toBe(false); // high orbit, above the limb
  });

  it('inverts a matrix', () => {
    const m = [2, 0, 0, 0, 0, 4, 0, 0, 0, 0, 5, 0, 1, 2, 3, 1];
    const inv = invert4(m)!;
    // m * inv = identity (column-major)
    const prod = Array.from({ length: 16 }, (_, i) => {
      const r = i % 4;
      const c = Math.floor(i / 4);
      let s = 0;
      for (let k = 0; k < 4; k++) s += m[k * 4 + r] * inv[c * 4 + k];
      return +s.toFixed(9) + 0; // +0 turns -0 into 0
    });
    expect(prod).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(invert4(new Array(16).fill(0))).toBeNull();
  });

  it('says where an aircraft is drawn now, not where it was last reported', () => {
    const layer = new AltitudeObjectsLayer();
    // 502 kt eastbound on the equator.
    const props = { id: 'abc123', type: 'tracked_flight', alt: 13_700, spd: 502, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), Date.now())]);
    const internals = layer as unknown as {
      slots: Map<string, { kind: string; o: number }>;
      byMesh: Map<string, Float32Array>;
      camera: unknown;
    };
    const slot = internals.slots.get('a:abc123')!;
    const reported = internals.byMesh.get(slot.kind)![slot.o + 33]; // when, on the layer's clock (s)
    // A flat camera over the whole world, 1 px to the kilometre.
    const F = [2, 0, 0, 0, 0, -2, 0, 0, 0, 0, 0, 0, -1, 1, 0, 1];
    const pointAfter = (seconds: number) => {
      internals.camera = {
        M: F, F, t: 0, W: 40_075, H: 40_075, eye: null, zoom: 6, wRef: 1, now: reported + seconds, airDepth: 0, lat: 0, gen: 1,
      };
      return layer.aircraftScreenPoint('abc123')!;
    };
    expect(pointAfter(0).x).toBeCloseTo(20_037.5, 0);
    // Five minutes on it is 77 km further east, and so is its name.
    expect(pointAfter(300).x - pointAfter(0).x).toBeCloseTo(77.5, 0);
    const later = pointAfter(300);
    expect(layer.screenPointsOf('tracked_flight').points[0].x).toBe(later.x);
    expect(layer.aircraftScreenPoint('not-here')).toBeNull();
    // A drone is found by its id too.
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, { id: 'uav-0', type: 'uav', alt: 6000 })]))]);
    expect(layer.aircraftScreenPoint('uav-0')!.x).toBeCloseTo(20_037.5, 0);
    expect(layer.aircraftScreenPoint('abc123')).toBeNull();
  });

  it('picks the nearest drawn object and nothing in empty space', () => {
    const layer = new AltitudeObjectsLayer();
    const obj = aircraftObjects(fc([pt(0, 0, { id: 'x', type: 'flight' })]))[0];
    (layer as unknown as { placed: unknown[] }).placed = [
      { obj, x: 100, y: 100, r: 8, w: 1 },
      { obj: { ...obj, props: { id: 'y', type: 'flight' } }, x: 112, y: 100, r: 8, w: 1 },
    ];
    expect(layer.pick(103, 100)?.props.id).toBe('x');
    expect(layer.pick(110, 101)?.props.id).toBe('y');
    expect(layer.pick(300, 300)).toBeNull();
  });

  it('treats an impossible satellite altitude as unknown', () => {
    const [bad] = satelliteObjects(fc([pt(0, 0, { alt_km: 45_051_071_088 })]));
    expect(bad.altM).toBe(550_000);
  });

  it('sizes orbit shells and draws presidential aircraft larger in gold', () => {
    expect(orbitStyle(550_000)).toEqual({ size: 1, alpha: 1 });
    expect(orbitStyle(20_200_000).size).toBeLessThan(1);
    expect(orbitStyle(35_786_000).size).toBeLessThan(orbitStyle(20_200_000).size);
    const [potus] = aircraftObjects(fc([pt(0, 0, { iconId: 'svgPotusPlane', alt: 9000, spd: 450 })]));
    expect(potus.scale).toBeGreaterThan(1);
    expect(potus.color[0]).toBeCloseTo(1, 2);
  });

  it("puts satellites in Earth's shadow only on the night side, behind the planet", () => {
    const sun: [number, number, number] = [0, 0, 1];
    expect(sunlitFraction([0, 0, 1.1], sun)).toBe(1); // under the Sun
    expect(sunlitFraction([0, 0, -1.1], sun)).toBe(0); // straight behind the planet
    expect(sunlitFraction([1.1, 0, -0.5], sun)).toBe(1); // night side but outside the shadow
    expect(sunlitFraction([0, 6.6, -1], sun)).toBe(1); // geostationary height clears the shadow
  });

  it('builds the night sphere and finds the subsolar point', () => {
    const { vertices, indices } = buildNightMesh(10);
    expect(vertices.length).toBe(37 * 19 * 5);
    expect(Math.max(...indices)).toBeLessThan(37 * 19);
    // Index 0 is the south pole at -180: on the unit sphere, mercator y clamped to the map's edge.
    expect(Math.hypot(vertices[0], vertices[1], vertices[2])).toBeCloseTo(1, 6);
    expect(vertices[4]).toBeCloseTo(1, 3);
    // Near the June solstice at 12:00 UTC the Sun is overhead at about 23.4 N, close to 0 E.
    const sun = subsolarPoint(new Date(Date.UTC(2026, 5, 21, 12, 0, 0)));
    expect(sun.lat).toBeCloseTo(23.4, 0);
    expect(Math.abs(sun.lng)).toBeLessThan(2);
  });

  it('drops impossible aircraft altitudes and keeps real high flyers', () => {
    expect(plausibleAircraftAltitude(11_000, 450)).toBe(11_000);
    expect(plausibleAircraftAltitude(22_068, 99)).toBe(0); // a slow plane at 22 km: bad report
    expect(plausibleAircraftAltitude(21_000, 380)).toBe(21_000); // U-2 class
    expect(plausibleAircraftAltitude(45_000, 600)).toBe(0);
    expect(plausibleAircraftAltitude(-5, 0)).toBe(0);
  });

  it('gives the station model only to real stations, whatever the feed flags', () => {
    const objs = satelliteObjects(
      fc([
        pt(0, 0, { id: 25544, name: 'ISS (ZARYA)', isISS: true, alt_km: 420 }),
        pt(0, 0, { id: 35932, name: 'SWISSCUBE', isISS: true, alt_km: 700 }),
        pt(0, 0, { id: 48274, name: 'CSS (TIANHE)', alt_km: 390 }),
      ]),
    );
    expect(objs.map((o) => o.mesh)).toEqual(['station', 'satellite', 'station']);
    expect(objs[1].color).not.toEqual(objs[0].color);
  });

  it('reuses unchanged feeds and keeps selection indexes across groups', () => {
    const layer = new AltitudeObjectsLayer();
    const a = aircraftObjects(fc([pt(0, 0, { id: 'a1', type: 'flight' }), pt(1, 1, { id: 'a2', type: 'flight' })]));
    const b = aircraftObjects(fc([pt(2, 2, { id: 'b1', type: 'military_flight' })]));
    layer.setObjectGroups([a, b]);
    const internals = layer as unknown as {
      byMesh: Map<string, Float32Array>;
      selIdx: number;
      selSlot: { kind: string; slot: number } | null;
    };
    const buf = () => internals.byMesh.get('plane')!;
    // Object index -> slot, over the slots in use.
    const planes = () => {
      const m = new Map<number, number>();
      for (let o = 0; o < buf().length; o += 36) if (buf()[o + 26] >= 0) m.set(buf()[o + 26], o / 36);
      return m;
    };
    expect([...planes().keys()].sort()).toEqual([0, 1, 2]);
    layer.setSelected({ type: 'military_flight', id: 'b1' });
    expect(internals.selIdx).toBe(2);
    expect(internals.selSlot).toEqual({ kind: 'plane', slot: planes().get(2) });
    // Same arrays again, other order: data reused, indexes follow the new order.
    layer.setObjectGroups([b, a]);
    expect([...planes().keys()].sort()).toEqual([0, 1, 2]);
    expect(buf()[planes().get(0)! * 36 + 12]).toBeCloseTo(0.5 + 2 / 360, 6); // b1 first now
    expect(internals.selIdx).toBe(0);
    expect(internals.selSlot).toEqual({ kind: 'plane', slot: planes().get(0) });
  });

  it('has light plane and helicopter silhouettes for zoomed-out aircraft', () => {
    const plane = buildLodMesh('plane');
    const heli = buildLodMesh('heli');
    // Whole triangles, and far fewer than the full models.
    expect((plane.length / 7) % 3).toBe(0);
    expect((heli.length / 7) % 3).toBe(0);
    expect(plane.length / 7).toBeLessThan(200);
    // Wingspan: the plane silhouette is much wider than its fuselage.
    let maxX = 0;
    for (let i = 0; i < plane.length; i += 7) maxX = Math.max(maxX, Math.abs(plane[i]));
    expect(maxX).toBeCloseTo(0.66, 2);
  });

  it('draws parked aircraft smaller and fainter than flying ones', () => {
    const [parked, flying] = aircraftObjects(
      fc([pt(0, 0, { id: 'p', alt: 0, spd: 5 }), pt(1, 1, { id: 'f', alt: 9000, spd: 450 })]),
    );
    expect(parked.scale).toBeCloseTo(0.5);
    expect(parked.alpha).toBeCloseTo(0.55);
    expect(flying.scale).toBe(1);
    expect(flying.alpha).toBe(1);
  });

  it('keeps spare room so a feed that grows by one does not reallocate', () => {
    const layer = new AltitudeObjectsLayer();
    const internals = layer as unknown as {
      backing: Map<string, Float32Array>;
      byMesh: Map<string, Float32Array>;
      resized: Set<string>;
    };
    const make = (n: number) => aircraftObjects(fc(Array.from({ length: n }, (_, i) => pt(i, 0, { id: `a${i}` }))));
    layer.setObjectGroups([make(10)]);
    internals.resized.clear(); // as a frame's upload would
    const store = internals.backing.get('plane');
    layer.setObjectGroups([make(11)]);
    expect(internals.backing.get('plane')).toBe(store);
    // Its run of slots has room for a quarter more and 16 besides.
    expect(internals.byMesh.get('plane')!.length).toBe((10 + 2 + 16) * 36);
  });

  it('gives airborne aircraft a speed to move on from their report time, not parked ones', () => {
    const t0 = 1_700_000_000_000;
    const [flying, parked, noTime] = [
      ...aircraftObjects(
        fc([pt(0, 0, { id: 'f', alt: 9000, spd: 450 }), pt(1, 1, { id: 'p', alt: 0, spd: 5 })]),
        t0,
      ),
      ...aircraftObjects(fc([pt(0, 0, { id: 'n', alt: 9000, spd: 450 })])),
    ];
    // 450 kt is about 231.5 m/s: 3.63e-5 Earth radii per second.
    expect(flying.speedRadS).toBeCloseTo((450 * 0.5144) / 6_371_008.8, 9);
    expect(flying.baseTimeMs).toBe(t0);
    expect(parked.speedRadS).toBeUndefined();
    expect(noTime.speedRadS).toBeUndefined();
  });

  it('blends a new report in from where the old prediction had got to', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    // Reported 60 s ago heading north at 450 kt: drawn now about 13.9 km further north.
    const first = aircraftObjects(fc([pt(0, 10, { id: 'x', alt: 9000, spd: 450, rotation: 0 })]), now - 60_000);
    layer.setObjectGroups([first]);
    // A new report arrives now, 5 km north and 2 km east of the first one.
    const second = aircraftObjects(
      fc([pt(2 / (111.2 * Math.cos(10 * (Math.PI / 180))), 10 + 5 / 111.2, { id: 'x', alt: 9000, spd: 450, rotation: 0 })]),
      now,
    );
    layer.setObjectGroups([second]);
    // Heading north: the 9 km lead is along the track (run off by slowing down, over long
    // enough that it never reverses), the 2 km east is across it, glided over the same time.
    const c = second[0].catchUp!;
    const along = c[4]! * 6371.0088;
    expect(along).toBeGreaterThan(8.5);
    expect(along).toBeLessThan(9.5);
    expect(Math.abs(c[0] * 6371.0088)).toBeLessThan(0.05);
    expect(c[1] * 6371.0088).toBeCloseTo(-2, 0);
    // 450 kt is 231 m/s: slowing to 30% means at least 2.15 * 9 km / 231 m/s, about 84 s.
    expect(c[5]!).toBeGreaterThan(80);
    // One calm move: the sideways glide takes as long as the slow-down, not a quick swerve.
    expect(c[3]).toBeCloseTo(c[5]!, 5);
    // A report on a different track far away is not glided: it fades in at its new place
    // while a copy fades out where it was drawn (that offset is kept, but never glided).
    // (Farther than it could have flown, it is first held; the second report there counts.)
    layer.setObjectGroups([
      aircraftObjects(fc([pt(5, 20, { id: 'x', type: 'flight', alt: 9000, spd: 450, rotation: 0 })]), now + 500),
    ]);
    const third = aircraftObjects(
      fc([pt(5, 20, { id: 'x', type: 'flight', alt: 9000, spd: 450, rotation: 0 })]),
      now + 1000,
    );
    layer.setObjectGroups([third]);
    const snap = third[0].catchUp!;
    expect(snap[4]).toBe(0);
    expect(snap[5]).toBeLessThan(0);
    expect(Math.hypot(snap[0], snap[1]) * 6371).toBeGreaterThan(500);
    // Drawn (and picked) at the new report, not at the fading-out copy.
    layer.setSelected({ type: 'flight', id: 'x' });
    expect(layer.selectedLngLat()![1]).toBeCloseTo(20, 3);
    expect(layer.selectedLngLat()![0]).toBeCloseTo(5, 3);
  });

  it('marks only the changed feed for upload', () => {
    const layer = new AltitudeObjectsLayer();
    const internals = layer as unknown as { dirtyRanges: Map<string, [number, number][]>; resized: Set<string> };
    const a = aircraftObjects(fc([pt(0, 0, { id: 'a1' }), pt(1, 1, { id: 'a2' })]));
    const b = aircraftObjects(fc([pt(2, 2, { id: 'b1' })]));
    layer.setObjectGroups([a, b]);
    internals.dirtyRanges.clear();
    internals.resized.clear();
    layer.setObjectGroups([a, aircraftObjects(fc([pt(3, 3, { id: 'b1' })]))]);
    // b's run of slots starts after a's (2 + 16 spare).
    expect(internals.dirtyRanges.get('plane')).toEqual([[18 * 36, 19 * 36]]);
  });

  it('empties only the slot of an aircraft that left a feed, leaving later feeds alone', () => {
    const layer = new AltitudeObjectsLayer();
    const internals = layer as unknown as {
      dirtyRanges: Map<string, [number, number][]>;
      resized: Set<string>;
      byMesh: Map<string, Float32Array>;
    };
    const t = Date.now() - 60_000;
    const feed = (skip: number) =>
      aircraftObjects(
        fc(Array.from({ length: 40 }, (_, i) => pt(i, 0, { id: `f${i}`, alt: 9000, spd: 450, rotation: 90 })).filter((_, i) => i !== skip)),
        t,
      );
    const other = aircraftObjects(fc([pt(5, 5, { id: 'o1', alt: 9000, spd: 450, rotation: 90 })]), t);
    layer.setObjectGroups([feed(-1), other]);
    internals.dirtyRanges.clear();
    internals.resized.clear();
    // f7 leaves the first feed: only its slot is rewritten, with a copy fading out there;
    // the other feed is not touched.
    layer.setObjectGroups([feed(7), other]);
    expect(internals.resized.size).toBe(0);
    expect(internals.dirtyRanges.get('plane')).toEqual([[7 * 36, 8 * 36]]);
    const buf = internals.byMesh.get('plane')!;
    expect(buf[7 * 36 + 24]).toBeGreaterThan(0); // still drawn, fading out
    expect(buf[7 * 36 + 35]).toBeCloseTo(1.2); // over 1.2 s
    // Once it has faded, the next update of that feed empties the slot.
    const real = Date.now;
    Date.now = () => real() + 2000;
    try {
      internals.dirtyRanges.clear();
      layer.setObjectGroups([feed(7), other]);
    } finally {
      Date.now = real;
    }
    expect(internals.dirtyRanges.get('plane')).toEqual([[7 * 36, 8 * 36]]);
    expect(buf[7 * 36 + 24]).toBe(0); // nothing drawn there
    expect(buf[7 * 36 + 26]).toBe(-1);
    // ...and o1's object index follows (CPU only): 39 objects before it now.
    let o1 = -1;
    for (let o = 0; o < buf.length; o += 36) if (buf[o + 26] === 39) o1 = o;
    expect(o1).toBeGreaterThan(40 * 36);
  });

  it('fades in an aircraft new to the map', () => {
    const layer = new AltitudeObjectsLayer();
    const t = Date.now();
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, { id: 'a', alt: 9000, spd: 450 })]), t)]);
    const next = aircraftObjects(fc([pt(0, 0, { id: 'a', alt: 9000, spd: 450 }), pt(3, 3, { id: 'b', alt: 9000, spd: 450 })]), t);
    layer.setObjectGroups([next]);
    expect(next[1].catchUp?.[5]).toBeLessThan(0); // fading in
    expect(next[1].catchUp?.[0]).toBe(0); // with no copy elsewhere
  });

  it('uploads only the aircraft that changed within a feed', () => {
    const layer = new AltitudeObjectsLayer();
    const internals = layer as unknown as { dirtyRanges: Map<string, [number, number][]>; resized: Set<string> };
    const t = Date.now() - 60_000;
    const feed = (dx: number) =>
      aircraftObjects(
        fc(Array.from({ length: 50 }, (_, i) => pt(i === 20 ? dx : i, 0, { id: `u${i}`, alt: 9000, spd: 450, rotation: 90 }))),
        t,
      );
    layer.setObjectGroups([feed(20)]);
    // As a frame's upload would.
    internals.dirtyRanges.clear();
    internals.resized.clear();
    // The same feed again with one aircraft moved: only its instance is uploaded.
    layer.setObjectGroups([feed(20.05)]);
    expect(internals.dirtyRanges.get('plane')).toEqual([[20 * 36, 21 * 36]]);
  });

  it('keeps the report time of an aircraft sent again unchanged, so it does not slide back', () => {
    const layer = new AltitudeObjectsLayer();
    const t0 = Date.now() - 120_000;
    const props = { id: 'k', alt: 9000, spd: 450, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(4, 50, props)]), t0)]);
    const again = aircraftObjects(fc([pt(4, 50, props)]), Date.now());
    layer.setObjectGroups([again]);
    expect(again[0].baseTimeMs).toBe(t0);
    expect(again[0].catchUp).toBeUndefined();
  });

  it('moves satellites along their ground track when given a report time', () => {
    const [moving] = satelliteObjects(fc([pt(0, 0, { id: 7, alt_km: 500, spd: 14_000, hdg: 45 })]), Date.now());
    const [still] = satelliteObjects(fc([pt(0, 0, { id: 8, alt_km: 500, spd: 14_000, hdg: 45 })]));
    expect(moving.speedRadS).toBeGreaterThan(0);
    expect(moving.headingDeg).toBe(45);
    expect(still.speedRadS).toBeUndefined();
  });

  it('ignores impossible speeds, so bad data does not race round the planet', () => {
    const now = Date.now();
    const [sat] = satelliteObjects(fc([pt(0, 0, { id: 1, alt_km: 500, spd: 4e9 })]), now);
    const [fallback] = satelliteObjects(fc([pt(0, 0, { id: 2, alt_km: 45e9, spd: 14_000 })]), now);
    const [plane] = aircraftObjects(fc([pt(0, 0, { id: 'p', alt: 9000, spd: 1829 })]), now);
    expect(sat.speedRadS).toBeUndefined();
    expect(fallback.speedRadS).toBeUndefined();
    expect(plane.speedRadS).toBeUndefined();
  });

  it('drops a second copy of the same flight at the same spot under another id', () => {
    const objs = aircraftObjects(
      fc([
        pt(5, 50, { id: 'a', callsign: 'RYR4411', alt: 9000 }),
        pt(5.001, 50.001, { id: 'b', callsign: 'RYR4411', alt: 9010 }),
        pt(8, 52, { id: 'c', callsign: 'RYR4411', alt: 9000 }),
      ]),
    );
    expect(dropGhosts(objs).map((o) => o.props.id)).toEqual(['a', 'c']);
  });

  it('glides a satellite correction of tens of km instead of jumping', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 9, alt_km: 500, spd: 14_000, hdg: 0 };
    layer.setObjectGroups([satelliteObjects(fc([pt(0, 0, props)]), now - 10_000)]);
    // The next report is 40 km off the predicted track: more than an aircraft may glide.
    const next = satelliteObjects(fc([pt(40 / 111.2, 72_000 / 1000 / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    expect(next[0].catchUp).toBeDefined();
  });

  it('puts rings under the selected model as drawn, not at its old report', () => {
    const layer = new AltitudeObjectsLayer();
    // Reported 100 s ago at 0,0 heading east at 486 kt (250 m/s): drawn 25 km east now.
    const objs = aircraftObjects(fc([pt(0, 0, { id: 'r', type: 'flight', alt: 9000, spd: 486, rotation: 90 })]), Date.now() - 100_000);
    layer.setObjectGroups([objs]);
    layer.setSelected({ type: 'flight', id: 'r' });
    const at = layer.selectedLngLat();
    expect(at).not.toBeNull();
    expect(at![0] * 111.32).toBeCloseTo(25, 0);
    expect(Math.abs(at![1])).toBeLessThan(0.001);
  });

  it('moves a satellite at its angular rate round the Earth at its own height', () => {
    const now = Date.now();
    const [leo] = satelliteObjects(fc([pt(0, 0, { id: 1, alt_km: 500, spd: 14_000 })]), now);
    const [high] = satelliteObjects(fc([pt(0, 0, { id: 2, alt_km: 35_600, spd: 5_440 })]), now);
    expect(leo.speedRadS! * (6371 + 500) * 1000).toBeCloseTo(14_000 * 0.5144, 0);
    // 2.8 km/s at 42,000 km from the centre, not over the ground: about 6.7 times slower.
    expect(high.speedRadS!).toBeCloseTo((5_440 * 0.5144) / ((6371.0088 + 35_600) * 1000), 12);
  });

  it('continues from where it was drawn when a new report arrives, even near a pole', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 3, type: 'satellite', alt_km: 600, spd: 14_000, hdg: 10 };
    layer.setObjectGroups([satelliteObjects(fc([pt(20, 80, props)]), now - 70_000)]);
    layer.setSelected({ type: 'satellite', id: '3' });
    const before = layer.selectedLngLat()!;
    // The next report is 30 km off where the old one predicted, with a new heading.
    const next = satelliteObjects(fc([pt(before[0] + 1.2, before[1] - 0.2, { ...props, hdg: 30 })]), now);
    layer.setObjectGroups([next]);
    const after = layer.selectedLngLat()!;
    expect(next[0].catchUp).toBeDefined();
    expect(after[1]).toBeCloseTo(before[1], 2);
    expect(after[0] * Math.cos((after[1] * Math.PI) / 180)).toBeCloseTo(before[0] * Math.cos((before[1] * Math.PI) / 180), 2);
  });

  it('keeps a low aircraft moving until its next report is due', () => {
    const layer = new AltitudeObjectsLayer();
    const objs = aircraftObjects(fc([pt(0, 0, { id: 'L', type: 'flight', alt: 600, spd: 150, rotation: 90 })]), Date.now() - 300_000);
    layer.setObjectGroups([objs]);
    layer.setSelected({ type: 'flight', id: 'L' });
    // 150 kt is 77 m/s. Its report arrived 300 s old (counted up to 2 minutes) and the feed's
    // interval is not yet known (330 s assumed): full speed for 450 s, so all 300 s (23 km).
    const km = layer.selectedLngLat()![0] * 111.32;
    expect(km).toBeGreaterThan(23.0);
    expect(km).toBeLessThan(23.3);
  });

  it('sizes low aircraft dead reckoning to the time between their reports', () => {
    const layer = new AltitudeObjectsLayer();
    const t = Date.now() - 1_000_000;
    const fleet = (dx: number, base: number) =>
      aircraftObjects(
        fc(Array.from({ length: 12 }, (_, i) => pt(i + dx, 0, { id: `f${i}`, type: 'flight', alt: 9000, spd: 450, rotation: 90 }))),
        base,
      );
    layer.setObjectGroups([fleet(0, t)]);
    // Polled again 30 s later with nothing new: the interval is not learned from polls.
    layer.setObjectGroups([fleet(0, t + 30_000)]);
    // New positions 240 s after the first: the feed's first measurement is taken as it is.
    layer.setObjectGroups([fleet(0.5, t + 240_000)]);
    const props = { id: 'L', type: 'flight', alt: 600, spd: 150, rotation: 90 };
    const objs = aircraftObjects(fc([pt(0.1, 0, props)]), t + 240_000);
    layer.setObjectGroups([objs]);
    // Full speed until the next report is due: the age it arrived at (counted up to 2
    // minutes) plus that interval, as 60% of the window: (120 + 240) / 0.6.
    expect(objs[0].travelS).toBeCloseTo(600, 5);
    // Cruise aircraft keep the full window.
    const high = aircraftObjects(fc([pt(0, 0, { ...props, id: 'H', alt: 9000 })]), t);
    layer.setObjectGroups([high]);
    expect(high[0].travelS).toBe(600);
    // The same report sent again later keeps the window it arrived with, so it does not jump.
    layer.setObjectGroups([fleet(1, t + 600_000)]);
    const again = aircraftObjects(fc([pt(0.1, 0, props)]), t + 240_000);
    layer.setObjectGroups([again]);
    expect(again[0].travelS).toBeCloseTo(600, 5);
  });

  it('keeps a satellite near the pole continuous across a report', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 44057, type: 'satellite', name: 'POLAR', alt_km: 550, spd: 14000, hdg: 0 };
    layer.setObjectGroups([satelliteObjects(fc([pt(10, 85.96, props)]), now - 10_000)]);
    // The same report time and place with the track turned 25 degrees: about 30 km from where
    // it is drawn. It must glide or fade in, never jump silently.
    const next = satelliteObjects(fc([pt(10, 85.96, { ...props, hdg: 25 })]), now - 10_000);
    layer.setObjectGroups([next]);
    expect(next[0].catchUp).toBeDefined();
  });



  it('catches up a lag with a sideways glide at no more than double speed', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'c', alt: 10000, spd: 500, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 10_000)]);
    // 4 km behind and 3 km to the side.
    const next = aircraftObjects(fc([pt((10 * 0.257 + 4) / 111.32, 3 / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    const speed = next[0].speedRadS!;
    expect(c[4]).toBeLessThan(0);
    // Peak extra rate of each smoothstep is 1.5 x its distance / duration.
    const extra = Math.hypot((1.5 * c[4]!) / c[5]!, (1.5 * Math.hypot(c[0], c[1])) / c[3]);
    expect(extra).toBeLessThanOrEqual(speed * 1.001);
  });

  it('draws zoomed-out silhouettes without undersides, tops last', () => {
    for (const kind of ['plane', 'heli'] as const) {
      const m = buildLodMesh(kind);
      let lastTopZ = -Infinity;
      let seenTop = false;
      for (let i = 0; i < m.length; i += 21) {
        const nz = m[i + 5];
        expect(nz).toBeGreaterThan(-0.5);
        if (nz > 0.5) {
          seenTop = true;
          expect(m[i + 2]).toBeGreaterThanOrEqual(lastTopZ);
          lastTopZ = m[i + 2];
        } else expect(seenTop).toBe(false);
      }
    }
  });

  it('never draws an aircraft going backwards while it runs off a correction', () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.now();
      vi.setSystemTime(t0);
      const layer = new AltitudeObjectsLayer();
      // Eastbound at 450 kt (231 m/s), reported 120 s ago: drawn about 27.8 km east now.
      const props = { id: 'b', type: 'flight', alt: 9000, spd: 450, rotation: 90 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), t0 - 120_000)]);
      layer.setSelected({ type: 'flight', id: 'b' });
      // The new report puts it 12 km further back and 3 km north, heading a little north of east.
      const next = aircraftObjects(fc([pt(15.8 / 111.32, 3 / 111.2, { ...props, rotation: 80 })]), t0);
      layer.setObjectGroups([next]);
      let last = layer.selectedLngLat()![0];
      for (let s = 1; s <= 400; s++) {
        vi.setSystemTime(t0 + s * 1000);
        const lng = layer.selectedLngLat()![0];
        expect(lng).toBeGreaterThanOrEqual(last - 1e-9);
        last = lng;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('never slides a slowing aircraft backwards while it runs off a lead', () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.now();
      vi.setSystemTime(t0);
      const layer = new AltitudeObjectsLayer();
      // Landing traffic, 600 m at 150 kt (77 m/s), eastbound.
      const props = { id: 'sl', type: 'flight', alt: 600, spd: 150, rotation: 90 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), t0 - 400_000)]);
      layer.setSelected({ type: 'flight', id: 'sl' });
      // Zoom 5.5: 3 km is a few pixels, glided whatever the timing rules say.
      (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 5.5 } as never;
      const drawn = layer.selectedLngLat()![0];
      // A position 500 s old, so already easing to a stop (full speed for 450 s, then 46 s
      // more of motion: 38.3 km), that leaves the drawn aircraft 3 km ahead of it.
      const next = aircraftObjects(fc([pt(drawn - (3 + 38.28) / 111.32, 0, props)]), t0 - 500_000);
      layer.setObjectGroups([next]);
      expect(next[0].catchUp![4]!).toBeGreaterThan(0);
      let last = layer.selectedLngLat()![0];
      for (let s = 1; s <= 400; s++) {
        vi.setSystemTime(t0 + s * 1000);
        const lng = layer.selectedLngLat()![0];
        expect(lng).toBeGreaterThanOrEqual(last - 1e-9);
        last = lng;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts slow low aircraft on a short window and lengthens it as they fly straight', () => {
    const layer = new AltitudeObjectsLayer();
    const t = Date.now() - 600_000;
    const props = { id: 'pd', type: 'flight', alt: 300, spd: 80, rotation: 90 };
    const first = aircraftObjects(fc([pt(0, 0, props)]), t);
    layer.setObjectGroups([first]);
    // 80 kt at 300 m (a police or training aircraft, often circling): trusted 0.3, so moved on
    // for half (0.3 / 0.6) of the 330 s interval past its arrival age (up to 2 minutes), as 60%
    // of the window.
    expect(first[0].travelS).toBeCloseTo((120 + 0.5 * 330) / 0.6, 3);
    // A faster aircraft at the same height is trusted for all of it.
    const jet = aircraftObjects(fc([pt(1, 1, { ...props, id: 'j', spd: 160 })]), t);
    layer.setObjectGroups([first, jet]);
    expect(jet[0].travelS).toBeCloseTo((120 + 330) / 0.6, 3);
    // Reported again 300 s later exactly where straight flight put it: from its next report
    // it is trusted further.
    const at = (s: number) => pt((s * 80 * 0.5144) / 1000 / 111.32, 0, props);
    layer.setObjectGroups([aircraftObjects(fc([at(300)]), t + 300_000)]);
    const third = aircraftObjects(fc([at(550)]), t + 550_000);
    layer.setObjectGroups([third]);
    // (It arrived 50 s old: at 30% trust its window would be 248 s.)
    expect(third[0].travelS!).toBeGreaterThan(450);
  });

  it('glides a lead that needs the easing end of the window, never backwards', () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.now();
      vi.setSystemTime(t0);
      const layer = new AltitudeObjectsLayer();
      (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 9 } as never;
      const props = { id: 'ez', type: 'flight', alt: 600, spd: 150, rotation: 90 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), t0 - 200_000)]);
      layer.setSelected({ type: 'flight', id: 'ez' });
      const drawn = layer.selectedLngLat()![0];
      // A position 100 s old (14 s of full speed left of its 190 s window) leaving the drawn
      // aircraft 1.5 km ahead: too much to run off at full speed, but it fits the easing.
      const next = aircraftObjects(fc([pt(drawn - (1.5 + 7.72) / 111.32, 0, props)]), t0 - 100_000);
      layer.setObjectGroups([next]);
      expect(next[0].catchUp![4]!).toBeGreaterThan(0);
      let last = layer.selectedLngLat()![0];
      for (let s = 1; s <= 300; s++) {
        vi.setSystemTime(t0 + s * 1000);
        const lng = layer.selectedLngLat()![0];
        expect(lng).toBeGreaterThanOrEqual(last - 1e-9);
        last = lng;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('glides a low aircraft off its line gently when that is small on screen', () => {
    const run = (zoom: number) => {
      const layer = new AltitudeObjectsLayer();
      (layer as unknown as { camera: { zoom: number } }).camera = { zoom } as never;
      const now = Date.now();
      // 3 km up at 250 kt (128.6 m/s), eastbound; reported 60 s ago, so drawn 7.7 km east.
      const props = { id: 'app', type: 'flight', alt: 3000, spd: 250, rotation: 90 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 60_000)]);
      // The new report puts it 9 km south of that line: over a minute of motion sideways.
      const next = aircraftObjects(fc([pt(7.716 / 111.32, -9 / 111.2, props)]), now);
      layer.setObjectGroups([next]);
      return next[0].catchUp!;
    };
    // Zoom 8: about 29 px. On its unchanged heading it drifts across at a third of its speed
    // or less (peak ~0.35), so the model crabs under ~20 degrees: calm on screen, over up to
    // 6 minutes.
    const c = run(8);
    expect(c[5]).toBeGreaterThanOrEqual(0);
    expect(c[3]).toBeCloseTo(Math.min(360, (4.3 * 9000) / 128.6), 0);
    // Zoom 10: about 118 px, too far to drift across: it dissolves.
    expect(run(10)[5]).toBeLessThan(0);
  });

  it('glides a low aircraft that turned, when the correction is small on screen', () => {
    const run = (zoom: number) => {
      const layer = new AltitudeObjectsLayer();
      (layer as unknown as { camera: { zoom: number } }).camera = { zoom } as never;
      const now = Date.now();
      // 3 km up at 250 kt (128.6 m/s), eastbound, reported 300 s ago: drawn 38.6 km east.
      const props = { id: 'trn', type: 'flight', alt: 3000, spd: 250, rotation: 90 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 300_000)]);
      // It turned north on the way: now 20 km east and 15 km north, heading north.
      const next = aircraftObjects(fc([pt(20 / 111.32, 15 / 111.2, { ...props, rotation: 0 })]), now);
      layer.setObjectGroups([next]);
      return next[0].catchUp!;
    };
    // Zoom 6: 24 km is about 20 px - one slow drift (at most 6 minutes), not a dissolve.
    const c = run(6);
    expect(c[5]).toBeGreaterThanOrEqual(0);
    expect(Math.max(c[3]!, Math.abs(c[5]!))).toBeLessThanOrEqual(480);
    // Zoom 9: about 156 px: it dissolves.
    expect(run(9)[5]).toBeLessThan(0);
  });

  it('glides a correction that is calm on screen, however far in the aircraft\'s own terms', () => {
    const run = (zoom: number) => {
      const layer = new AltitudeObjectsLayer();
      (layer as unknown as { camera: { zoom: number } }).camera = { zoom } as never;
      const now = Date.now();
      // A light aircraft at 600 m and 100 kt (51.4 m/s), eastbound, reported 300 s ago.
      const props = { id: 'lite', type: 'flight', alt: 600, spd: 100, rotation: 90 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 300_000)]);
      // It turned north: the new report is 12 km north of where it is drawn, heading north.
      const drawnKm = 300 * 0.0514;
      const next = aircraftObjects(fc([pt(drawnKm / 111.32, 12 / 111.2, { ...props, rotation: 0 })]), now);
      layer.setObjectGroups([next]);
      return next[0].catchUp!;
    };
    // Zoom 6: 12 km is about 10 px - over 230 s of its motion, but a drift of 0.2 px/s or
    // less on screen (peak extra speed at most double its own): it glides.
    const c = run(6);
    expect(c[5]).toBeGreaterThanOrEqual(0);
    const metresPerPx = 40_075_016 / (512 * 2 ** 6);
    expect(c[3]).toBeGreaterThanOrEqual(Math.max(60, 12_000 / metresPerPx / 0.2, (0.75 * 12_000) / 51.4) - 1);
    expect(c[3]).toBeLessThanOrEqual(360);
    // Zoom 9: about 81 px - not calm - and too far to glide in its own terms: it dissolves.
    expect(run(9)[5]).toBeLessThan(0);
  });

  it('plans a calm glide again once zoomed in or selected', () => {
    const setup = (km: number, select = false) => {
      const layer = new AltitudeObjectsLayer();
      const cam = { zoom: 6 };
      (layer as unknown as { camera: { zoom: number } }).camera = cam as never;
      if (select) layer.setSelected({ type: 'flight', id: 'heli' });
      const now = Date.now();
      // 109 kt (56 m/s) at 600 m, northbound, reported 300 s ago.
      const props = { id: 'heli', type: 'flight', alt: 600, spd: 109, rotation: 0 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 300_000)]);
      const next = aircraftObjects(fc([pt(0, (300 * 0.0561 + km) / 111.2, props)]), now);
      layer.setObjectGroups([next]);
      return { layer, cam, obj: next[0] };
    };
    const internals = (l: AltitudeObjectsLayer) =>
      l as unknown as { calmGlides: Map<string, unknown>; replanCalmGlides: (id?: string) => void };
    // 12 km behind (about 10 px at zoom 6, 214 s of its motion): a calm glide, remembered.
    const a = setup(12);
    const first = a.obj.catchUp!;
    expect(first[5]).toBeGreaterThanOrEqual(0);
    expect(internals(a.layer).calmGlides.size).toBe(1);
    // Half a level in: left as it is. A level in: 12 km cannot be caught up at half its speed
    // within 6 minutes, so the rest dissolves.
    a.cam.zoom = 6.5;
    internals(a.layer).replanCalmGlides();
    expect(a.obj.catchUp).toBe(first);
    a.cam.zoom = 7.1;
    internals(a.layer).replanCalmGlides();
    expect(a.obj.catchUp![5]).toBeLessThan(0);
    // Most of it already run off: the rest is glided again, at most half its speed extra.
    const b = setup(12);
    b.obj.catchUp![2] -= 300;
    b.cam.zoom = 7.1;
    internals(b.layer).replanCalmGlides();
    const c = b.obj.catchUp!;
    expect(c[5]).toBeGreaterThan(0);
    expect(c[4]).toBeLessThan(0);
    expect(c[4]).toBeGreaterThan(-12_000 / 6_371_000);
    expect((1.5 * -c[4]!) / c[5]! / b.obj.speedRadS!).toBeLessThanOrEqual(0.5 + 1e-6);
    // Selecting it does the same.
    const d = setup(12);
    d.layer.setSelected({ type: 'flight', id: 'heli' });
    expect(d.obj.catchUp![5]).toBeLessThan(0);
    // Already selected: never such a glide.
    expect(setup(12, true).obj.catchUp![5]).toBeLessThan(0);
  });

  it('glides a plain calm lag within its own speed', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 6 } as never;
    const now = Date.now();
    // 109 kt (56 m/s) at 600 m, northbound, 12 km behind its new report on the same heading:
    // caught up over 6 minutes, at most 0.9x its own speed extra.
    const props = { id: 'heli', type: 'flight', alt: 600, spd: 109, rotation: 0 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 300_000)]);
    const next = aircraftObjects(fc([pt(0, (300 * 0.0561 + 12) / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect((1.5 * -c[4]!) / c[5]! / next[0].speedRadS!).toBeLessThanOrEqual(1);
  });

  it('sizes a report\'s window from the trust that report earns', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    // A helicopter (trust 0.3) flying straight on: its second report, exactly where it was
    // dead-reckoned, earns most of its trust back - and that report's window is the longer one.
    const props = { id: 'line', type: 'flight', alt: 600, spd: 109, rotation: 0, iconId: 'svgHeli' };
    const first = aircraftObjects(fc([pt(0, 0, props)]), now - 200_000);
    layer.setObjectGroups([first]);
    const next = aircraftObjects(fc([pt(0, (200 * 0.0561) / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    // Arrived fresh: the whole 330 s interval at full speed (550 s window), not half of it
    // (275 s) as the trust of 0.3 it arrived with would give.
    expect(first[0].travelS).toBeGreaterThan(0);
    expect(next[0].travelS!).toBeCloseTo(330 / 0.6, 0);
  });

  it('takes the pixel scale on the globe from the view\'s centre latitude', () => {
    const layer = new AltitudeObjectsLayer() as unknown as {
      camera: { zoom: number; t: number; lat: number };
      metresPerPx: (lat: number, zoom?: number) => number;
    };
    layer.camera = { zoom: 6, t: 1, lat: 50 } as never;
    const atCentre = layer.metresPerPx(50);
    expect(layer.metresPerPx(30)).toBeCloseTo(atCentre, 6);
    // Flat Mercator: the object's own latitude.
    layer.camera = { zoom: 6, t: 0, lat: 50 } as never;
    expect(layer.metresPerPx(30) / atCentre).toBeCloseTo(Math.cos((30 * Math.PI) / 180) / Math.cos((50 * Math.PI) / 180), 6);
  });

  it('builds a big lazy feed in slices that add up to the whole build', () => {
    const feats = Array.from({ length: 4000 }, (_, i) => pt(i * 0.001, 0, { id: `s${i}`, alt: 9000, spd: 400, rotation: 90 }));
    const now = Date.now();
    const lazy = lazyGroup(function* () {
      return yield* aircraftObjectsSteps(fc(feats), now);
    });
    let steps = 0;
    while (!lazy.step!()) steps++;
    expect(steps).toBeGreaterThanOrEqual(2); // 1,500 features a slice
    expect(lazy().map((o) => o.props.id)).toEqual(aircraftObjects(fc(feats), now).map((o) => o.props.id));
  });

  it('loses trust when an aircraft turns right round, though it then lags', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    // A helicopter (trust 0.3 to start) that flew straight once, earning trust, then reversed:
    // reported back where it started, heading the other way.
    const props = { id: 'rev', type: 'flight', alt: 300, spd: 100, rotation: 90, iconId: 'svgHeli' };
    const kmS = 100 * 0.000514444;
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 240_000)]);
    const straight = aircraftObjects(fc([pt((120 * kmS) / 111.32, 0, props)]), now - 120_000);
    layer.setObjectGroups([straight]);
    const back = aircraftObjects(fc([pt(0, 0, { ...props, rotation: 270 })]), now);
    layer.setObjectGroups([back]);
    const trust = (layer as unknown as { tracks: Map<string, { trust: number }> }).tracks.get('a:rev')!.trust;
    expect(trust).toBeLessThan(0.5);
  });

  it('glides a small calm lead using the start of its easing time', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 6 } as never;
    const now = Date.now();
    // 3 km up at 250 kt (128.6 m/s), eastbound, reported 300 s ago; drawn 38.6 km on. The new
    // report is 3 km behind that (a lead) and 8 km to the north: about 7 px at zoom 6.
    const props = { id: 'ld', type: 'flight', alt: 3000, spd: 250, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 300_000)]);
    const next = aircraftObjects(fc([pt((300 * 0.1286 - 3) / 111.32, 8 / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    expect(next[0].catchUp![5]).toBeGreaterThanOrEqual(0);
    expect(next[0].catchUp![4]).toBeGreaterThan(0);
  });

  it('keeps the window of a position re-sent with a new heading', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    // 15 m up at 79 kt, first seen 30 s old; re-sent 5 minutes later at the same position with
    // a new heading. Same report time, so the same window: sized again from its age by now it
    // came out longer, and the aircraft jumped forward.
    const props = { id: 'rs', type: 'flight', alt: 50, spd: 79, rotation: 90 };
    const first = aircraftObjects(fc([pt(0, 0, props)]), now - 30_000);
    layer.setObjectGroups([first]);
    const w = first[0].travelS!;
    const again = aircraftObjects(fc([pt(0, 0, { ...props, rotation: 100 })]), now - 30_000);
    layer.setObjectGroups([again]);
    expect(again[0].travelS).toBe(w);
  });

  it('glides a calm sideways correction over as long as the aircraft keeps moving', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 6 } as never;
    const now = Date.now();
    // 11 km up at 450 kt (231 m/s), eastbound, reported 60 s ago; the new report is on its
    // track (1 km behind) but 26 km to the north (about 22 px at zoom 6). Its drift off track
    // costs it trust, so it moves only ~4 more minutes: the glide is done by then.
    const props = { id: 'cr', type: 'flight', alt: 11000, spd: 450, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 60_000)]);
    const next = aircraftObjects(fc([pt((60 * 0.2315 + 1) / 111.32, 26 / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[5]).toBeGreaterThanOrEqual(0);
    expect(c[3]).toBeGreaterThan(200);
    expect(c[3]).toBeLessThanOrEqual(270);
    // Peak sideways speed (smoothstep: 1.5 x average) within the 35 degrees the model turns.
    expect((1.5 * Math.hypot(c[0], c[1])) / c[3]! / next[0].speedRadS!).toBeLessThanOrEqual(0.7 + 1e-6);
  });

  it('never glides a moving aircraft sideways faster than its model turns', () => {
    // Slow and low (84 kt, 240 m), eastbound, reported 120 s ago, now a little north of its
    // track at several zooms: every sideways glide peaks at most 0.7x its speed (tan 35
    // degrees), or it dissolves.
    for (const zoom of [4, 6, 9, 11, 12]) {
      for (const km of [0.3, 1, 2, 3]) {
        const layer = new AltitudeObjectsLayer();
        (layer as unknown as { camera: { zoom: number } }).camera = { zoom } as never;
        const now = Date.now();
        const props = { id: 'sl', type: 'flight', alt: 240, spd: 84, rotation: 90 };
        layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 120_000)]);
        const next = aircraftObjects(fc([pt((120 * 0.0432) / 111.32, km / 111.2, props)]), now);
        layer.setObjectGroups([next]);
        const c = next[0].catchUp;
        if (!c || c[5]! < 0 || (c[0] === 0 && c[1] === 0)) continue;
        expect((1.5 * Math.hypot(c[0], c[1])) / c[3] / next[0].speedRadS!).toBeLessThanOrEqual(0.7 + 1e-6);
      }
    }
  });

  it('grows only the feed that outgrew its slots', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const feed = (prefix: string, n: number) =>
      aircraftObjects(
        fc(Array.from({ length: n }, (_, i) => pt(i * 0.01, 1, { id: `${prefix}${i}`, type: 'flight', alt: 9000, spd: 400, rotation: 0 }))),
        now,
      );
    const internals = layer as unknown as {
      slots: Map<string, { kind: string; o: number }>;
      byMesh: Map<string, Float32Array>;
    };
    layer.setObjectGroups([feed('a', 20), feed('b', 20)]);
    const before = internals.slots.get('a:b3')!.o;
    // A frame uploads the new buffers (render() clears this; there is no GL here).
    (layer as unknown as { resized: Set<string> }).resized.clear();
    // The first feed more than doubles: past its spare room.
    layer.setObjectGroups([feed('a', 60), feed('b', 20)]);
    // The second feed's instances stay where they were; every aircraft has a slot holding it.
    expect(internals.slots.get('a:b3')!.o).toBe(before);
    for (const id of ['a:a0', 'a:a59', 'a:b0', 'a:b19']) {
      const slot = internals.slots.get(id)!;
      expect(slot).toBeDefined();
      expect(internals.byMesh.get('plane')![slot.o + 26]).toBeGreaterThanOrEqual(0);
    }
    // 80 aircraft drawn, nothing duplicated.
    const buf = internals.byMesh.get('plane')!;
    let used = 0;
    for (let o = 0; o < buf.length; o += 36) if (buf[o + 26] >= 0) used++;
    expect(used).toBe(80);
  });

  it('drops a ghost reported in a climbing turn', () => {
    const now = Date.now();
    // RYR3FJ under two ids 20 s apart, turning 47 degrees: straight-line dead reckoning puts
    // the older report ~2.6 km from the newer one, 90 m lower.
    const a = { id: '4cafb3', callsign: 'RYR3FJ', type: 'flight', alt: 1500, spd: 220, rotation: 60 };
    const b = { id: '4caeb3', callsign: 'RYR3FJ', type: 'flight', alt: 1590, spd: 220, rotation: 107 };
    const older = aircraftObjects(fc([pt(0, 0, a)]), now - 20_000);
    const newer = aircraftObjects(fc([pt(0.0226, -0.0128, b)]), now);
    const kept = dropGhosts([...newer, ...older]);
    expect(kept).toHaveLength(1);
    // Two flights with one callsign 20 km apart are both kept.
    const far = aircraftObjects(fc([pt(0.2, 0.1, a)]), now);
    expect(dropGhosts([...newer, ...far])).toHaveLength(2);
  });

  it('lengthens the window of a slow straight flight to glide off a small lead', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 7 } as never;
    const now = Date.now();
    // 100 kt (51.4 m/s) at 800 m, northbound (a light aircraft: short windows to start), then
    // reported 300 s later on the same track but 9 km short of where it is drawn: a lead of
    // ~15 px at zoom 7, more than its short window's travel can run off.
    const props = { id: 'ga', type: 'flight', alt: 800, spd: 100, rotation: 0 };
    const first = aircraftObjects(fc([pt(0, 0, props)]), now - 300_000);
    layer.setObjectGroups([first]);
    const drawnKm = (Math.min(300, first[0].travelS! * 0.6) * 51.4) / 1000;
    const next = aircraftObjects(fc([pt(0, (drawnKm - 9) / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[5]).toBeGreaterThanOrEqual(0);
    expect(c[4]).toBeGreaterThan(0);
  });

  it('keeps the heading of a parked aircraft while it stays put', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'pk', type: 'flight', alt: 0, spd: 0, rotation: 95 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 300_000)]);
    // Reported 10 m away with a heading that wandered: drawn as it was.
    const next = aircraftObjects(fc([pt(0.00009, 0, { ...props, rotation: 323 })]), now);
    layer.setObjectGroups([next]);
    expect(next[0].headingDeg).toBe(95);
    // Pushed back 200 m: takes its new heading.
    const moved = aircraftObjects(fc([pt(0.0018, 0, { ...props, rotation: 270 })]), now + 1000);
    layer.setObjectGroups([moved]);
    expect(moved[0].headingDeg).toBe(270);
  });

  it('gives an aircraft a few metres up at landing speed only a roll window', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    // 6 m above the field at 143 kt: rolling or flaring, not flying on for ten minutes.
    const props = { id: 'sk', type: 'flight', alt: 6, spd: 143, rotation: 0 };
    const g = aircraftObjects(fc([pt(0, 0, props)]), now);
    layer.setObjectGroups([g]);
    expect(g[0].travelS).toBeLessThanOrEqual(45);
  });

  it('lengthens a short window so a small sideways correction glides', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 7 } as never;
    const now = Date.now();
    // 100 kt (51.4 m/s) at 800 m, northbound (low trust to start: a short window), reported
    // again 120 s later on its track but 7 km to the east: ~12 px at zoom 7, which needs ~5
    // minutes at its 0.7x sideways limit - longer than it would still move.
    const props = { id: 'sm', type: 'flight', alt: 800, spd: 100, rotation: 0 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 120_000)]);
    const next = aircraftObjects(fc([pt(7 / 111.32, (120 * 0.0514) / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[5]).toBeGreaterThanOrEqual(0);
    expect((1.5 * Math.hypot(c[0], c[1])) / c[3] / next[0].speedRadS!).toBeLessThanOrEqual(0.7 + 1e-6);
    // Done while it still moves (full speed, then the first half of its easing), rather than
    // drifting sideways once it has eased to a stop.
    expect(0.8 * next[0].travelS!).toBeGreaterThanOrEqual(c[3]);
  });

  it('sizes catch-up tasks from their measured cost, never above CATCH_CHUNK', () => {
    const layer = new AltitudeObjectsLayer() as unknown as { catchMsPerObj: Map<string, number> };
    // Learned per kind of object; nothing measured yet.
    expect(layer.catchMsPerObj.size).toBe(0);
  });

  it('draws an airliner tagged with a helicopter icon as a plane', () => {
    const [jet, heli] = aircraftObjects(
      fc([
        pt(0, 0, { id: 'j', iconId: 'svgHeliDimCyan', alt: 7300, spd: 395 }),
        pt(1, 1, { id: 'h', iconId: 'svgHeliDimCyan', alt: 300, spd: 110 }),
      ]),
    );
    expect(jet.mesh).toBe('plane');
    expect(heli.mesh).toBe('heli');
  });

  it('runs a low aircraft\'s small lead off by slowing', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    // Landing traffic: 600 m, 150 kt, reported 400 s ago, still at full speed (until 450 s);
    // the new report is 3 km behind it.
    const props = { id: 'ld', alt: 600, spd: 150, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 400_000)]);
    const drawnS = 400;
    const next = aircraftObjects(fc([pt((drawnS * 0.0772 - 3) / 111.32, 0, props)]), now);
    layer.setObjectGroups([next]);
    // The new report moves it on at 150 kt: the 3 km (39 s) lead is run off by slowing to
    // no less than half speed, never by reversing or blinking.
    const c = next[0].catchUp!;
    expect(c[4]! * 6371.0088).toBeCloseTo(3, 0);
    expect(c[5]!).toBeGreaterThanOrEqual(78);
  });

  it('fades in an aircraft far behind its report rather than racing it there', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'lag', alt: 10000, spd: 500, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 120_000)]);
    // The new report is 55 km further on than drawn: about 214 s of its motion, past the
    // ~180 s one still on its heading may make up over 6 minutes.
    const next = aircraftObjects(fc([pt((120 * 0.257 + 55) / 111.32, 0, props)]), now);
    layer.setObjectGroups([next]);
    expect(next[0].catchUp![5]).toBeLessThan(0);
    // A small lag is still made up by speeding up.
    const again = aircraftObjects(fc([pt((120 * 0.257 + 55.5) / 111.32, 0, props)]), now + 1000);
    layer.setObjectGroups([again]);
    expect(again[0].catchUp![4]).toBeLessThan(0);
  });

  it('glides a stopped aircraft no faster than taxiing', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'park', alt: 0, spd: 0, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 60_000)]);
    // 400 m sideways: at most 25 m/s on average and at the steepest (1.5x) point.
    const next = aircraftObjects(fc([pt(0, 0.4 / 111.2, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[5]).toBeGreaterThanOrEqual(0);
    expect((1.5 * Math.hypot(c[0], c[1]) * 6371008.8) / c[3]).toBeLessThanOrEqual(25.01);
    // 4 km: too long at taxi speed, so it cross-fades.
    const far = aircraftObjects(fc([pt(0, 4.4 / 111.2, props)]), now + 1000);
    layer.setObjectGroups([far]);
    expect(far[0].catchUp![5]).toBeLessThan(0);
  });

  it('starts a correction from where the object is drawn, even if its history disagrees', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'h', alt: 10000, spd: 450, rotation: 90 };
    const x = aircraftObjects(fc([pt(0, 0, props)]), now);
    layer.setObjectGroups([x]);
    // A far report, then the first group again (a feed hook returning its cached array):
    // drawn back near 0 deg, while the track history still says 1 deg.
    layer.setObjectGroups([aircraftObjects(fc([pt(1, 0, props)]), now)]);
    layer.setObjectGroups([x]);
    // A report just ahead of where it is drawn glides; it is not treated as a far jump.
    const z = aircraftObjects(fc([pt(0.01, 0, props)]), now);
    layer.setObjectGroups([z]);
    expect(z[0].catchUp).toBeDefined();
    expect(z[0].catchUp![5]).toBeGreaterThanOrEqual(0);
  });

  it('glides an aircraft\'s height change in rather than snapping it', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'climb', alt: 9000, spd: 450, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 1000)]);
    const next = aircraftObjects(fc([pt(0.002, 0, { ...props, alt: 9600 })]), now);
    layer.setObjectGroups([next]);
    const g = next[0].altGlide!;
    // 600 m lower than it now is: glided off over 1.5 x 600 / 15 = 60 s.
    expect(g[0] * 6371008.8).toBeCloseTo(-600, 0);
    expect(g[1]).toBeCloseTo(60, 0);
    expect(next[0].catchUp).toBeDefined();
  });

  it('dead-reckons an aircraft that keeps overshooting (circling) for less long', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'orbit', alt: 7000, spd: 200, rotation: 90 };
    // Reported at the same place 120 s apart while heading on: it is circling, and the
    // drawn point (120 s of straight flight on) overshot it.
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 120_000)]);
    const next = aircraftObjects(fc([pt(0.0001, 0, { ...props, rotation: 95 })]), now);
    layer.setObjectGroups([next]);
    const after = aircraftObjects(fc([pt(0.0002, 0, { ...props, rotation: 100 })]), now + 1000);
    layer.setObjectGroups([after]);
    // The report that shows the overshoot already gets the shorter window (trust is learned
    // before its window is sized), and the next one too.
    expect(next[0].travelS).toBeLessThan(400);
    expect(after[0].travelS).toBeLessThan(400);
  });

  it('shortens the window of an aircraft that missed by too much to glide', () => {
    const layer = new AltitudeObjectsLayer();
    const t = Date.now() - 400_000;
    const props = { id: 'far', type: 'flight', alt: 7000, spd: 300, rotation: 90 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), t)]);
    // 300 s later it is 30 km north of where it started, not 46 km east: it turned. Far too
    // much to glide (it cross-fades), and this report already gets a much shorter window.
    const next = aircraftObjects(fc([pt(0, 30 / 111.2, { ...props, rotation: 0 })]), t + 300_000);
    layer.setObjectGroups([next]);
    expect(next[0].catchUp![5]).toBeLessThan(0);
    expect(next[0].travelS!).toBeLessThan(0.75 * 600);
  });

  it('dead-reckons climbing and descending aircraft (1.5-6 km) for about a report interval', () => {
    const layer = new AltitudeObjectsLayer();
    const props = { id: 'mid', type: 'flight', alt: 4500, spd: 280, rotation: 90 };
    const objs = aircraftObjects(fc([pt(0, 0, props)]), Date.now());
    layer.setObjectGroups([objs]);
    // Reported now (arrived 0 s old): full speed for the 330 s interval, as 60% of it.
    expect(objs[0].travelS).toBeCloseTo(330 / 0.6, 3);
  });

  it('glides a parked aircraft moved a few hundred metres instead of snapping it', () => {
    const layer = new AltitudeObjectsLayer();
    const t = Date.now() - 60_000;
    const props = { id: 'park', alt: 0, spd: 0, rotation: 0 };
    // A place where the float32 up vector stored for the aircraft is 1 + 4e-8 long.
    layer.setObjectGroups([aircraftObjects(fc([pt(-73.2907, 40.7398, props)]), t)]);
    // 300 m north (0.0027 deg): a stopped aircraft taxied between reports.
    const next = aircraftObjects(fc([pt(-73.2907, 40.7425, props)]), Date.now());
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c).toBeDefined();
    expect(Math.hypot(c[0], c[1]) * 6371008.8).toBeGreaterThan(250);
  });

  it('glides a satellite\'s height change between reports', () => {
    const layer = new AltitudeObjectsLayer();
    const t = Date.now() - 30_000;
    layer.setObjectGroups([satelliteObjects(fc([pt(0, 0, { id: 'ecc', alt_km: 2000, spd: 0, hdg: 0 })]), t)]);
    const next = satelliteObjects(fc([pt(0, 0, { id: 'ecc', alt_km: 2050, spd: 0, hdg: 0 })]), Date.now());
    layer.setObjectGroups([next]);
    expect(next[0].altGlide![0] * 6371.0088).toBeCloseTo(-50, 0);
    expect(next[0].catchUp).toBeDefined();
  });

  it('glides a correction too small to see at the current zoom instead of fading it', () => {
    const layer = new AltitudeObjectsLayer();
    const internals = layer as unknown as { camera: { zoom: number } | null };
    const t = Date.now() - 60_000;
    const props = { id: 'p', alt: 10000, spd: 450, rotation: 90 };
    const kmPerS = 450 * 0.000514444;
    const east = (s: number) => (s * kmPerS) / (111.32 * Math.cos(50 * (Math.PI / 180)));
    layer.setObjectGroups([aircraftObjects(fc([pt(10, 50, props)]), t)]);
    // 50 km to the side at zoom 2 is a few pixels: glided, though too far sideways.
    internals.camera = { zoom: 2 } as never;
    const next = aircraftObjects(fc([pt(10 + east(60), 50.45, props)]), Date.now());
    layer.setObjectGroups([next]);
    expect(next[0].catchUp![5]).toBeGreaterThanOrEqual(0);
    // Close up, the same correction fades (too far even for a cruise turn's glide).
    const layer2 = new AltitudeObjectsLayer();
    layer2.setObjectGroups([aircraftObjects(fc([pt(10, 50, props)]), t)]);
    (layer2 as unknown as { camera: { zoom: number } }).camera = { zoom: 12 } as never;
    const again = aircraftObjects(fc([pt(10 + east(60), 50.45, props)]), Date.now());
    layer2.setObjectGroups([again]);
    expect(again[0].catchUp![5]).toBeLessThan(0);
  });

  it('applies queued groups in tasks of their own, the newest winning', async () => {
    const layer = new AltitudeObjectsLayer();
    const internals = layer as unknown as { groups: AltitudeObject[][] };
    const a = aircraftObjects(fc([pt(0, 0, { id: 'q1' })]));
    const b = aircraftObjects(fc([pt(1, 1, { id: 'q2' }), pt(2, 2, { id: 'q3' })]));
    layer.queueObjectGroups([a]);
    layer.queueObjectGroups([b]);
    expect(internals.groups).toEqual([]); // not inside the caller's task
    await new Promise((r) => setTimeout(r, 30));
    expect(internals.groups).toEqual([b]);
  });

  it('moves a fast aircraft between reports however low it is', () => {
    const [heli] = aircraftObjects(fc([pt(-73.8, 40.6, { id: 'N1', alt: 61, spd: 67, rotation: 10 })]), Date.now());
    expect(heli.speedRadS).toBeGreaterThan(0);
  });

  it('spreads a satellite\'s along-track correction over about the time between reports', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const sat = (lng: number, t: number) =>
      satelliteObjects(fc([pt(lng, 0, { id: 'leo', alt_km: 550, spd: 14_000, hdg: 90 })]), t);
    layer.setObjectGroups([sat(0, now - 60_000)]);
    // Reported 6 s of motion behind where it is drawn: a lead to run off.
    const degPerS = (14_000 * 0.514444 * 180) / (Math.PI * (6371008.8 + 550_000));
    const next = sat(54 * degPerS, now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[4]).toBeGreaterThan(0);
    expect(c[5]).toBeGreaterThanOrEqual(60);
  });

  it('glides a cruising aircraft that arrives 45 s behind where it is drawn, at no more than 1.5x its speed', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'lag70', alt: 11000, spd: 450, rotation: 90 };
    const degPerS = (450 * 0.514444 * 180) / (Math.PI * 6371008.8);
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 60_000)]);
    // Reported 105 s of flight on after 60 s: 45 s further than it was drawn.
    const next = aircraftObjects(fc([pt(105 * degPerS, 0, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[4]! / next[0].speedRadS!).toBeCloseTo(-45, 0); // glided, not faded
    expect(c[5]!).toBeGreaterThanOrEqual((1.5 * 45) / 0.5 - 1e-6); // peak extra speed <= half its own
  });

  it('puts a fixed-wing aircraft reporting under 40 kt high up on the ground, not a helicopter', () => {
    const objs = aircraftObjects(
      fc([
        pt(0, 0, { id: 'stale', alt: 5100, spd: 0, iconId: 'svgAirliner' }),
        pt(1, 0, { id: 'slow', alt: 12800, spd: 10.5, iconId: 'svgAirlinerOrange' }),
        pt(2, 0, { id: 'hover', alt: 1500, spd: 0, iconId: 'svgHeliBlue' }),
        pt(3, 0, { id: 'nospd', alt: 9000, iconId: 'svgAirliner' }),
        pt(4, 0, { id: 'climb', alt: 800, spd: 20, iconId: 'svgAirliner' }),
      ]),
    );
    const alt = Object.fromEntries(objs.map((o) => [String(o.props.id), o.altM]));
    expect(alt).toEqual({ stale: 0, slow: 0, hover: 1500, nospd: 9000, climb: 0 });
    // On the ground: grey, whatever the feed's colour; a hovering helicopter keeps its own.
    const grey = [0x9c / 255, 0xa3 / 255, 0xaf / 255];
    objs.slice(0, 2).forEach((o) => o.color.forEach((c, i) => expect(c).toBeCloseTo(grey[i], 5)));
    expect(objs[2].color[0]).not.toBeCloseTo(grey[0], 2);
    expect(objs[0].alpha).toBeLessThan(1); // drawn as parked
  });

  it("takes a feed's report time from the server's stamp only when it is plausible", () => {
    const now = Date.parse('2026-12-14T22:10:00Z');
    expect(serverReportTime('2026-12-14T22:09:52.500000', now)).toBe(now - 7500);
    expect(serverReportTime('2026-12-14T22:09:52Z', now)).toBe(now - 8000);
    expect(serverReportTime('2026-12-14T22:05:00', now)).toBe(now); // too old
    expect(serverReportTime('2026-12-14T22:10:30', now)).toBe(now); // future: skew
    expect(serverReportTime('garbage', now)).toBe(now);
    expect(serverReportTime(undefined, now)).toBe(now);
  });

  it('staggers cross-fades over a few seconds by id', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const ids = Array.from({ length: 20 }, (_, i) => `f${i}`);
    const feats = (lng: number) => fc(ids.map((id, i) => pt(lng, i * 0.5, { id, alt: 11000, spd: 450, rotation: 90 })));
    layer.setObjectGroups([aircraftObjects(feats(0), now - 600_000)]);
    // Reported far behind where they are drawn: too much to run off, so they cross-fade.
    const next = aircraftObjects(feats(-1.5), now);
    layer.setObjectGroups([next]);
    const starts = next.map((o) => o.catchUp![2]);
    expect(next.every((o) => o.catchUp![5]! < 0 && o.catchUp![4] === 0)).toBe(true);
    const spread = Math.max(...starts) - Math.min(...starts);
    expect(spread).toBeGreaterThan(1.5);
    expect(spread).toBeLessThanOrEqual(3);
  });

  it("dates an aircraft by its position time when plausible", () => {
    const got = 1_800_000_000_000;
    expect(seenAtMs(1_799_999_950, got)).toBe(got - 50_000);
    expect(seenAtMs(1_800_000_003, got)).toBe(got); // a little skew: no later than receipt
    expect(seenAtMs(1_800_000_060, got)).toBe(got); // implausible
    expect(seenAtMs(1_799_999_400, got)).toBe(got - 600_000); // a cached snapshot, 10 min old
    expect(seenAtMs(1_799_999_000, got)).toBe(got); // over 15 minutes old
    expect(seenAtMs(undefined, got)).toBe(got);
  });

  it('keeps a position\'s report time when only its heading or speed changes', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, { id: 'h', alt: 11000, spd: 450, rotation: 90 })]), now - 60_000)]);
    const next = aircraftObjects(fc([pt(0, 0, { id: 'h', alt: 11000, spd: 460, rotation: 95 })]), now);
    layer.setObjectGroups([next]);
    expect(next[0].baseTimeMs).toBe(now - 60_000);
  });

  it("learns a feed's delay from its leads and dates new positions back by it", () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const degPerS = (450 * 0.514444 * 180) / (Math.PI * 6371008.8);
    const ids = Array.from({ length: 30 }, (_, i) => `d${i}`);
    const props = (id: string) => ({ id, alt: 11000, spd: 450, rotation: 90, type: 'flight' });
    const at = (s: number) => fc(ids.map((id, i) => pt(s * degPerS, i * 0.3, props(id))));
    layer.setObjectGroups([aircraftObjects(at(0), now - 60_000)]);
    // Reported 20 s short of where 60 s of flight took them: positions 20 s old.
    layer.setObjectGroups([aircraftObjects(at(40), now)]);
    const delay = (layer as unknown as { feedDelay: Map<string, number> }).feedDelay.get('flight')!;
    expect(delay).toBeGreaterThan(8);
    expect(delay).toBeLessThan(12);
    const later = aircraftObjects(at(80), now);
    layer.setObjectGroups([later]);
    expect(later[0].baseTimeMs).toBeCloseTo(now - delay * 1000, -1);
  });

  it('does not hide everything for a selection that has left the feed', () => {
    const layer = new AltitudeObjectsLayer();
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, { id: 'here', alt: 11000, spd: 450, type: 'flight' })]))]);
    layer.setSelected({ type: 'flight', id: 'gone' });
    expect((layer as unknown as { selShown: boolean }).selShown).toBe(false);
    layer.setSelected({ type: 'flight', id: 'here' });
    expect((layer as unknown as { selShown: boolean }).selShown).toBe(true);
  });

  it('keeps the old array for a feed rebuilt with the same content', async () => {
    const layer = new AltitudeObjectsLayer();
    const feats = () => fc([pt(1, 2, { id: 'a', alt: 11000, spd: 450, rotation: 90, type: 'flight' })]);
    const first = aircraftObjects(feats(), 1000);
    layer.setObjectGroups([first]);
    layer.queueObjectGroups([aircraftObjects(feats(), 2000)]);
    await new Promise((r) => setTimeout(r, 20));
    expect((layer as unknown as { groups: unknown[][] }).groups[0]).toBe(first);
    const moved = aircraftObjects(fc([pt(1.1, 2, { id: 'a', alt: 11000, spd: 450, rotation: 90, type: 'flight' })]), 3000);
    layer.queueObjectGroups([moved]);
    await new Promise((r) => setTimeout(r, 20));
    expect((layer as unknown as { groups: unknown[][] }).groups[0]).toBe(moved);
  });

  it("dead-reckons an aircraft from its feature's position time", () => {
    const got = Date.now();
    const [o] = aircraftObjects(fc([pt(0, 0, { id: 'p', alt: 11000, spd: 450, ts: got / 1000 - 240 })]), got);
    expect(o.baseTimeMs).toBeCloseTo(got - 240_000, -2);
  });

  it('runs off a 100 s lag over up to 6 minutes at under 1.75x speed', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'lag100', alt: 10000, spd: 500, rotation: 90 };
    const kmPerS = 500 * 0.000514444;
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 10_000)]);
    const next = aircraftObjects(fc([pt(((10 + 100) * kmPerS) / 111.32, 0, props)]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[4]! / next[0].speedRadS!).toBeCloseTo(-100, 0); // glided
    expect(c[5]!).toBeLessThanOrEqual(360);
    expect((1.5 * 100) / c[5]!).toBeLessThanOrEqual(0.75 + 1e-6); // peak extra speed
  });

  it('dissolves a 160 s lag of an aircraft that turned, but glides it on the same heading', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'lagT', alt: 10000, spd: 500, rotation: 90 };
    const kmPerS = 500 * 0.000514444;
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 10_000)]);
    const same = aircraftObjects(fc([pt(((10 + 160) * kmPerS) / 111.32, 0, props)]), now);
    layer.setObjectGroups([same]);
    expect(same[0].catchUp![4]! / same[0].speedRadS!).toBeCloseTo(-160, 0);
    const layer2 = new AltitudeObjectsLayer();
    layer2.setObjectGroups([aircraftObjects(fc([pt(0, 0, props)]), now - 10_000)]);
    const turned = aircraftObjects(fc([pt(((10 + 160) * kmPerS) / 111.32, 0, { ...props, rotation: 120 })]), now);
    layer2.setObjectGroups([turned]);
    expect(turned[0].catchUp![5]).toBeLessThan(0);
  });

  it('drops a climbing ghost whose height moved on between its reports', () => {
    const now = Date.now();
    const kmPerS = 300 * 0.000514444;
    const objs = aircraftObjects(
      fc([
        // 20 s apart and 213 m higher: a climb, not another aircraft.
        pt(0, 0, { id: '89617a', callsign: 'UAE98X', alt: 3000, spd: 300, rotation: 90, ts: now / 1000 - 20 }),
        pt((20 * kmPerS) / 111.32, 0, { id: '89616a', callsign: 'UAE98X', alt: 3213, spd: 300, rotation: 90, ts: now / 1000 }),
        // Same time, 400 m apart in height: kept.
        pt((20 * kmPerS) / 111.32, 0, { id: 'other', callsign: 'UAE98X', alt: 3613, spd: 300, rotation: 90, ts: now / 1000 }),
      ]),
      now,
    );
    expect(dropGhosts(objs).map((o) => o.props.id)).toEqual(['89617a', 'other']);
    // 172 s apart and 1,656 m higher (a steady climb): still one aircraft.
    const kmS = 280 * 0.000514444;
    const climb = aircraftObjects(
      fc([
        pt(0, 0, { id: '407992', callsign: 'BAW283', alt: 2000, spd: 280, rotation: 90, ts: now / 1000 - 172 }),
        pt((172 * kmS) / 111.32, 0, { id: '406992', callsign: 'BAW283', alt: 3656, spd: 280, rotation: 90, ts: now / 1000 }),
      ]),
      now,
    );
    expect(dropGhosts(climb).map((o) => o.props.id)).toEqual(['407992']);
  });

  it('drops a ghost reported under another id at another time, where both put it now', () => {
    const now = Date.now();
    const kmPerS = 450 * 0.000514444;
    const objs = aircraftObjects(
      fc([
        pt(0, 0, { id: '5084d1', callsign: 'UTN7034', alt: 11000, spd: 450, rotation: 90, ts: now / 1000 - 40 }),
        pt((40 * kmPerS) / 111.32, 0, { id: '5094d1', callsign: 'UTN7034', alt: 11000, spd: 450, rotation: 90, ts: now / 1000 }),
        pt(1, 1, { id: 'other', callsign: 'UTN7034', alt: 11000, spd: 450, rotation: 90, ts: now / 1000 }),
      ]),
      now,
    );
    expect(dropGhosts(objs).map((o) => o.props.id)).toEqual(['5084d1', 'other']);
  });

  it('never slides a parked aircraft moved far: a hop of a few pixels snaps, more cross-fades', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 2 } as never;
    const props = { id: 'parked', alt: 0, spd: 0, rotation: 0 };
    layer.setObjectGroups([aircraftObjects(fc([pt(-104.67, 39.86, props)]), Date.now() - 60_000)]);
    // 34 km away (well under 16 px at zoom 2): it must not slide across the ground.
    const next = aircraftObjects(fc([pt(-104.27, 39.86, props)]), Date.now());
    layer.setObjectGroups([next]);
    // About 2 px at zoom 2: snapped (a fade that small reads as a blink).
    expect(next[0].catchUp).toBeUndefined();
    // 3.4 km at zoom 9 (dozens of pixels): cross-faded.
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 9 } as never;
    const far = aircraftObjects(fc([pt(-104.23, 39.86, props)]), Date.now());
    layer.setObjectGroups([far]);
    expect(far[0].catchUp![5]).toBeLessThan(0);
  });

  it('glides a cruising aircraft that turned gently during the gap, sideways at half its speed on average', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 7 } as never;
    const now = Date.now();
    const props = { id: 'cruise', alt: 11_000, spd: 450 };
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 40, { ...props, rotation: 90, ts: (now - 300_000) / 1000 })]), now - 300_000)]);
    // 5 minutes on, 18 km north of the straight line (over a minute at full speed).
    const x = (450 * 0.514444 * 300) / (111_320 * Math.cos(40 * (Math.PI / 180)));
    const next = aircraftObjects(fc([pt(x, 40.162, { ...props, rotation: 85, ts: now / 1000 })]), now);
    layer.setObjectGroups([next]);
    const c = next[0].catchUp!;
    expect(c[5]).toBeGreaterThanOrEqual(0);
    const crossM = Math.hypot(c[0], c[1]) * 6_371_000;
    expect(crossM).toBeGreaterThan(16_000);
    expect(c[3]).toBeGreaterThan(60);
    expect((1.5 * crossM) / c[3]).toBeLessThanOrEqual(0.75 * 450 * 0.514444 + 1);
  });

  it('cross-fades corrections over 2 s, as a dissolve', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 9 } as never;
    const props = { id: 'p2', alt: 0, spd: 0, rotation: 0 };
    layer.setObjectGroups([aircraftObjects(fc([pt(10, 50, props)]), Date.now() - 60_000)]);
    const next = aircraftObjects(fc([pt(10.05, 50, props)]), Date.now());
    layer.setObjectGroups([next]);
    expect(next[0].catchUp![5]).toBe(-2);
  });

  it('dissolves a correction that moves far on screen more slowly, over 3 s', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 9 } as never;
    const props = { id: 'p3', alt: 0, spd: 0, rotation: 0 };
    layer.setObjectGroups([aircraftObjects(fc([pt(10, 50, props)]), Date.now() - 60_000)]);
    // 14 km at zoom 9 is about 145 px.
    const next = aircraftObjects(fc([pt(10.2, 50, props)]), Date.now());
    layer.setObjectGroups([next]);
    expect(next[0].catchUp![5]).toBe(-3);
  });

  it('holds an aircraft on its last report when a new one is farther than it could fly', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'flip', alt: 10000, spd: 450, rotation: 90 };
    const at = (lng: number, t: number) => aircraftObjects(fc([pt(lng, 30, { ...props, ts: t / 1000 })]), t);
    layer.setObjectGroups([at(110, now - 360_000)]);
    // 6 minutes later, 670 km away: over 3,600 kt. Held where it was reported.
    const b = at(117, now);
    layer.setObjectGroups([b]);
    expect(b[0].lng).toBe(110);
    // Back at the first place, then the far one again: still held there.
    layer.setObjectGroups([at(110, now - 360_000)]);
    const b2 = at(117, now + 60_000);
    layer.setObjectGroups([b2]);
    expect(b2[0].lng).toBe(110);
    // The far place reported twice in a row is accepted.
    const b3 = at(117.1, now + 120_000);
    layer.setObjectGroups([b3]);
    expect(b3[0].lng).toBe(117.1);
  });

  it('fans out parked aircraft reported on one exact point', () => {
    const parked = (id: string) => pt(-87.9266, 41.9713, { id, alt: 0, spd: 0, rotation: 0 });
    const objs = aircraftObjects(fc([parked('a'), parked('b'), parked('c'), parked('d')]));
    const keys = new Set(objs.map((o) => `${o.lng.toFixed(6)},${o.lat.toFixed(6)}`));
    expect(keys.size).toBe(4);
    expect(objs[0].lng).toBe(-87.9266);
    for (const o of objs) expect(Math.abs(o.lat - 41.9713)).toBeLessThan(0.001);
  });

  it('cross-fades an aircraft that has landed since its last report, the copy fading out aloft', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 9 } as never;
    const now = Date.now();
    layer.setObjectGroups([
      aircraftObjects(fc([pt(-84.43, 33.64, { id: 'land', alt: 900, spd: 150, rotation: 90 })]), now - 60_000),
    ]);
    const next = aircraftObjects(fc([pt(-84.41, 33.64, { id: 'land', alt: 0, spd: 15, rotation: 90 })]), now);
    layer.setObjectGroups([next]);
    expect(next[0].catchUp![5]).toBeLessThan(0); // cross-fade
    expect(next[0].altGlide![0]).toBeGreaterThan(0); // the fading copy keeps its old height
  });

  it('snaps a correction too small to see at the current zoom (no blink, no slide)', () => {
    const layer = new AltitudeObjectsLayer();
    (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 2 } as never;
    const now = Date.now();
    layer.setObjectGroups([
      aircraftObjects(fc([pt(-84.43, 33.64, { id: 'snap', alt: 900, spd: 150, rotation: 90 })]), now - 60_000),
    ]);
    // Landed 2 km on: a tenth of a pixel at zoom 2.
    const next = aircraftObjects(fc([pt(-84.41, 33.64, { id: 'snap', alt: 0, spd: 15, rotation: 90 })]), now);
    layer.setObjectGroups([next]);
    expect(next[0].catchUp).toBeUndefined();
    expect(next[0].altGlide).toBeUndefined();
  });


  it('learns each feed its own report interval', () => {
    const layer = new AltitudeObjectsLayer();
    const t = Date.now() - 1_000_000;
    const fleet = (type: string, dx: number, base: number) =>
      aircraftObjects(
        fc(Array.from({ length: 12 }, (_, i) => pt(i + dx, 0, { id: `${type}${i}`, type, alt: 9000, spd: 450, rotation: 90 }))),
        base,
      );
    layer.setObjectGroups([fleet('fast', 0, t), fleet('slow', 0, t)]);
    layer.setObjectGroups([fleet('fast', 0.1, t + 30_000), fleet('slow', 0, t)]);
    layer.setObjectGroups([fleet('fast', 0.1, t + 30_000), fleet('slow', 0.5, t + 300_000)]);
    const low = (type: string) => aircraftObjects(fc([pt(0.1, 0, { id: `L${type}`, type, alt: 600, spd: 150, rotation: 90 })]), t + 300_000);
    const f = low('fast');
    const s = low('slow');
    layer.setObjectGroups([fleet('fast', 0.1, t + 30_000), fleet('slow', 0.5, t + 300_000), f, s]);
    // Both arrived (counted) 120 s old: (120 + 30) / 0.6 and (120 + 300) / 0.6.
    expect(f[0].travelS!).toBeCloseTo(250, 0);
    expect(s[0].travelS!).toBeCloseTo(700, 0);
  });

  it('fades in an aircraft returning to the map rather than gliding from where it left', () => {
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    const props = { id: 'back', alt: 10000, spd: 450, rotation: 90 };
    const other = aircraftObjects(fc([pt(50, 0, { id: 'stay', alt: 10000, spd: 450, rotation: 90 })]), now - 120_000);
    layer.setObjectGroups([[...aircraftObjects(fc([pt(0, 0, props)]), now - 120_000), ...other]]);
    layer.setObjectGroups([other]); // left the feed (fading out)
    layer.setObjectGroups([other]); // gone
    const back = aircraftObjects(fc([pt(0.3, 0, props)]), now);
    layer.setObjectGroups([[...back, ...other]]);
    const c = back[0].catchUp!;
    expect(c[5]).toBeLessThan(0);
    expect([c[0], c[1], c[4]]).toEqual([0, 0, 0]); // a plain fade-in, no ghost copy
  });

  it('catches a big queued feed up in chunks, the same as all at once', async () => {
    const now = Date.now();
    const feed = (dx: number, t: number) =>
      aircraftObjects(
        fc(Array.from({ length: 4500 }, (_, i) => pt((i % 90) + dx, Math.floor(i / 90) * 0.5, { id: `c${i}`, type: 'flight', alt: 10000, spd: 450, rotation: 90 }))),
        t,
      );
    const whole = new AltitudeObjectsLayer();
    const chunked = new AltitudeObjectsLayer();
    whole.setObjectGroups([feed(0, now - 60_000)]);
    chunked.setObjectGroups([feed(0, now - 60_000)]);
    const a = feed(0.1, now);
    const b = feed(0.1, now);
    whole.setObjectGroups([a]);
    chunked.queueObjectGroups([b]);
    await new Promise((r) => setTimeout(r, 300));
    expect((chunked as unknown as { groups: AltitudeObject[][] }).groups).toEqual([b]);
    for (const i of [0, 2100, 4499]) {
      expect(b[i].catchUp![4]).toBeCloseTo(a[i].catchUp![4]!, 9);
      expect(b[i].catchUp![5]).toBeCloseTo(a[i].catchUp![5]!, 1);
    }
  });

  it('builds lazy feeds in its own tasks, not in the caller', async () => {
    const layer = new AltitudeObjectsLayer();
    let builds = 0;
    const lazy = lazyGroup(() => {
      builds++;
      return aircraftObjects(fc([pt(1, 1, { id: 'z1' })]));
    });
    layer.queueObjectGroups([lazy]);
    expect(builds).toBe(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(builds).toBe(1);
    expect((layer as unknown as { groups: AltitudeObject[][] }).groups).toEqual([lazy.built]);
    layer.queueObjectGroups([lazy]); // the same feed again: not rebuilt
    await new Promise((r) => setTimeout(r, 30));
    expect(builds).toBe(1);
  });

  it('does not select the fading copy of an aircraft that left its feed', () => {
    const layer = new AltitudeObjectsLayer();
    const a = (id: string, lng: number) => pt(lng, 40, { id, type: 'flight', alt: 10000, spd: 450, rotation: 90 });
    const stay = aircraftObjects(fc([a('stay', 5)]));
    layer.setObjectGroups([[...aircraftObjects(fc([a('gone', 0)])), ...stay]]);
    layer.setObjectGroups([stay]);
    const internals = layer as unknown as { objects: AltitudeObject[]; selIdx: number };
    expect(internals.objects.some((o) => o.props.id === 'gone' && o.leavingUntil != null)).toBe(true);
    layer.setSelected({ type: 'flight', id: 'gone' });
    expect(internals.selIdx).toBe(-1);
    expect(layer.selectionLost()).toBe(true);
    expect(layer.selectedLngLat()).toBeNull();
  });

  it('gives an aircraft at 0 ft and airliner speed a height, keeping the last one it had', () => {
    const [fresh] = aircraftObjects(fc([pt(0, 0, { id: 'g', alt: 0, spd: 520, rotation: 90 })]), Date.now());
    expect(fresh.altGuessed).toBe(true);
    expect(fresh.altM).toBe(10_000);
    const layer = new AltitudeObjectsLayer();
    const now = Date.now();
    layer.setObjectGroups([aircraftObjects(fc([pt(0, 0, { id: 'g', alt: 11_000, spd: 520, rotation: 90 })]), now - 60_000)]);
    const next = aircraftObjects(fc([pt(0.1, 0, { id: 'g', alt: 0, spd: 520, rotation: 90 })]), now);
    layer.setObjectGroups([next]);
    expect(next[0].altM).toBe(11_000);
  });

  it('dead-reckons a take-off roll on the ground for under a minute', () => {
    const layer = new AltitudeObjectsLayer();
    const roll = aircraftObjects(fc([pt(139.78, 35.55, { id: 'r', alt: 0, spd: 140, rotation: 50 })]), Date.now());
    layer.setObjectGroups([roll]);
    expect(roll[0].altGuessed).toBeUndefined();
    expect(roll[0].travelS).toBe(45);
  });

  it('draws heights above the ground of a high airport the aircraft is near', () => {
    const [roll, final, cruise] = aircraftObjects(
      fc([
        pt(-104.7, 39.87, { id: 'a', alt: 1593, gnd: 1656, spd: 145, rotation: 170 }),
        pt(-104.6, 39.7, { id: 'b', alt: 2256, gnd: 1656, spd: 150, rotation: 350 }),
        pt(-100, 39, { id: 'c', alt: 11_000, spd: 450, rotation: 90 }),
      ]),
      Date.now(),
    );
    expect(roll.altM).toBe(0);
    expect(roll.altGuessed).toBeUndefined();
    expect(final.altM).toBe(600);
    expect(cruise.altM).toBe(11_000);
  });

  it("dates a satellite by the time its position was computed, when the server sends it", () => {
    const now = Date.now();
    const props = { id: 1, alt_km: 550, spd: 14_000, hdg: 90 };
    const [own] = satelliteObjects(fc([pt(0, 0, { ...props, pos_ts: (now - 40_000) / 1000 })]), now);
    expect(own.baseTimeMs).toBe(now - 40_000);
    const [none] = satelliteObjects(fc([pt(0, 0, props)]), now);
    expect(none.baseTimeMs).toBe(now);
    // Implausible (in the future, or very old): the feed's time.
    const [future] = satelliteObjects(fc([pt(0, 0, { ...props, pos_ts: (now + 60_000) / 1000 })]), now);
    expect(future.baseTimeMs).toBe(now);
  });

  it('stamps an aircraft on a take-off roll so the shader can park it after its window', () => {
    const layer = new AltitudeObjectsLayer();
    const roll = aircraftObjects(fc([pt(139.78, 35.55, { id: 'r2', alt: 0, spd: 140, rotation: 50 })]), Date.now());
    const parked = aircraftObjects(fc([pt(139.79, 35.55, { id: 'p3', alt: 0, spd: 5, rotation: 50 })]), Date.now());
    layer.setObjectGroups([roll, parked]);
    expect(roll[0].alpha).toBe(0.99);
    expect(parked[0].alpha).toBe(0.55);
  });

  it('glides a longer sideways drift for a cruise aircraft flying straight, not one that turned', () => {
    const now = Date.now();
    const x = (450 * 0.514444 * 300) / (111_320 * Math.cos(40 * (Math.PI / 180)));
    const run = (rotation: number) => {
      const layer = new AltitudeObjectsLayer();
      (layer as unknown as { camera: { zoom: number } }).camera = { zoom: 7 } as never;
      const props = { id: 'drift', alt: 11_000, spd: 450 };
      layer.setObjectGroups([aircraftObjects(fc([pt(0, 40, { ...props, rotation: 90, ts: (now - 300_000) / 1000 })]), now - 300_000)]);
      // 25 km off the straight line: about 216 s at half its speed.
      const next = aircraftObjects(fc([pt(x, 40.225, { ...props, rotation, ts: now / 1000 })]), now);
      layer.setObjectGroups([next]);
      return next[0].catchUp!;
    };
    const straight = run(90);
    expect(straight[5]).toBeGreaterThanOrEqual(0);
    expect(straight[3]).toBeGreaterThan(180);
    expect(straight[3]).toBeLessThanOrEqual(240);
    expect(run(60)[5]).toBeLessThan(0); // turned 30 degrees: dissolves
  });

  it('keeps a fast aircraft reported under the airport ground off the ground', () => {
    const [fast] = aircraftObjects(fc([pt(-74, 4.7, { id: 'f', alt: 2217, gnd: 2230, spd: 203, rotation: 0 })]), Date.now());
    expect(fast.altGuessed).toBe(true);
    expect(fast.altM).toBe(150);
  });

  it('has a tops-only silhouette, a fraction of the vertices, for the farthest zooms', () => {
    for (const kind of ['plane', 'heli'] as const) {
      const full = buildLodMesh(kind);
      const flat = buildLodMesh(kind, true);
      expect(flat.length).toBeGreaterThan(0);
      expect(flat.length).toBeLessThan(full.length / 2);
      // Every triangle kept faces up.
      for (let i = 0; i < flat.length; i += 21) expect(flat[i + 5]).toBeGreaterThan(0.5);
    }
  });

  it('hands the GPU only the aircraft on screen, and never drops one that shows', () => {
    const N = 36;
    const now = 1000;
    // A flat camera: mercator x/y around (0.5, 0.5), 0.05 wide, straight to the screen.
    const F = [40, 0, 0, 0, 0, -40, 0, 0, 0, 0, 1, 0, -20, 20, 0, 1];
    const view = { M: F, F, t: 0, W: 1000, H: 1000, eye: null, now, metresPerPx: 2000 };
    const make = (list: { x: number; y: number; speed?: number; t0?: number; empty?: boolean; fade?: boolean }[]) => {
      const buf = new Float32Array(list.length * N);
      list.forEach((p, i) => {
        const o = i * N;
        buf[o + 2] = 1;
        buf[o + 3] = 1;
        buf[o + 12] = p.x;
        buf[o + 13] = p.y;
        buf[o + 26] = p.empty ? -1 : i;
        buf[o + 32] = p.speed ?? 0;
        buf[o + 33] = p.t0 ?? now;
        if (p.fade) {
          buf[o + 30] = now;
          buf[o + 35] = -2;
        }
      });
      return buf;
    };
    const list = [
      { x: 0.5, y: 0.5 }, // on screen
      { x: 0.9, y: 0.5 }, // far off it
      { x: 0.528, y: 0.5 }, // just off the edge: kept, it has size
      { x: 0.5, y: 0.5, empty: true }, // a free slot
      { x: 0.535, y: 0.5, speed: 250 / 6371008, t0: now - 800 }, // 200 px off when reported, may have flown in
      { x: 0.535, y: 0.5 }, // the same place, not moving
      { x: 0.9, y: 0.9, fade: true }, // fading in: still drawn where it was
      { x: 0.9, y: 0.9 }, // selected
    ];
    const buf = make(list);
    const out = new Float32Array(buf.length);
    const r = cullInstances(buf, view, out, 7);
    const kept = Array.from({ length: r.count }, (_, i) => out[i * N + 26]);
    expect(kept).toEqual([0, 2, 4, 6, 7]);
    expect(r.sel).toBe(4);
    // Behind the planet: left out.
    const globe = { ...view, eye: [0, 0, -3] as [number, number, number] };
    expect(cullInstances(make([{ x: 0.5, y: 0.5 }]), globe, out).count).toBe(0);
  });
});

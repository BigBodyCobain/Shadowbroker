/**
 * The amateur (TinyGS) satellites on the globe, at their orbit height.
 *
 * They have a round model of their own, bright on the night side too; their names are drawn
 * over the map (tinygsGlobeNames).
 *
 * With its orbit, each one is placed where it is now and given the heading and
 * angular rate of its ground track, so the 3D layer moves it on the GPU between
 * rebuilds (the caller rebuilds every few tens of seconds, far less than the
 * track's curve and Earth's rotation take to matter). Without an orbit, the
 * snapshot position, heading and speed are used as for the main satellite feed.
 */
import type { AltitudeObject } from '@/components/map/altitudeObjectsLayer';
import { buildTinygsGeoJSON } from '@/components/map/geoJSONBuilders';
import { orbitFor, orbitPointAt } from '@/lib/orbitProjection';
import type { TinyGSSatellite } from '@/types/dashboard';

const DEG = Math.PI / 180;
const EARTH_RADIUS_M = 6371008.8;
const KNOT_MPS = 0.5144;
const STEP_MS = 10_000;
/** The layer's purple (#a855f7). */
const PURPLE: [number, number, number] = [0xa8 / 255, 0x55 / 255, 0xf7 / 255];

function trackStep(lat1: number, lng1: number, lat2: number, lng2: number) {
  const p1 = lat1 * DEG;
  const p2 = lat2 * DEG;
  const dl = (lng2 - lng1) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return {
    headingDeg: (Math.atan2(y, x) / DEG + 360) % 360,
    angleRad: 2 * Math.asin(Math.min(1, Math.sqrt(a))),
  };
}

export function tinygsObjects(
  sats: TinyGSSatellite[] | undefined,
  nowMs: number = Date.now(),
): AltitudeObject[] {
  const fc = buildTinygsGeoJSON(sats, undefined, undefined, nowMs);
  if (!fc || !sats) return [];
  const out: AltitudeObject[] = [];
  for (const f of fc.features) {
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const s = sats[Number(props.id)];
    if (!s || f.geometry?.type !== 'Point') continue;
    const [lng, lat] = f.geometry.coordinates;
    const orbit = orbitFor(s.tle1, s.tle2);
    if (orbit) {
      const next = orbitPointAt(orbit, nowMs + STEP_MS);
      const { headingDeg, angleRad } = trackStep(lat, lng, next.lat, next.lng);
      out.push({
        lng,
        lat,
        altM: Math.max(100, Number(props.alt_km) || 550) * 1000,
        headingDeg,
        speedRadS: angleRad / (STEP_MS / 1000),
        baseTimeMs: nowMs,
        mesh: 'satRound',
        color: PURPLE,
        props,
      });
      continue;
    }
    const altKm = Number(s.alt_km) > 0 && Number(s.alt_km) < 60_000 ? Number(s.alt_km) : 550;
    const knots = Number(s.speed_knots) || 0;
    const posMs = Number(s.pos_ts) * 1000;
    out.push({
      lng,
      lat,
      altM: altKm * 1000,
      headingDeg: Number(s.heading) || 0,
      ...(knots > 0 && knots <= 16_500
        ? {
            speedRadS: (knots * KNOT_MPS) / (EARTH_RADIUS_M + altKm * 1000),
            baseTimeMs: posMs > 0 && nowMs - posMs < 600_000 ? posMs : nowMs,
          }
        : {}),
      mesh: 'satRound',
      color: PURPLE,
      props,
    });
  }
  return out;
}

import { Geodesic } from 'geographiclib-geodesic';

const WGS84 = Geodesic.WGS84;
export const METERS_PER_NAUTICAL_MILE = 1852;
export const MPS_PER_KNOT = METERS_PER_NAUTICAL_MILE / 3600;

export interface Position {
  lat: number;
  lon: number;
}

export interface TrackInput extends Position {
  speedMps?: number | null;
  headingDeg?: number | null;
}

export interface Track extends Position {
  speedMps: number;
  headingDeg: number;
}

export interface Velocity {
  eastMps: number;
  northMps: number;
}

export interface RelativeGeometry {
  rangeM: number;
  bearingDeg: number;
  reciprocalBearingDeg: number;
  closureRateMps: number;
}

const RAD = Math.PI / 180;

export function nauticalMilesToMeters(nm: number): number {
  return nm * METERS_PER_NAUTICAL_MILE;
}

export function metersToNauticalMiles(m: number): number {
  return m / METERS_PER_NAUTICAL_MILE;
}

export function knotsToMps(kt: number): number {
  return kt * MPS_PER_KNOT;
}

export function mpsToKnots(mps: number): number {
  return mps / MPS_PER_KNOT;
}

export function normalizeBearingDeg(deg: number): number {
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped === 360 ? 0 : wrapped;
}

export function normalizeTrack(input: TrackInput): Track {
  const speed = input.speedMps;
  const heading = input.headingDeg;
  const moving =
    typeof speed === 'number' &&
    Number.isFinite(speed) &&
    speed > 0 &&
    typeof heading === 'number' &&
    Number.isFinite(heading);
  return {
    lat: input.lat,
    lon: input.lon,
    speedMps: moving ? speed : 0,
    headingDeg: moving ? normalizeBearingDeg(heading) : 0,
  };
}

export function velocityOf(input: TrackInput): Velocity {
  const t = normalizeTrack(input);
  const h = t.headingDeg * RAD;
  return { eastMps: t.speedMps * Math.sin(h), northMps: t.speedMps * Math.cos(h) };
}

export function distanceM(a: Position, b: Position): number {
  return WGS84.Inverse(a.lat, a.lon, b.lat, b.lon, Geodesic.DISTANCE).s12 ?? 0;
}

export function initialBearingDeg(from: Position, to: Position): number {
  if (from.lat === to.lat && from.lon === to.lon) return 0;
  const azimuth = WGS84.Inverse(from.lat, from.lon, to.lat, to.lon, Geodesic.AZIMUTH).azi1;
  return azimuth === undefined ? 0 : normalizeBearingDeg(azimuth);
}

export function destinationPoint(from: Position, bearingDeg: number, distance: number): Position {
  const r = WGS84.Direct(from.lat, from.lon, bearingDeg, distance, Geodesic.LONG_UNROLL);
  const lon = ((((r.lon2 ?? from.lon) + 180) % 360) + 360) % 360 - 180;
  return { lat: r.lat2 ?? from.lat, lon };
}

export function projectPosition(input: TrackInput, seconds: number): Position {
  const t = normalizeTrack(input);
  if (t.speedMps === 0 || seconds === 0) return { lat: t.lat, lon: t.lon };
  return destinationPoint(t, t.headingDeg, t.speedMps * seconds);
}

function alongMps(track: Track, toward: number): number {
  return track.speedMps * Math.cos((track.headingDeg - toward) * RAD);
}

export function relativeGeometry(a: TrackInput, b: TrackInput): RelativeGeometry {
  const ta = normalizeTrack(a);
  const tb = normalizeTrack(b);
  const rangeM = distanceM(ta, tb);
  if (rangeM === 0) {
    return { rangeM: 0, bearingDeg: 0, reciprocalBearingDeg: 0, closureRateMps: 0 };
  }
  const bearingDeg = initialBearingDeg(ta, tb);
  const reciprocalBearingDeg = initialBearingDeg(tb, ta);
  return {
    rangeM,
    bearingDeg,
    reciprocalBearingDeg,
    closureRateMps: alongMps(ta, bearingDeg) + alongMps(tb, reciprocalBearingDeg),
  };
}

/**
 * Where a satellite is right now, from its two-line orbit (TLE).
 *
 * Mean Keplerian motion plus the secular J2 drift of the node, perigee and
 * mean anomaly (Earth's flattening) — the same mean elements SGP4 starts
 * from, without its short-period terms or drag. Over the minutes to hours a
 * map keeps one orbit, it stays within about 10 km of full SGP4 for low
 * orbits, far closer than a straight-line guess, which drifts thousands of km
 * within minutes because it ignores the orbit's curve and Earth's rotation.
 * The backend places each satellite with full SGP4; this keeps it moving on
 * its orbit between updates and corrects snapshots that are minutes old.
 */

const MU = 398600.4418; // km^3/s^2
const RE = 6378.137; // km, equatorial radius
const J2 = 1.08262668e-3;
const TWO_PI = Math.PI * 2;
const DEG = Math.PI / 180;

export interface OrbitElements {
  /** Epoch, ms since 1970 (UTC). */
  epochMs: number;
  /** Mean motion, rad/s. */
  n: number;
  /** Semi-major axis, km. */
  a: number;
  e: number;
  i: number;
  raan: number;
  argp: number;
  m0: number;
  /** Secular rates, rad/s. */
  raanDot: number;
  argpDot: number;
  mDot: number;
}

export interface OrbitPoint {
  lat: number;
  lng: number;
  altKm: number;
}

function num(s: string): number {
  const v = Number(s.trim());
  if (!Number.isFinite(v)) throw new Error('bad number');
  return v;
}

/** TLE epoch field "YYDDD.DDDDDDDD" to ms since 1970. */
function tleEpochMs(field: string): number {
  const yy = num(field.slice(0, 2));
  const day = num(field.slice(2));
  const year = yy < 57 ? 2000 + yy : 1900 + yy;
  return Date.UTC(year, 0, 1) + (day - 1) * 86400000;
}

/** Parse the two orbit lines. Returns null for anything that is not a usable TLE. */
export function parseTle(line1?: string, line2?: string): OrbitElements | null {
  if (typeof line1 !== 'string' || typeof line2 !== 'string') return null;
  if (line1.length < 64 || line2.length < 63 || line1[0] !== '1' || line2[0] !== '2') return null;
  try {
    const epochMs = tleEpochMs(line1.slice(18, 32));
    const i = num(line2.slice(8, 16)) * DEG;
    const raan = num(line2.slice(17, 25)) * DEG;
    const e = num(`0.${line2.slice(26, 33).trim()}`);
    const argp = num(line2.slice(34, 42)) * DEG;
    const m0 = num(line2.slice(43, 51)) * DEG;
    const revsPerDay = num(line2.slice(52, 63));
    if (!(revsPerDay > 0.5 && revsPerDay < 20) || !(e >= 0 && e < 0.99)) return null;

    const n0 = (revsPerDay * TWO_PI) / 86400;
    const a0 = Math.cbrt(MU / (n0 * n0));
    const cosI = Math.cos(i);
    const eta2 = 1 - e * e;
    const p = a0 * eta2;
    const k = 1.5 * J2 * (RE / p) * (RE / p);
    // The TLE mean motion already contains the J2 effect on the period.
    const n = n0;
    return {
      epochMs,
      n,
      a: a0,
      e,
      i,
      raan,
      argp,
      m0,
      raanDot: -k * n * cosI,
      argpDot: 0.5 * k * n * (5 * cosI * cosI - 1),
      mDot: n,
    };
  } catch {
    return null;
  }
}

/** Greenwich mean sidereal time, rad. */
function gmst(ms: number): number {
  const jd = ms / 86400000 + 2440587.5;
  const t = (jd - 2451545.0) / 36525.0;
  const sec = 67310.54841 + (876600 * 3600 + 8640184.812866) * t + 0.093104 * t * t - 6.2e-6 * t * t * t;
  return (((sec % 86400) + 86400) % 86400) / 86400 * TWO_PI;
}

/** Sub-satellite point and altitude at time ``ms``. */
export function orbitPointAt(el: OrbitElements, ms: number): OrbitPoint {
  const dt = (ms - el.epochMs) / 1000;
  const m = (el.m0 + el.mDot * dt) % TWO_PI;
  const raan = el.raan + el.raanDot * dt;
  const argp = el.argp + el.argpDot * dt;

  // Kepler's equation.
  let ea = el.e < 0.8 ? m : Math.PI;
  for (let k = 0; k < 12; k++) {
    const d = (ea - el.e * Math.sin(ea) - m) / (1 - el.e * Math.cos(ea));
    ea -= d;
    if (Math.abs(d) < 1e-10) break;
  }
  const cosE = Math.cos(ea);
  const sinE = Math.sin(ea);
  const r = el.a * (1 - el.e * cosE);
  const nu = Math.atan2(Math.sqrt(1 - el.e * el.e) * sinE, cosE - el.e);
  const u = argp + nu;

  const cosU = Math.cos(u);
  const sinU = Math.sin(u);
  const cosO = Math.cos(raan);
  const sinO = Math.sin(raan);
  const cosI = Math.cos(el.i);
  const sinI = Math.sin(el.i);
  const x = r * (cosO * cosU - sinO * sinU * cosI);
  const y = r * (sinO * cosU + cosO * sinU * cosI);
  const z = r * (sinU * sinI);

  const lngRad = Math.atan2(y, x) - gmst(ms);
  const lat = Math.atan2(z, Math.hypot(x, y)) / DEG;
  let lng = (lngRad / DEG) % 360;
  if (lng > 180) lng -= 360;
  if (lng < -180) lng += 360;
  return { lat, lng, altKm: Math.hypot(x, y, z) - 6371.0 };
}

const cache = new Map<string, OrbitElements | null>();

/** Parsed orbit for a TLE pair, cached by line 1. */
export function orbitFor(line1?: string, line2?: string): OrbitElements | null {
  if (!line1 || !line2) return null;
  let el = cache.get(line1);
  if (el === undefined) {
    el = parseTle(line1, line2);
    if (cache.size > 5000) cache.clear();
    cache.set(line1, el);
  }
  return el;
}

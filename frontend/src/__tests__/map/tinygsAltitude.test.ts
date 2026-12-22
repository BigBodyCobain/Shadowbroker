import { describe, expect, it } from 'vitest';
import { tinygsObjects } from '@/components/map/tinygsAltitude';
import { orbitFor, orbitPointAt } from '@/lib/orbitProjection';

const L1 = '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992';
const L2 = '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442';
const EPOCH = 1559736778000;

describe('tinygsObjects (purple satellites on the globe)', () => {
  it('puts a satellite with an orbit at orbit height, moving along its track', () => {
    const [o] = tinygsObjects([{ name: 'SAT', lat: 0, lng: 0, tle1: L1, tle2: L2 }], EPOCH);
    expect(o.mesh).toBe('satRound');
    expect(o.altM).toBeGreaterThan(380_000);
    expect(o.altM).toBeLessThan(450_000);
    expect(o.props.type).toBe('tinygs_satellite');
    // A low orbit's ground track turns about 360° in ~92 minutes.
    expect(o.speedRadS! * 92 * 60).toBeGreaterThan(5.5);
    expect(o.speedRadS! * 92 * 60).toBeLessThan(7);
    // Moving along the heading for a minute lands near where the orbit says.
    const p = orbitPointAt(orbitFor(L1, L2)!, EPOCH + 60_000);
    const d = o.speedRadS! * 60;
    const h = (o.headingDeg * Math.PI) / 180;
    const la = (o.lat * Math.PI) / 180;
    const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(h));
    const lng2 = o.lng + (Math.atan2(Math.sin(h) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2)) * 180) / Math.PI;
    expect(Math.abs((lat2 * 180) / Math.PI - p.lat)).toBeLessThan(0.5);
    expect(Math.abs(lng2 - p.lng)).toBeLessThan(0.5);
  });

  it('without an orbit uses the snapshot, off the ground', () => {
    const [o] = tinygsObjects([{ name: 'OLD', lat: 10, lng: 20, alt_km: 600 }], EPOCH);
    expect([o.lng, o.lat, o.altM]).toEqual([20, 10, 600_000]);
    expect(tinygsObjects(undefined)).toEqual([]);
  });
});

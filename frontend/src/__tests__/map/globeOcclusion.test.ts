import { describe, expect, it } from 'vitest';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { isBehindGlobe } from '@/components/map/globeOcclusion';

/**
 * A stand-in map: project/unproject round-trip a location unless it is on the
 * far hemisphere from the camera's centre, where the screen point lands on the
 * front surface instead (what MapLibre's globe does).
 */
function fakeMap(type: 'globe' | 'mercator', centerLng = 0): MaplibreMap {
  const front = (lng: number) => {
    let d = Math.abs(lng - centerLng) % 360;
    if (d > 180) d = 360 - d;
    return d < 90;
  };
  return {
    getProjection: () => ({ type }),
    project: ([lng, lat]: [number, number]) => ({ x: lng, y: lat }),
    unproject: ({ x, y }: { x: number; y: number }) =>
      type === 'globe' && !front(x) ? { lng: centerLng + 30, lat: y * 0.2 } : { lng: x, lat: y },
  } as unknown as MaplibreMap;
}

describe('isBehindGlobe', () => {
  it('is always false on the flat map', () => {
    expect(isBehindGlobe(fakeMap('mercator'), 170, 10)).toBe(false);
  });

  it('keeps locations on the near side of the globe', () => {
    expect(isBehindGlobe(fakeMap('globe'), 20, 45)).toBe(false);
    expect(isBehindGlobe(fakeMap('globe', 175), -178, 0)).toBe(false); // across the antimeridian
  });

  it('flags locations on the far side', () => {
    expect(isBehindGlobe(fakeMap('globe'), 170, 10)).toBe(true);
    expect(isBehindGlobe(fakeMap('globe', 175), 0, 0)).toBe(true);
  });
});

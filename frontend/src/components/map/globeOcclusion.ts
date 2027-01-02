import type { Map as MaplibreMap } from 'maplibre-gl';

/**
 * True when a location sits on the far side of the 3D globe.
 *
 * map.project() still returns a screen point for a location behind the planet,
 * so screen-space code (label declutter, HUD avoidance) would otherwise reserve
 * room for labels nobody can see. A location you can see projects and unprojects
 * back to itself; one behind the globe unprojects to the front surface (or to the
 * limb), far from where it started. Always false on the flat map.
 */
export function isBehindGlobe(map: MaplibreMap, lng: number, lat: number): boolean {
  if (map.getProjection?.()?.type !== 'globe') return false;
  const back = map.unproject(map.project([lng, lat]));
  const dLat = Math.abs(back.lat - lat);
  let dLng = Math.abs(back.lng - lng) % 360;
  if (dLng > 180) dLng = 360 - dLng;
  return dLat > 0.5 || dLng * Math.cos((lat * Math.PI) / 180) > 0.5;
}

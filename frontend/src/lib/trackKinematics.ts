import { Geodesic } from 'geographiclib-geodesic';

export interface Position {
  lat: number;
  lon: number;
}

export function distanceM(a: Position, b: Position): number {
  return Geodesic.WGS84.Inverse(a.lat, a.lon, b.lat, b.lon, Geodesic.DISTANCE).s12 ?? 0;
}

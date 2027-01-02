import { API_BASE } from '@/lib/api';
import {
  boundsForCoordinate,
  boundsForPlaceRank,
  parseCoordinateInput,
  sanitizeGeocodeBbox,
  type Bounds,
} from '@/lib/mapZoom';

export type PlaceCategory = 'COORDS' | 'COUNTRY' | 'REGION' | 'CITY' | 'ADDRESS' | 'PLACE';

export interface PlaceSearchResult {
  label: string;
  sublabel: string;
  category: PlaceCategory;
  lat: number;
  lng: number;
  bounds?: Bounds;
}

export function classifyPlace(addresstype?: string, placeRank?: number): PlaceCategory {
  const t = (addresstype || '').toLowerCase();
  if (t === 'country' || (typeof placeRank === 'number' && placeRank <= 5)) return 'COUNTRY';
  if (
    t === 'state' ||
    t === 'province' ||
    t === 'region' ||
    t === 'county' ||
    (typeof placeRank === 'number' && placeRank <= 12)
  ) {
    return 'REGION';
  }
  if (
    t === 'city' ||
    t === 'town' ||
    t === 'village' ||
    t === 'municipality' ||
    t === 'suburb' ||
    t === 'district' ||
    (typeof placeRank === 'number' && placeRank <= 19)
  ) {
    return 'CITY';
  }
  if (
    t === 'house' ||
    t === 'building' ||
    t === 'road' ||
    t === 'street' ||
    t === 'residential' ||
    t === 'postcode' ||
    (typeof placeRank === 'number' && placeRank >= 24)
  ) {
    return 'ADDRESS';
  }
  return 'PLACE';
}

export function parseInstantCoordinateResult(raw: string): PlaceSearchResult | null {
  const coords = parseCoordinateInput(raw);
  if (!coords) return null;
  const label = `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`;
  return {
    label,
    sublabel: 'Direct geographic coordinates',
    category: 'COORDS',
    lat: coords.lat,
    lng: coords.lng,
    bounds: boundsForCoordinate(coords.lat, coords.lng, coords.decimals),
  };
}

/** Self-hosted backend geocoding proxy — supports addresses, cities, landmarks, and countries. */
export async function searchPlaces(
  query: string,
  limit = 5,
  signal?: AbortSignal,
): Promise<PlaceSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const instant = parseInstantCoordinateResult(q);
  if (instant) return [instant];

  const res = await fetch(
    `${API_BASE}/api/geocode/search?q=${encodeURIComponent(q)}&limit=${encodeURIComponent(String(limit))}`,
    { signal },
  );
  if (!res.ok) {
    throw new Error(`Geocode HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    results?: Array<{
      label: string;
      lat: number;
      lng: number;
      bbox?: string[];
      place_rank?: number;
      addresstype?: string;
    }>;
  };
  return (data?.results || [])
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng) && Boolean(r.label))
    .map((r) => {
      const category = classifyPlace(r.addresstype, r.place_rank);
      return {
        label: r.label,
        sublabel: `${r.lat.toFixed(4)}, ${r.lng.toFixed(4)}`,
        category,
        lat: r.lat,
        lng: r.lng,
        bounds:
          sanitizeGeocodeBbox(r.bbox, r.lat, r.lng) ??
          boundsForPlaceRank(r.lat, r.lng, r.place_rank),
      };
    });
}

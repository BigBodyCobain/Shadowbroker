/**
 * Public viewer place, address, and country search via Photon (komoot / OpenStreetMap).
 * Replaces frontend/src/lib/placeSearch.ts at build time so visitors on shadowbroker.dev/map
 * can search street addresses, cities, landmarks, countries, and coordinates straight from
 * their browser with zero API keys and zero backend dependency.
 */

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

const PHOTON_URL = 'https://photon.komoot.io/api/';

const PHOTON_TYPE_RANK: Record<string, number> = {
  country: 4,
  state: 8,
  county: 12,
  city: 16,
  district: 19,
  locality: 19,
  street: 26,
  house: 30,
};

function classifyPhotonType(ptype?: string): PlaceCategory {
  const t = (ptype || '').toLowerCase();
  if (t === 'country') return 'COUNTRY';
  if (t === 'state' || t === 'county') return 'REGION';
  if (t === 'city' || t === 'district' || t === 'locality') return 'CITY';
  if (t === 'house' || t === 'street') return 'ADDRESS';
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

interface PhotonFeature {
  geometry?: { coordinates?: number[] };
  properties?: {
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    town?: string;
    village?: string;
    district?: string;
    state?: string;
    country?: string;
    postcode?: string;
    type?: string;
    extent?: number[];
  };
}

export async function searchPlaces(
  query: string,
  limit = 5,
  signal?: AbortSignal,
): Promise<PlaceSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const instant = parseInstantCoordinateResult(q);
  if (instant) return [instant];

  const params = new URLSearchParams({
    q,
    limit: String(Math.max(1, Math.min(10, limit))),
    lang: 'en',
  });
  const res = await fetch(`${PHOTON_URL}?${params.toString()}`, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!res.ok) {
    throw new Error(`Photon HTTP ${res.status}`);
  }
  const data = (await res.json()) as { features?: PhotonFeature[] };
  const results: PlaceSearchResult[] = [];
  const seen = new Set<string>();

  for (const feat of data?.features || []) {
    const coords = feat?.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const [lng, lat] = coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const p = feat.properties || {};
    const streetLine = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
    const parts: string[] = [];
    for (const piece of [
      p.name,
      streetLine,
      p.city || p.town || p.village || p.district,
      p.state,
      p.country,
    ]) {
      if (piece && !parts.includes(piece)) parts.push(piece);
    }
    const label = parts.join(', ') || q;
    const dedupKey = `${label.toLowerCase()}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    let nominatimBbox: string[] | undefined;
    if (Array.isArray(p.extent) && p.extent.length === 4) {
      // Photon extent is [west, north, east, south]; sanitizeGeocodeBbox expects [south, north, west, east]
      const [west, north, east, south] = p.extent;
      if ([west, north, east, south].every(Number.isFinite)) {
        nominatimBbox = [String(south), String(north), String(west), String(east)];
      }
    }
    const rank = p.type ? PHOTON_TYPE_RANK[p.type.toLowerCase()] : undefined;
    const category = classifyPhotonType(p.type);
    results.push({
      label,
      sublabel: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      category,
      lat,
      lng,
      bounds: sanitizeGeocodeBbox(nominatimBbox, lat, lng) ?? boundsForPlaceRank(lat, lng, rank),
    });
  }

  return results;
}

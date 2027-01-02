import type { LightSpecification, Map as MaplibreMap, SkySpecification, StyleSpecification } from 'maplibre-gl';
import { subsolarPoint } from '@/utils/solarTerminator';

/**
 * ShadowBroker's zero-config basemap uses OpenFreeMap vector styles.
 * Operators who configure CARTO_API_KEY keep the existing CARTO raster
 * basemap path. This avoids CARTO's unkeyed "API KEY REQUIRED" watermark
 * without taking the configured provider away from existing installs.
 */

export type BasemapTheme = 'dark' | 'light';

export const OPENFREEMAP_STYLE_URLS: Record<BasemapTheme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
};

const CARTO_SUBDOMAINS = ['a', 'b', 'c', 'd'] as const;
const CARTO_RASTER_STYLE: Record<BasemapTheme, string> = {
  dark: 'dark_all',
  light: 'light_all',
};

export const OSM_ATTRIBUTION_HTML =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
export const CARTO_ATTRIBUTION_HTML =
  '<a href="https://carto.com/attribution" target="_blank" rel="noopener">CARTO</a>';
export const OPENFREEMAP_ATTRIBUTION_HTML =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://openmaptiles.org" target="_blank" rel="noopener">OpenMapTiles</a>';

/** Tile URL templates for the optional CARTO raster style. */
export function cartoTileUrls(theme: BasemapTheme, cartoApiKey: string): string[] {
  const style = CARTO_RASTER_STYLE[theme];
  const key = cartoApiKey.trim();
  return CARTO_SUBDOMAINS.map(
    (s) =>
      `https://${s}.basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}@2x.png?key=${encodeURIComponent(key)}`,
  );
}

/**
 * Use OpenFreeMap by default. CARTO is retained as an opt-in compatibility
 * path when an operator has already configured CARTO_API_KEY.
 */
export function buildBasemapStyle(
  theme: BasemapTheme,
  cartoApiKey?: string | null,
  mapStyle?: string,
): string | StyleSpecification {
  if (mapStyle === 'OSM') {
    return {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        osm: {
          type: 'raster',
          tiles: ['/api/osm-tile/{z}/{x}/{y}.png'],
          tileSize: 256,
          maxzoom: 19,
          attribution: OSM_ATTRIBUTION_HTML,
        },
      },
      layers: [
        {
          id: 'osm-base',
          type: 'raster',
          source: 'osm',
          minzoom: 0,
          maxzoom: 22,
        },
      ],
    };
  }

  const key = (cartoApiKey || '').trim();
  if (!key) return OPENFREEMAP_STYLE_URLS[theme];

  const sourceId = `carto-${theme}`;
  return {
    version: 8,
    sources: {
      [sourceId]: {
        type: 'raster',
        tiles: cartoTileUrls(theme, key),
        tileSize: 256,
        attribution: `${OSM_ATTRIBUTION_HTML} ${CARTO_ATTRIBUTION_HTML}`,
      },
    },
    layers: [{ id: `${sourceId}-layer`, type: 'raster', source: sourceId, minzoom: 0, maxzoom: 22 }],
  };
}

export const darkStyle = buildBasemapStyle('dark');
export const lightStyle = buildBasemapStyle('light');

/**
 * Basemap palette matching the ShadowBroker website (navy land, near-black sea, faint cyan
 * borders). Sensor modes are applied on top as canvas filters in globals.css.
 * Only touches layers that exist, so CARTO raster styles are left alone.
 */
export type BasemapPalette = 'navy' | 'globe';

type PaletteSpec = {
  land: string;
  water: string;
  waterway: string;
  cover: string;
  residential: string;
  building: string;
  buildingLine: string;
  roadMinor: string;
  roadMajor: string;
  roadCasing: string;
  rail: string;
  borderState: string;
  borderCountry: string;
  waterText: string;
  placeText: string;
  halo: string;
  /** Optional: motorway centre line, runways and airport areas (black in the stock style). */
  motorwayInner?: string;
  runway?: string;
  aeroway?: string;
};

const PALETTES: Record<BasemapPalette, PaletteSpec> = {
  navy: {
    land: '#0a1524', water: '#02060d', waterway: '#040a14', cover: '#0d1a2d', residential: '#0c182a',
    building: '#0a1424', buildingLine: '#14243a', roadMinor: '#112036', roadMajor: '#16283f',
    roadCasing: 'rgba(40,80,130,0.55)', rail: '#18294a', borderState: 'rgba(64,160,255,0.16)',
    borderCountry: 'rgba(69,190,255,0.32)', waterText: 'rgba(90,130,175,0.75)', placeText: '#6a83a3',
    halo: 'rgba(2,5,11,0.85)',
  },
  // The same navy, lifted for the 3D globe: the whole planet is far smaller on screen
  // than the flat map, so the darkest navy reads as a black ball.
  globe: {
    land: '#1f3f66', water: '#0d2442', waterway: '#10294a', cover: '#22446c', residential: '#214269',
    building: '#1e3d63', buildingLine: '#2a4c78', roadMinor: '#254670', roadMajor: '#2e5280',
    roadCasing: 'rgba(60,110,170,0.6)', rail: '#24406a', borderState: 'rgba(90,180,255,0.28)',
    borderCountry: 'rgba(110,210,255,0.55)', waterText: 'rgba(130,175,220,0.85)', placeText: '#9db4d2',
    halo: 'rgba(4,10,20,0.85)', motorwayInner: '#3a6292', runway: '#2a4a72', aeroway: '#244469',
  },
};

function paintTable(c: PaletteSpec): Record<string, Record<string, unknown>> {
  return {
    background: { 'background-color': c.land },
    water: { 'fill-color': c.water },
    waterway: { 'line-color': c.waterway },
    landcover_ice_shelf: { 'fill-color': c.cover },
    landcover_glacier: { 'fill-color': c.cover },
    landuse_residential: { 'fill-color': c.residential },
    landcover_wood: { 'fill-color': c.cover },
    landuse_park: { 'fill-color': c.cover },
    building: { 'fill-color': c.building, 'fill-outline-color': c.buildingLine },
    highway_path: { 'line-color': c.roadMinor },
    highway_minor: { 'line-color': c.roadMinor },
    highway_major_casing: { 'line-color': c.roadCasing },
    highway_major_inner: { 'line-color': c.land },
    highway_major_subtle: { 'line-color': c.roadMajor },
    highway_motorway_casing: { 'line-color': c.roadCasing },
    highway_motorway_subtle: { 'line-color': c.roadMajor },
    railway: { 'line-color': c.rail },
    railway_minor: { 'line-color': c.rail },
    railway_transit: { 'line-color': c.rail },
    // Rail dashes and piers keep the stock near-black otherwise: black slabs on navy.
    railway_dashline: { 'line-color': c.land },
    railway_minor_dashline: { 'line-color': c.land },
    railway_transit_dashline: { 'line-color': c.land },
    road_area_pier: { 'fill-color': c.land },
    road_pier: { 'line-color': c.land },
    boundary_state: { 'line-color': c.borderState },
    'boundary_country_z0-4': { 'line-color': c.borderCountry },
    'boundary_country_z5-': { 'line-color': c.borderCountry },
    water_name: { 'text-color': c.waterText, 'text-halo-color': c.water },
    ...(c.motorwayInner ? { highway_motorway_inner: { 'line-color': c.motorwayInner } } : {}),
    ...(c.runway
      ? {
          'aeroway-runway': { 'line-color': c.runway },
          'aeroway-runway-casing': { 'line-color': 'rgba(70,120,180,0.55)' },
          'aeroway-taxiway': { 'line-color': c.runway },
        }
      : {}),
    ...(c.aeroway ? { 'aeroway-area': { 'fill-color': c.aeroway } } : {}),
  };
}

type LoosePaintMap = {
  getLayer: (id: string) => unknown;
  getPaintProperty: (id: string, prop: string) => unknown;
  setPaintProperty: (id: string, prop: string, value: unknown) => void;
  getStyle: () => { layers?: { id: string }[] } | undefined;
};

/** Apply a basemap palette. Idempotent: returns early when the background already matches. */
export function applyBasemapPalette(maplibreMap: MaplibreMap, palette: BasemapPalette = 'navy'): void {
  // Paint property names here are plain strings from the table above.
  const map = maplibreMap as unknown as LoosePaintMap;
  const c = PALETTES[palette] ?? PALETTES.navy;
  try {
    if (!map.getLayer('background') || !map.getLayer('water')) return;
    if (map.getPaintProperty('background', 'background-color') === c.land) return;
    for (const [id, paint] of Object.entries(paintTable(c))) {
      if (!map.getLayer(id)) continue;
      for (const [prop, value] of Object.entries(paint)) map.setPaintProperty(id, prop, value);
    }
    for (const layer of map.getStyle()?.layers ?? []) {
      if (!layer.id.startsWith('place_') && !layer.id.startsWith('highway_name')) continue;
      map.setPaintProperty(layer.id, 'text-color', c.placeText);
      map.setPaintProperty(layer.id, 'text-halo-color', c.halo);
    }
  } catch {
    // Style still loading or a custom style without these layers — keep the stock colours.
  }
}

/** Back-compat name used by the viewer for the default look. */
export function applyNavyBasemap(maplibreMap: MaplibreMap): void {
  applyBasemapPalette(maplibreMap, 'navy');
}

/**
 * Atmosphere for the 3D globe: a glow round the planet that fades out as you zoom
 * in, so street level looks exactly like the flat map. The flat map gets no sky
 * at all, which keeps its look unchanged. Idempotent, and safe to call on every
 * styledata event because a basemap switch wipes the sky.
 */
export const GLOBE_SKY: SkySpecification = {
  'sky-color': '#04101f',
  'horizon-color': '#2a66a8',
  'fog-color': '#0b2a4a',
  'sky-horizon-blend': 0.85,
  'horizon-fog-blend': 0.6,
  'fog-ground-blend': 0.5,
  // Lit from the real Sun (see globeSunLight), so the haze sits on the day side only.
  'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.12, 5, 0.12, 7, 0],
};

/** Day and night ends of the horizon and fog colours. */
const SKY_DAY = { horizon: [0x2a, 0x66, 0xa8], fog: [0x0b, 0x2a, 0x4a] };
const SKY_NIGHT = { horizon: [0x0c, 0x1c, 0x34], fog: [0x05, 0x0f, 0x1e] };
const mixHex = (a: number[], b: number[], t: number) =>
  '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');

/**
 * The globe sky for a view centred where it is `night` (0 day .. 1 night) by the Sun: the
 * horizon band and fog, seen when the camera is tilted, dim on the night side instead of
 * glowing day-blue there.
 */
export function globeSky(night: number): SkySpecification {
  if (night <= 0) return GLOBE_SKY;
  return {
    ...GLOBE_SKY,
    'horizon-color': mixHex(SKY_DAY.horizon, SKY_NIGHT.horizon, night),
    'fog-color': mixHex(SKY_DAY.fog, SKY_NIGHT.fog, night),
  };
}

/** How night it is at a point (0 day .. 1 night), as the night layer shades it, in steps of 0.1. */
export function nightAt(lng: number, lat: number, date: Date = new Date()): number {
  const sun = subsolarPoint(date);
  const r = Math.PI / 180;
  const d =
    Math.sin(lat * r) * Math.sin(sun.lat * r) + Math.cos(lat * r) * Math.cos(sun.lat * r) * Math.cos((lng - sun.lng) * r);
  const t = Math.min(1, Math.max(0, (d + 0.21) / 0.245));
  return Math.round((1 - t * t * (3 - 2 * t)) * 10) / 10;
}

const DEFAULT_LIGHT: LightSpecification = { anchor: 'viewport', position: [1.15, 210, 30] };

/**
 * A map-anchored light coming from the Sun's real direction. A map-anchored light turns
 * with the globe, in the same frame as its sphere points (x through 0°N 90°E, y through
 * the North Pole, z through 0°N 0°E), and MapLibre's atmosphere treats the negated
 * position as the direction towards the Sun.
 */
export function globeSunLight(date: Date = new Date()): LightSpecification {
  const { lng, lat } = subsolarPoint(date);
  const r = Math.PI / 180;
  // Unit vector away from the Sun, in MapLibre's globe frame.
  const x = -Math.sin(lng * r) * Math.cos(lat * r);
  const y = -Math.sin(lat * r);
  const z = -Math.cos(lng * r) * Math.cos(lat * r);
  const polar = Math.acos(Math.max(-1, Math.min(1, z))) / r;
  const azimuth = (((Math.atan2(y, x) / r - 90) % 360) + 360) % 360;
  return { anchor: 'map', position: [1.15, +azimuth.toFixed(2), +polar.toFixed(2)] };
}

export function syncGlobeSky(map: MaplibreMap, globe: boolean): void {
  try {
    // Reinforce projection after async style loads or switches so globe mode never falls back to flat.
    const targetProjection = globe ? 'globe' : 'mercator';
    if (
      typeof map.setProjection === 'function' &&
      map.getProjection?.()?.type !== targetProjection
    ) {
      map.setProjection({ type: targetProjection });
    }
    // setSky throws while a new style is still parsing; the next styledata event retries.
    // (isStyleLoaded() is no guard here: it stays false while any tile is in flight.)
    const current = map.getSky();
    const light = globe ? globeSunLight() : DEFAULT_LIGHT;
    if (JSON.stringify(map.getLight()) !== JSON.stringify(light)) map.setLight(light);
    if (globe) {
      const c = map.getCenter();
      const sky = globeSky(nightAt(c.lng, c.lat));
      if (JSON.stringify(current) !== JSON.stringify(sky)) map.setSky(sky);
    } else if (current && Object.keys(current).length) {
      // MapLibre treats an empty sky as "none" (all transparent); its Map typings omit the optional.
      (map.setSky as (sky?: SkySpecification) => MaplibreMap)(undefined);
    }
  } catch {
    /* style mid-reload */
  }
}

export interface WebglRecoveryOptions {
  isGlobe: boolean;
  theme: string;
  basemapPalette: BasemapPalette;
  customLayerIds: readonly string[];
  ensureCustomLayers?: (map: MaplibreMap) => void;
}

/**
 * Recover MapLibre + custom 3D globe WebGL layers after a `webglcontextrestored` event
 * (e.g. Edge/Windows GPU sleep or driver reset). Removes stale custom layers so MapLibre
 * invokes `onAdd(map, restoredGl)` and recompiles shaders/VAOs without losing feed state.
 */
export function recoverMapWebglContext(map: MaplibreMap, opts: WebglRecoveryOptions): void {
  try {
    for (const layerId of opts.customLayerIds) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
    }
    if (opts.theme !== 'light') applyBasemapPalette(map, opts.basemapPalette);
    syncGlobeSky(map, opts.isGlobe);
    opts.ensureCustomLayers?.(map);
    map.triggerRepaint?.();
  } catch {
    /* style mid-reload or context unavailable */
  }
}

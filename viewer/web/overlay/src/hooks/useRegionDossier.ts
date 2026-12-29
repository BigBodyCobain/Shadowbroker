/**
 * Public-viewer right-click "Satellite Time Machine" (44-year historical imagery).
 *
 * The viewer has no backend, so the visitor's browser queries two open, keyless,
 * CORS-enabled public catalogs over plain HTTPS GET (both on VIEWER_CONNECT_HOSTS):
 *   1. Microsoft Planetary Computer (STAC + TiTiler Data API /item/bbox):
 *      - Sentinel-2 L2A (10m global, June 2015 -> present)
 *      - Landsat Collection 2 L2 (30m global, Aug 1982 -> present — 44+ years!)
 *      - NAIP (0.6m US aerials, 2010 -> present)
 *   2. Esri World Imagery Wayback (WMTSCapabilities + tilemap local-change walk):
 *      - Sub-meter global imagery (0.3-0.6m, Feb 2014 -> present, ~200 releases)
 *
 * Zero API keys, zero credentials, zero POSTs.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RegionDossier, SelectedEntity } from '@/types/dashboard';
import type { SatelliteArchive, SatelliteQueryOptions } from '@/components/MaplibreViewer/popups/RegionDossierPanel';

const STAC_SEARCH = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const PC_DATA_BBOX = 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox';
const PHOTON_REVERSE = 'https://photon.komoot.io/reverse';
const WAYBACK_CAPABILITIES =
  'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/WMTS/1.0.0/WMTSCapabilities.xml';
const WAYBACK_TILEMAP_BASE =
  'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap';
const WAYBACK_TILE_BASE =
  'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile';

const CACHE_TTL_MS = 6 * 3600_000;
const REQUEST_TIMEOUT_MS = 14_000;

interface ResolvedPlace {
  displayName: string;
  localName: string;
  state: string;
  country: string;
  description: string;
}

type Scene = Record<string, unknown>;
const queryCache = new Map<string, { data: Scene; at: number }>();
const placeCache = new Map<string, { data: ResolvedPlace | null; at: number }>();
let waybackCatalogCache: { releases: Array<{ date: string; releaseId: number }>; at: number } | null = null;
const SEARCHING: Scene = { found: false, searching: true };

async function reverseGeocodePlace(
  lat: number,
  lng: number,
  outerSignal?: AbortSignal,
): Promise<ResolvedPlace | null> {
  const key = `${lat.toFixed(2)}_${lng.toFixed(2)}`;
  const cached = placeCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) return null;
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const url = `${PHOTON_REVERSE}?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&limit=1`;
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      features?: Array<{ properties?: Record<string, unknown> }>;
    };
    const props = data.features?.[0]?.properties;
    if (!props) {
      placeCache.set(key, { data: null, at: Date.now() });
      return null;
    }
    const str = (k: string) => (typeof props[k] === 'string' ? (props[k] as string).trim() : '');
    const primary = str('city') || str('town') || str('village') || str('county') || str('name');
    const state = str('state');
    const country = str('country');
    const parts: string[] = [];
    for (const p of [primary, state, country]) {
      if (p && !parts.some((e) => e.toLowerCase() === p.toLowerCase())) parts.push(p);
    }
    if (!parts.length) {
      placeCache.set(key, { data: null, at: Date.now() });
      return null;
    }
    const displayName = parts.slice(0, 3).join(', ');
    const resolved: ResolvedPlace = {
      displayName,
      localName: displayName,
      state,
      country,
      description: str('osm_value') || str('type') || '',
    };
    placeCache.set(key, { data: resolved, at: Date.now() });
    if (placeCache.size > 200) {
      const oldest = placeCache.keys().next().value;
      if (oldest) placeCache.delete(oldest);
    }
    return resolved;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

function defaultRadiusKm(collection: SatelliteArchive): number {
  if (collection === 'landsat-c2-l2') return 15;
  if (collection === 'naip' || collection === 'wayback') return 2;
  return 8;
}

function cropBbox(
  lat: number,
  lng: number,
  radiusKm: number,
  aspect = 16 / 9,
): [number, number, number, number] {
  const r = Math.max(0.5, Math.min(100, radiusKm));
  const dlat = r / 111.32;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const dlng = (r * Math.max(0.5, Math.min(3, aspect))) / (111.32 * cosLat);
  return [
    Number(Math.max(-180, lng - dlng).toFixed(5)),
    Number(Math.max(-85, lat - dlat).toFixed(5)),
    Number(Math.min(180, lng + dlng).toFixed(5)),
    Number(Math.min(85, lat + dlat).toFixed(5)),
  ];
}

function buildPcBboxUrl(
  collection: 'sentinel-2-l2a' | 'landsat-c2-l2' | 'naip',
  itemId: string,
  bbox: [number, number, number, number],
  width: number,
  height: number,
  fmt: 'jpg' | 'png' = 'jpg',
): string {
  const params = new URLSearchParams();
  params.append('collection', collection);
  params.append('item', itemId);
  if (collection === 'sentinel-2-l2a') {
    params.append('assets', 'visual');
  } else if (collection === 'landsat-c2-l2') {
    params.append('assets', 'red');
    params.append('assets', 'green');
    params.append('assets', 'blue');
    params.append('rescale', '7273,19000');
    params.append('color_formula', 'gamma RGB 1.25');
    params.append('nodata', '0');
  } else {
    params.append('assets', 'image');
    params.append('asset_bidx', 'image|1,2,3');
  }
  return `${PC_DATA_BBOX}/${bbox.join(',')}/${width}x${height}.${fmt}?${params.toString()}`;
}

function friendlyPlatform(collection: SatelliteArchive, raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (s) {
    const low = s.toLowerCase();
    if (low.startsWith('landsat-')) return `Landsat ${s.slice(8)}`;
    if (low.startsWith('sentinel-')) return `Sentinel-${s.slice(9).toUpperCase()}`;
    return s;
  }
  if (collection === 'landsat-c2-l2') return 'Landsat';
  if (collection === 'naip') return 'NAIP 0.6m Aerial';
  if (collection === 'wayback') return 'Esri Wayback HD';
  return 'Sentinel-2';
}

function resolutionFor(collection: SatelliteArchive): number {
  if (collection === 'landsat-c2-l2') return 30;
  if (collection === 'naip') return 0.6;
  if (collection === 'wayback') return 0.5;
  return 10;
}

async function fetchWithTimeout(
  url: string,
  accept = 'application/json',
  outerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: accept } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    window.clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

function esriFallback(lat: number, lng: number, message: string): Scene {
  const latSpan = 0.06;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const lngSpan = (latSpan * (16 / 9)) / cosLat;
  const bbox = `${lng - lngSpan},${lat - latSpan},${lng + lngSpan},${lat + latSpan}`;
  const base = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export';
  return {
    found: true,
    scene_id: null,
    collection: 'esri-fallback',
    datetime: null,
    cloud_cover: null,
    thumbnail_url: `${base}?bbox=${bbox}&bboxSR=4326&imageSR=4326&size=1280,720&format=jpg&f=image`,
    fullres_url: `${base}?bbox=${bbox}&bboxSR=4326&imageSR=4326&size=1920,1080&format=png32&f=image`,
    bbox: [lng - lngSpan, lat - latSpan, lng + lngSpan, lat + latSpan],
    platform: 'Esri World Imagery',
    resolution_m: 0.5,
    fallback: true,
    message,
  };
}

function latLngToTile(lat: number, lng: number, z: number): { col: number; row: number } {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const n = 1 << z;
  const col = ((Math.floor(((lng + 180) / 360) * n) % n) + n) % n;
  const rad = (clamped * Math.PI) / 180;
  const row = Math.max(
    0,
    Math.min(n - 1, Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n)),
  );
  return { col, row };
}

function radiusToWaybackZoom(radiusKm: number): number {
  if (radiusKm <= 2.5) return 16;
  if (radiusKm <= 10) return 15;
  return 13;
}

function parseWaybackCapabilitiesXml(xml: string): Array<{ date: string; releaseId: number }> {
  const seen = new Set<number>();
  const releases: Array<{ date: string; releaseId: number }> = [];

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const layers = doc.getElementsByTagNameNS('*', 'Layer');
      for (let i = 0; i < layers.length; i++) {
        const layer = layers[i];
        const titleEl = layer.getElementsByTagNameNS('*', 'Title')[0];
        const titleText = titleEl?.textContent || '';
        const dm = /Wayback (\d{4}-\d{2}-\d{2})/.exec(titleText);
        if (!dm) continue;
        const resources = layer.getElementsByTagNameNS('*', 'ResourceURL');
        let releaseId: number | null = null;
        for (let j = 0; j < resources.length; j++) {
          const tpl = resources[j].getAttribute('template') || '';
          const idm = /\/tile\/(\d+)\/\{TileMatrix\}/.exec(tpl);
          if (idm) {
            releaseId = Number(idm[1]);
            break;
          }
        }
        if (releaseId !== null && Number.isFinite(releaseId) && !seen.has(releaseId)) {
          seen.add(releaseId);
          releases.push({ date: dm[1], releaseId });
        }
      }
      if (releases.length) {
        releases.sort((a, b) => b.date.localeCompare(a.date));
        return releases;
      }
    } catch {
      /* fall through to per-<Layer> block regex */
    }
  }

  for (const m of xml.matchAll(/<(?:\w+:)?Layer\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Layer>/g)) {
    const block = m[1];
    const dm = /Wayback (\d{4}-\d{2}-\d{2})/.exec(block);
    const idm = /\/tile\/(\d+)\/\{TileMatrix\}/.exec(block);
    if (!dm || !idm) continue;
    const releaseId = Number(idm[1]);
    if (Number.isFinite(releaseId) && !seen.has(releaseId)) {
      seen.add(releaseId);
      releases.push({ date: dm[1], releaseId });
    }
  }
  releases.sort((a, b) => b.date.localeCompare(a.date));
  return releases;
}

async function loadWaybackReleases(
  signal?: AbortSignal,
): Promise<Array<{ date: string; releaseId: number }>> {
  if (waybackCatalogCache && Date.now() - waybackCatalogCache.at < 24 * 3600_000) {
    return waybackCatalogCache.releases;
  }
  const res = await fetchWithTimeout(WAYBACK_CAPABILITIES, 'application/xml,text/xml,*/*', signal);
  const xml = await res.text();
  const releases = parseWaybackCapabilitiesXml(xml);
  if (releases.length) waybackCatalogCache = { releases, at: Date.now() };
  return releases;
}

function buildWaybackScene(
  date: string,
  releaseId: number,
  lat: number,
  lng: number,
  z: number,
): Scene {
  const { col, row } = latLngToTile(lat, lng, z);
  const n = 1 << z;
  const tiles: string[] = [];
  // Widescreen 5x3 tile grid (1280x768) fills full-screen desktop displays seamlessly
  for (const dy of [-1, 0, 1]) {
    const r = Math.max(0, Math.min(n - 1, row + dy));
    for (const dx of [-2, -1, 0, 1, 2]) {
      const c = ((col + dx) % n + n) % n;
      tiles.push(`${WAYBACK_TILE_BASE}/${releaseId}/${z}/${r}/${c}`);
    }
  }
  const centerTile = `${WAYBACK_TILE_BASE}/${releaseId}/${z}/${row}/${col}`;
  return {
    found: true,
    scene_id: `wayback-${releaseId}-${date}`,
    collection: 'wayback',
    datetime: `${date}T00:00:00Z`,
    cloud_cover: null,
    thumbnail_url: centerTile,
    fullres_url: centerTile,
    tile_grid: { z, cols: 5, rows: 3, release_id: releaseId, tiles },
    bbox: cropBbox(lat, lng, z >= 16 ? 2 : z === 15 ? 6 : 20),
    platform: 'Esri Wayback HD',
    resolution_m: 0.5,
  };
}

async function searchWaybackScenes(
  lat: number,
  lng: number,
  targetDate: string | null,
  radiusKm: number,
  limit: number,
  signal?: AbortSignal,
): Promise<Scene> {
  const releases = await loadWaybackReleases(signal);
  if (!releases.length) {
    return esriFallback(lat, lng, 'Esri Wayback catalog unavailable; showing current imagery.');
  }
  const z = radiusToWaybackZoom(radiusKm);
  const { col, row } = latLngToTile(lat, lng, z);
  const relToIdx = new Map<number, number>();
  releases.forEach((r, i) => relToIdx.set(r.releaseId, i));

  let idx = 0;
  if (targetDate) {
    const foundIdx = releases.findIndex((r) => r.date <= targetDate);
    idx = foundIdx >= 0 ? foundIdx : releases.length - 1;
  }

  const localChanges: Array<{ date: string; releaseId: number }> = [];
  const seen = new Set<number>();
  let hops = 0;
  const maxHops = Math.min(20, Math.max(limit + 4, 14));

  while (
    !signal?.aborted &&
    idx >= 0 &&
    idx < releases.length &&
    localChanges.length < limit &&
    hops < maxHops
  ) {
    const cur = releases[idx];
    hops += 1;
    try {
      const res = await fetchWithTimeout(
        `${WAYBACK_TILEMAP_BASE}/${cur.releaseId}/${z}/${row}/${col}`,
        'application/json',
        signal,
      );
      const tm = (await res.json()) as { data?: number[]; select?: number[] };
      if (!tm.data?.length || tm.data[0] === 0) break;
      const selId = tm.select?.[0];
      if (typeof selId === 'number' && relToIdx.has(selId)) {
        const effIdx = relToIdx.get(selId)!;
        const eff = releases[effIdx];
        if (!seen.has(eff.releaseId)) {
          seen.add(eff.releaseId);
          localChanges.push(eff);
        }
        idx = effIdx + 1;
      } else {
        if (!seen.has(cur.releaseId)) {
          seen.add(cur.releaseId);
          localChanges.push(cur);
        }
        idx += 1;
      }
    } catch {
      break;
    }
  }

  if (!localChanges.length) {
    localChanges.push(releases[idx < releases.length ? idx : 0]);
  }
  const scenes = localChanges.map((item) => buildWaybackScene(item.date, item.releaseId, lat, lng, z));
  return { ...scenes[0], scenes };
}

function parseValidIsoDate(raw?: string): { iso: string; ms: number } | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return { iso: raw, ms: dt.getTime() };
}

async function fetchSatelliteArchive(
  lat: number,
  lng: number,
  opts: SatelliteQueryOptions = {},
  signal?: AbortSignal,
): Promise<Scene> {
  let collection: SatelliteArchive = opts.collection || 'sentinel-2-l2a';
  const parsedDate = parseValidIsoDate(opts.date);
  const targetDate = parsedDate?.iso ?? null;
  const targetMs = parsedDate?.ms ?? null;
  let autoRoutedNote: string | null = null;

  if (collection === 'sentinel-2-l2a' && targetDate && targetDate < '2015-06-27') {
    collection = 'landsat-c2-l2';
    autoRoutedNote = 'Sentinel-2 launched June 2015; switched to Landsat (1982–present) for this date.';
  } else if (collection === 'wayback' && targetDate && targetDate < '2014-02-20') {
    collection = 'landsat-c2-l2';
    autoRoutedNote = 'Esri Wayback starts Feb 2014; switched to Landsat (1982–present) for this date.';
  } else if (collection === 'naip' && targetDate && targetDate < '2010-01-01') {
    collection = 'landsat-c2-l2';
    autoRoutedNote = 'NAIP aerial archive starts 2010; switched to Landsat (1982–present) for this date.';
  }

  const maxCloud = Math.max(0, Math.min(100, opts.maxCloud ?? 30));
  const radiusKm = opts.radiusKm ?? defaultRadiusKm(collection);
  const limit = Math.max(1, Math.min(24, opts.limit ?? 12));

  const key = `${lat.toFixed(3)}_${lng.toFixed(3)}_${collection}_${targetDate || 'latest'}_${maxCloud}_${radiusKm.toFixed(1)}_${limit}`;
  const hit = queryCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;

  try {
    if (collection === 'wayback') {
      const wbResult = await searchWaybackScenes(lat, lng, targetDate, radiusKm, limit, signal);
      if (signal?.aborted) return wbResult;
      if (autoRoutedNote) wbResult.message = autoRoutedNote;
      queryCache.set(key, { data: wbResult, at: Date.now() });
      return wbResult;
    }

    const now = new Date();

    const runStac = async (
      s: Date,
      e: Date,
      cloudCap: number,
      fetchLimit: number,
    ): Promise<Record<string, unknown>[]> => {
      const pad = 0.0005;
      const params = new URLSearchParams({
        collections: collection,
        bbox: [lng - pad, lat - pad, lng + pad, lat + pad].map((n) => n.toFixed(5)).join(','),
        datetime: `${s.toISOString().slice(0, 19)}Z/${e.toISOString().slice(0, 19)}Z`,
        sortby: '-datetime',
        limit: String(fetchLimit),
      });
      if ((collection === 'sentinel-2-l2a' || collection === 'landsat-c2-l2') && cloudCap < 100) {
        params.set('query', JSON.stringify({ 'eo:cloud_cover': { lt: cloudCap } }));
      }
      const res = await fetchWithTimeout(`${STAC_SEARCH}?${params.toString()}`, 'application/json', signal);
      const json = (await res.json()) as { features?: Record<string, unknown>[] };
      return json.features || [];
    };

    let features: Record<string, unknown>[];
    if (targetMs !== null) {
      // Query a tight window around the requested date first so `sortby=-datetime`
      // never truncates away the target date with newer passes 4-6 months later.
      const tightDays = collection === 'naip' ? 365 : collection === 'landsat-c2-l2' ? 45 : 30;
      features = await runStac(
        new Date(targetMs - tightDays * 86400_000),
        new Date(Math.min(now.getTime(), targetMs + tightDays * 86400_000)),
        maxCloud,
        Math.max(limit * 3, 36),
      );
      if (!features.length && collection !== 'naip' && !signal?.aborted) {
        features = await runStac(
          new Date(targetMs - 180 * 86400_000),
          new Date(Math.min(now.getTime(), targetMs + 180 * 86400_000)),
          maxCloud,
          Math.max(limit * 4, 48),
        );
      }
      if (!features.length && collection !== 'naip' && !signal?.aborted) {
        features = await runStac(
          new Date(targetMs - 365 * 86400_000),
          new Date(Math.min(now.getTime(), targetMs + 365 * 86400_000)),
          Math.min(100, Math.max(maxCloud, 60)),
          Math.max(limit * 4, 48),
        );
      }
    } else {
      const lookbackDays = collection === 'naip' ? 3650 : collection === 'landsat-c2-l2' ? 365 : 180;
      features = await runStac(
        new Date(now.getTime() - lookbackDays * 86400_000),
        now,
        maxCloud,
        Math.max(limit * 2, 24),
      );
    }

    if (!features.length) {
      const msg =
        collection === 'naip'
          ? 'No US NAIP aerial imagery at this location (NAIP covers the United States only).'
          : targetDate
            ? `No ${collection} scenes near ${targetDate} under ${maxCloud}% cloud cover.`
            : `No clear ${collection} pass found; showing Esri World Imagery instead.`;
      const fb = esriFallback(lat, lng, msg);
      queryCache.set(key, { data: fb, at: Date.now() });
      return fb;
    }

    if (targetDate) {
      const targetMs = Date.parse(`${targetDate}T12:00:00Z`);
      features.sort((a, b) => {
        const pa = (a.properties || {}) as Record<string, unknown>;
        const pb = (b.properties || {}) as Record<string, unknown>;
        const da = Math.abs(Date.parse(String(pa.datetime || '')) - targetMs);
        const db = Math.abs(Date.parse(String(pb.datetime || '')) - targetMs);
        return (Number.isFinite(da) ? da : 1e18) - (Number.isFinite(db) ? db : 1e18);
      });
    }

    // Deduplicate same-day overlapping granules (keep lowest cloud cover)
    const byDay = new Map<string, Record<string, unknown>>();
    const deduped: Record<string, unknown>[] = [];
    for (const feat of features) {
      const props = (feat.properties || {}) as Record<string, unknown>;
      const day = typeof props.datetime === 'string' ? props.datetime.slice(0, 10) : '';
      if (!day) {
        deduped.push(feat);
        continue;
      }
      const prev = byDay.get(day);
      if (!prev) {
        byDay.set(day, feat);
        deduped.push(feat);
      } else {
        const prevCc = ((prev.properties || {}) as Record<string, unknown>)['eo:cloud_cover'];
        const currCc = props['eo:cloud_cover'];
        if (typeof currCc === 'number' && (typeof prevCc !== 'number' || currCc < prevCc)) {
          byDay.set(day, feat);
          deduped[deduped.indexOf(prev)] = feat;
        }
      }
    }

    const crop = cropBbox(lat, lng, radiusKm);
    const scenes: Scene[] = [];
    for (const feat of deduped.slice(0, limit)) {
      const id = typeof feat.id === 'string' ? feat.id.trim() : '';
      if (!id) continue;
      const props = (feat.properties || {}) as Record<string, unknown>;
      scenes.push({
        found: true,
        scene_id: id,
        collection,
        datetime: typeof props.datetime === 'string' ? props.datetime : null,
        cloud_cover: typeof props['eo:cloud_cover'] === 'number' ? props['eo:cloud_cover'] : null,
        thumbnail_url: buildPcBboxUrl(collection, id, crop, 1280, 720, 'jpg'),
        fullres_url: buildPcBboxUrl(collection, id, crop, 1920, 1080, 'png'),
        bbox: crop,
        platform: friendlyPlatform(collection, props.platform),
        resolution_m: resolutionFor(collection),
      });
    }

    if (!scenes.length) {
      const fb = esriFallback(lat, lng, 'No renderable scenes returned; showing Esri World Imagery.');
      queryCache.set(key, { data: fb, at: Date.now() });
      return fb;
    }

    const result: Scene = { ...scenes[0], scenes };
    if (autoRoutedNote) result.message = autoRoutedNote;
    queryCache.set(key, { data: result, at: Date.now() });
    if (queryCache.size > 200) {
      const oldest = queryCache.keys().next().value;
      if (oldest) queryCache.delete(oldest);
    }
    return result;
  } catch {
    return esriFallback(lat, lng, 'Satellite catalog did not answer; showing Esri World Imagery instead.');
  }
}

function buildDossier(
  lat: number,
  lng: number,
  sentinel2: Scene,
  place?: ResolvedPlace | null,
): RegionDossier {
  return {
    lat,
    lng,
    coordinates: { lat, lng },
    location: { display_name: place?.displayName || `${lat.toFixed(4)}, ${lng.toFixed(4)}` },
    country: {
      name: place?.country || '',
      official_name: '',
      leader: '',
      government_type: '',
      population: 0,
      capital: '',
      languages: [],
      currencies: [],
      region: '',
      subregion: '',
      area_km2: 0,
      flag_emoji: '',
    },
    local: {
      name: place?.localName || '',
      state: place?.state || '',
      description: place?.description || '',
      summary: '',
      thumbnail: '',
    },
    sentinel2,
  } as RegionDossier;
}

export function useRegionDossier(
  selectedEntity: SelectedEntity | null,
  setSelectedEntity: (e: SelectedEntity | null) => void,
) {
  const [regionDossier, setRegionDossier] = useState<RegionDossier | null>(null);
  const [regionDossierLoading, setRegionDossierLoading] = useState(false);
  const requestId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const placeAbortRef = useRef<AbortController | null>(null);
  const placeRef = useRef<{ key: string; place: ResolvedPlace | null }>({ key: '', place: null });

  const queryRegionImagery = useCallback(
    async (lat: number, lng: number, opts: SatelliteQueryOptions = {}) => {
      const id = ++requestId.current;
      abortRef.current?.abort();
      const abort = new AbortController();
      abortRef.current = abort;
      const coordKey = `${lat.toFixed(4)}_${lng.toFixed(4)}`;
      const knownPlace = placeRef.current.key === coordKey ? placeRef.current.place : null;
      setRegionDossierLoading(true);
      setRegionDossier((prev) =>
        prev
          ? ({ ...prev, sentinel2: { ...(prev.sentinel2 || {}), searching: true } } as RegionDossier)
          : buildDossier(lat, lng, SEARCHING, knownPlace),
      );
      const sentinel2 = await fetchSatelliteArchive(lat, lng, opts, abort.signal);
      if (id !== requestId.current || abort.signal.aborted) return;
      const latestPlace = placeRef.current.key === coordKey ? placeRef.current.place : knownPlace;
      setRegionDossier(buildDossier(lat, lng, sentinel2, latestPlace));
      setRegionDossierLoading(false);
    },
    [],
  );

  const handleMapRightClick = useCallback(
    async (coords: { lat: number; lng: number }) => {
      const { lat, lng } = coords;
      const id = ++requestId.current;
      abortRef.current?.abort();
      placeAbortRef.current?.abort();
      const abort = new AbortController();
      const placeAbort = new AbortController();
      abortRef.current = abort;
      placeAbortRef.current = placeAbort;
      const coordKey = `${lat.toFixed(4)}_${lng.toFixed(4)}`;
      placeRef.current = { key: coordKey, place: null };

      setSelectedEntity({ type: 'region_dossier', id: coordKey, extra: coords });
      setRegionDossier(buildDossier(lat, lng, SEARCHING, null));
      setRegionDossierLoading(true);

      // Resolve city/region/country in parallel so the header shows real place context without blocking imagery
      void reverseGeocodePlace(lat, lng, placeAbort.signal).then((place) => {
        if (placeAbort.signal.aborted || placeRef.current.key !== coordKey || !place) return;
        placeRef.current = { key: coordKey, place };
        setRegionDossier((prev) => {
          if (!prev) return prev;
          return buildDossier(lat, lng, (prev.sentinel2 || SEARCHING) as Scene, place);
        });
      });

      const sentinel2 = await fetchSatelliteArchive(lat, lng, { collection: 'sentinel-2-l2a' }, abort.signal);
      if (id !== requestId.current || abort.signal.aborted) return;
      const resolvedPlace = placeRef.current.key === coordKey ? placeRef.current.place : null;
      setRegionDossier(buildDossier(lat, lng, sentinel2, resolvedPlace));
      setRegionDossierLoading(false);
    },
    [setSelectedEntity],
  );

  useEffect(() => {
    if (selectedEntity?.type !== 'region_dossier') {
      ++requestId.current;
      abortRef.current?.abort();
      placeAbortRef.current?.abort();
      placeRef.current = { key: '', place: null };
      setRegionDossier(null);
      setRegionDossierLoading(false);
    }
  }, [selectedEntity]);

  return { regionDossier, regionDossierLoading, handleMapRightClick, queryRegionImagery };
}

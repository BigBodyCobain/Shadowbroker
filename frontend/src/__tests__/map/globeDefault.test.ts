import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { recoverMapWebglContext, syncGlobeSky } from '@/components/map/styles/mapStyles';
import {
  getDefaultMapProjection,
  MAP_PROJECTION_DEFAULT_REV,
} from '@/lib/layerPreferences';

function makeMockMap(initialProjection: 'globe' | 'mercator' = 'mercator', layers: string[] = []) {
  let projection = { type: initialProjection };
  let sky: Record<string, unknown> | undefined = undefined;
  let light: Record<string, unknown> = {};
  const layerSet = new Set(layers);
  const setProjection = vi.fn((next: { type: 'globe' | 'mercator' }) => {
    projection = next;
  });
  const setSky = vi.fn((next?: Record<string, unknown>) => {
    sky = next;
  });
  const setLight = vi.fn((next: Record<string, unknown>) => {
    light = next;
  });
  const removeLayer = vi.fn((id: string) => {
    layerSet.delete(id);
  });
  const triggerRepaint = vi.fn();
  const map = {
    getProjection: () => projection,
    setProjection,
    getSky: () => sky,
    setSky,
    getLight: () => light,
    setLight,
    getCenter: () => ({ lng: 0, lat: 20 }),
    getLayer: (id: string) => (layerSet.has(id) ? { id } : undefined),
    removeLayer,
    triggerRepaint,
  } as unknown as MaplibreMap;
  return { map, setProjection, setSky, setLight, removeLayer, triggerRepaint };
}

describe('3D globe default, projection sync & WebGL recovery', () => {
  it('ships GLOBE as the default projection with an explicit migration rev', () => {
    expect(getDefaultMapProjection()).toBe('GLOBE');
    expect(MAP_PROJECTION_DEFAULT_REV).toBeGreaterThanOrEqual(2);
  });

  it('reinforces globe projection idempotently on style loads', () => {
    const { map, setProjection, setSky } = makeMockMap('mercator');
    syncGlobeSky(map, true);
    expect(setProjection).toHaveBeenCalledTimes(1);
    expect(setProjection).toHaveBeenCalledWith({ type: 'globe' });
    expect(setSky).toHaveBeenCalledTimes(1);

    // Second call with matching projection does not redundantly call setProjection
    syncGlobeSky(map, true);
    expect(setProjection).toHaveBeenCalledTimes(1);
  });

  it('switches cleanly back to mercator and clears sky when globe is false', () => {
    const { map, setProjection, setSky } = makeMockMap('globe');
    syncGlobeSky(map, true);
    syncGlobeSky(map, false);
    expect(setProjection).toHaveBeenCalledWith({ type: 'mercator' });
    expect(setSky).toHaveBeenLastCalledWith(undefined);
  });

  it('swallows mid-reload style errors cleanly without throwing', () => {
    const throwingMap = {
      getProjection: () => {
        throw new Error('style not ready');
      },
      setProjection: () => {
        throw new Error('style not ready');
      },
    } as unknown as MaplibreMap;
    expect(() => syncGlobeSky(throwingMap, true)).not.toThrow();
  });

  it('recoverMapWebglContext removes custom layers, re-syncs globe sky, re-adds layers, and repaints', () => {
    const { map, removeLayer, setProjection, setSky, triggerRepaint } = makeMockMap('mercator', [
      'sb-altitude-objects',
      'sb-globe-night',
    ]);
    const ensureCustomLayers = vi.fn();

    recoverMapWebglContext(map, {
      isGlobe: true,
      theme: 'dark',
      basemapPalette: 'globe',
      customLayerIds: ['sb-altitude-objects', 'sb-globe-night'],
      ensureCustomLayers,
    });

    expect(removeLayer).toHaveBeenCalledWith('sb-altitude-objects');
    expect(removeLayer).toHaveBeenCalledWith('sb-globe-night');
    expect(setProjection).toHaveBeenCalledWith({ type: 'globe' });
    expect(setSky).toHaveBeenCalledTimes(1);
    expect(ensureCustomLayers).toHaveBeenCalledWith(map);
    expect(triggerRepaint).toHaveBeenCalledTimes(1);
  });

  it('recoverMapWebglContext never throws if MapLibre errors mid-restore', () => {
    const brokenMap = {
      getLayer: () => {
        throw new Error('context lost again');
      },
    } as unknown as MaplibreMap;
    expect(() =>
      recoverMapWebglContext(brokenMap, {
        isGlobe: true,
        theme: 'dark',
        basemapPalette: 'globe',
        customLayerIds: ['sb-altitude-objects'],
      }),
    ).not.toThrow();
  });

  it('MaplibreViewer defaults projection prop to GLOBE and wires WebGL recovery without dead init calls', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MaplibreViewer.tsx'),
      'utf8',
    );
    expect(src).toContain("projection = 'GLOBE'");
    expect(src).toContain("canvas.addEventListener('webglcontextlost', onLost, false)");
    expect(src).toContain("canvas.addEventListener('webglcontextrestored', onRestored, false)");
    expect(src).toContain('recoverMapWebglContext(map,');
  });

  it('app and public viewer both sync highres_satellite on SATELLITE hydration', () => {
    const appPage = fs.readFileSync(path.resolve(process.cwd(), 'src/app/page.tsx'), 'utf8');
    const viewerPage = fs.readFileSync(
      path.resolve(process.cwd(), '../viewer/web/overlay/src/app/page.tsx'),
      'utf8',
    );
    expect(appPage).toContain("hydratedStyle === 'SATELLITE'");
    expect(appPage).toContain('hydratedLayers.highres_satellite = true');
    expect(viewerPage).toContain("resolvedStyle === 'SATELLITE'");
    expect(viewerPage).toContain('loaded.highres_satellite = true');
  });
});

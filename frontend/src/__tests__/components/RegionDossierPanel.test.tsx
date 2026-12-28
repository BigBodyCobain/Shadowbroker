import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  RegionDossierPanel,
  type Sentinel2Data,
} from '@/components/MaplibreViewer/popups/RegionDossierPanel';

const SAMPLE_SCENES: Sentinel2Data = {
  found: true,
  collection: 'sentinel-2-l2a',
  scene_id: 'S2C_20261223',
  platform: 'Sentinel-2C',
  resolution_m: 10,
  datetime: '2026-12-23T18:38:01Z',
  cloud_cover: 1.2,
  fullres_url: 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1024x1024.png?collection=sentinel-2-l2a&item=S2C_20261223&assets=visual',
  scenes: [
    {
      found: true,
      collection: 'sentinel-2-l2a',
      scene_id: 'S2C_20261223',
      platform: 'Sentinel-2C',
      resolution_m: 10,
      datetime: '2026-12-23T18:38:01Z',
      cloud_cover: 1.2,
      fullres_url: 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1024x1024.png?collection=sentinel-2-l2a&item=S2C_20261223&assets=visual',
    },
    {
      found: true,
      collection: 'sentinel-2-l2a',
      scene_id: 'S2B_20261218',
      platform: 'Sentinel-2B',
      resolution_m: 10,
      datetime: '2026-12-18T18:38:09Z',
      cloud_cover: 4.5,
      fullres_url: 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1024x1024.png?collection=sentinel-2-l2a&item=S2B_20261218&assets=visual',
    },
  ],
};

describe('RegionDossierPanel — 44-Year Satellite Time Machine', () => {
  it('renders archive tabs, dated pass strip, and switches passes cleanly', () => {
    const onQuery = vi.fn();
    render(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={33.9416}
        lng={-118.4085}
        onClose={vi.fn()}
        onQueryImagery={onQuery}
      />,
    );

    expect(screen.getByText(/SATELLITE TIME MACHINE/i)).toBeTruthy();
    expect(screen.getByText('SENTINEL-2')).toBeTruthy();
    expect(screen.getByText('LANDSAT')).toBeTruthy();
    expect(screen.getByText('WAYBACK HD')).toBeTruthy();
    expect(screen.getByText('NAIP AERIAL')).toBeTruthy();

    // Switch to 2nd pass via timeline strip button
    fireEvent.click(screen.getByRole('button', { name: '2026-12-18' }));
    expect(screen.getByText('2/2')).toBeTruthy();
  });

  it('auto-routes pre-2015 calendar date lookup to Landsat (1982–present)', () => {
    const onQuery = vi.fn();
    render(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={33.9416}
        lng={-118.4085}
        onClose={vi.fn()}
        onQueryImagery={onQuery}
      />,
    );

    const dateInput = screen.getByLabelText('DATE:') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '1988-07-04' } });
    fireEvent.click(screen.getByRole('button', { name: 'GO' }));

    expect(onQuery).toHaveBeenCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        date: '1988-07-04',
      }),
    );

    // Explicitly clicking WAYBACK HD after a 1988 date must clear the pre-2014 date and adopt 2 km HD radius
    fireEvent.click(screen.getByRole('button', { name: /WAYBACK HD/i }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'wayback',
        date: undefined,
        radiusKm: 2,
      }),
    );

    // Switching to NAIP and submitting a pre-2010 date must auto-route to Landsat
    fireEvent.click(screen.getByRole('button', { name: /NAIP AERIAL/i }));
    fireEvent.change(dateInput, { target: { value: '1995-07-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'GO' }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        date: '1995-07-01',
      }),
    );
  });

  it('supports Before/After swipe compare and renders Wayback 3x3 tile mosaics', () => {
    const waybackData: Sentinel2Data = {
      found: true,
      collection: 'wayback',
      scene_id: 'wayback-12718-2026-12-17',
      platform: 'Esri Wayback HD',
      resolution_m: 0.5,
      datetime: '2026-12-17T00:00:00Z',
      fullres_url: 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/12718/15/13101/5604',
      tile_grid: {
        z: 15,
        cols: 3,
        rows: 3,
        release_id: 12718,
        tiles: Array.from(
          { length: 9 },
          (_, i) => `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/12718/15/13100/${5603 + i}`,
        ),
      },
    };

    render(
      <RegionDossierPanel
        sentinel2={waybackData}
        lat={33.9416}
        lng={-118.4085}
        onClose={vi.fn()}
        onQueryImagery={vi.fn()}
      />,
    );

    // 3x3 Wayback tile grid renders 9 tile images
    expect(screen.getAllByRole('img')).toHaveLength(9);

    // Enable swipe compare mode
    fireEvent.click(screen.getByRole('button', { name: /COMPARE/i }));
    const slider = screen.getByLabelText(/Compare before and after/i) as HTMLInputElement;
    expect(slider).toBeTruthy();
    fireEvent.change(slider, { target: { value: '75' } });
    expect(slider.value).toBe('75');
    expect(screen.getByText(/PINNED: 2026-12-17/i)).toBeTruthy();
  });

  it('reveals already-loaded cached images immediately and preserves date input focus on rerender', () => {
    render(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={33.9416}
        lng={-118.4085}
        onClose={vi.fn()}
        onQueryImagery={vi.fn()}
      />,
    );

    const img = screen.getByRole('img') as HTMLImageElement;
    fireEvent.load(img);
    expect(img.style.opacity).toBe('1');
    expect(screen.queryByText(/RENDERING SATELLITE FRAME/i)).toBeNull();

    // Focus the date input and trigger a state update — modal backdrop must not steal focus
    const dateInput = screen.getByLabelText('DATE:') as HTMLInputElement;
    dateInput.focus();
    fireEvent.change(dateInput, { target: { value: '1999-05-01' } });
    expect(document.activeElement).toBe(dateInput);

    // Default <=30% cloud pill exists and is active on open
    const cloudBtn = screen.getByRole('button', { name: '≤30%' });
    expect(cloudBtn.style.background).toContain('0.28');
  });

  it('shows a clean error state on frame load failure and resets compare pin when coords change', () => {
    const { rerender } = render(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={33.9416}
        lng={-118.4085}
        onClose={vi.fn()}
        onQueryImagery={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /COMPARE/i }));
    expect(screen.getByText(/PINNED: 2026-12-23/i)).toBeTruthy();

    // Right-clicking a new coordinate resets compare mode cleanly
    rerender(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={40.7128}
        lng={-74.006}
        onClose={vi.fn()}
        onQueryImagery={vi.fn()}
      />,
    );
    expect(screen.queryByText(/PINNED:/i)).toBeNull();

    const img = screen.getByRole('img') as HTMLImageElement;
    fireEvent.error(img);
    expect(screen.getByText(/FRAME FAILED TO LOAD/i)).toBeTruthy();
  });
});

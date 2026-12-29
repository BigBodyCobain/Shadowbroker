import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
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
  thumbnail_url:
    'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1280x720.jpg?collection=sentinel-2-l2a&item=S2C_20261223&assets=visual',
  fullres_url:
    'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1920x1080.png?collection=sentinel-2-l2a&item=S2C_20261223&assets=visual',
  scenes: [
    {
      found: true,
      collection: 'sentinel-2-l2a',
      scene_id: 'S2C_20261223',
      platform: 'Sentinel-2C',
      resolution_m: 10,
      datetime: '2026-12-23T18:38:01Z',
      cloud_cover: 1.2,
      thumbnail_url:
        'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1280x720.jpg?collection=sentinel-2-l2a&item=S2C_20261223&assets=visual',
      fullres_url:
        'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1920x1080.png?collection=sentinel-2-l2a&item=S2C_20261223&assets=visual',
    },
    {
      found: true,
      collection: 'sentinel-2-l2a',
      scene_id: 'S2B_20261218',
      platform: 'Sentinel-2B',
      resolution_m: 10,
      datetime: '2026-12-18T18:38:09Z',
      cloud_cover: 4.5,
      thumbnail_url:
        'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1280x720.jpg?collection=sentinel-2-l2a&item=S2B_20261218&assets=visual',
      fullres_url:
        'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-118.5,33.9,-118.3,34.0/1920x1080.png?collection=sentinel-2-l2a&item=S2B_20261218&assets=visual',
    },
  ],
};

describe('RegionDossierPanel — Full-Viewport Civilian Satellite Time Machine', () => {
  it('renders full-viewport civilian tabs, chronological pass filmstrip, and switches passes cleanly', () => {
    const onQuery = vi.fn();
    render(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={33.9416}
        lng={-118.4085}
        placeName="Los Angeles, California"
        onClose={vi.fn()}
        onQueryImagery={onQuery}
      />,
    );

    expect(screen.getByText('Los Angeles, California')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Recent Satellite/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /44-Year History/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Ultra-HD Aerial/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /US Street-Level/i })).toBeTruthy();

    // Chronological order puts newest (Dec 23, 2026) as Pass 2 of 2 initially
    expect(screen.getByText('Pass 2 of 2')).toBeTruthy();
    expect(screen.getByText('Dec 23, 2026')).toBeTruthy();

    // Step backward to older pass (Dec 18)
    fireEvent.click(screen.getByRole('button', { name: /Previous older pass/i }));
    expect(screen.getByText('Pass 1 of 2')).toBeTruthy();
    expect(screen.getByText('Dec 18, 2026')).toBeTruthy();
  });

  it('auto-routes pre-2015 calendar & year-scrubber jumps to Landsat and clears stale date on explicit tab switch', () => {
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

    const dateInput = screen.getByLabelText(/Jump to date/i) as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '1988-07-04' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));

    expect(onQuery).toHaveBeenCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        date: '1988-07-04',
      }),
    );

    // Explicitly clicking Ultra-HD Aerial (Wayback) clears pre-2014 date & adopts 2 km Close radius
    fireEvent.click(screen.getByRole('tab', { name: /Ultra-HD Aerial/i }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'wayback',
        date: undefined,
        radiusKm: 2,
      }),
    );

    // Clicking a 1995 milestone button on the 44-year track jumps directly to Landsat 1995
    fireEvent.click(screen.getByRole('button', { name: '1995' }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        date: '1995-07-01',
      }),
    );

    // Switching to NAIP and submitting pre-2010 date also auto-routes to Landsat
    fireEvent.click(screen.getByRole('tab', { name: /US Street-Level/i }));
    fireEvent.change(dateInput, { target: { value: '1992-07-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        date: '1992-07-01',
      }),
    );
  });

  it('supports widescreen 5x3 Wayback tile mosaics, full-screen Split Compare, Zoom, and Theater Mode', () => {
    const waybackData: Sentinel2Data = {
      found: true,
      collection: 'wayback',
      scene_id: 'wayback-12718-2026-12-17',
      platform: 'Esri Wayback HD',
      resolution_m: 0.5,
      datetime: '2026-12-17T00:00:00Z',
      fullres_url:
        'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/12718/15/13101/5604',
      tile_grid: {
        z: 15,
        cols: 5,
        rows: 3,
        release_id: 12718,
        tiles: Array.from(
          { length: 15 },
          (_, i) =>
            `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/12718/15/13100/${5602 + i}`,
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

    // 5x3 widescreen Wayback tile grid renders all 15 tiles at locked 5 / 3 aspect ratio + FIT/FILL toggle
    expect(screen.getAllByRole('img')).toHaveLength(15);
    expect(screen.getByTestId('wayback-mosaic-grid').style.aspectRatio).toBe('5 / 3');
    expect(screen.getByRole('button', { name: /Save Mosaic/i })).toBeTruthy();
    const fitBtn = screen.getByRole('button', { name: 'FIT' });
    fireEvent.click(fitBtn);
    expect(screen.getByRole('button', { name: 'FILL' })).toBeTruthy();

    // Zoom in & reset works cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('1.5×')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Reset pan and zoom/i }));
    expect(screen.getByText('1.0×')).toBeTruthy();

    // Theater mode hides controls and shows Show Controls button
    fireEvent.click(screen.getByRole('button', { name: /Hide controls/i }));
    expect(screen.getByRole('button', { name: /Show Controls/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Show Controls/i }));

    // Enable swipe compare mode
    fireEvent.click(screen.getByRole('button', { name: /^Compare$/i }));
    const slider = screen.getByLabelText(/Compare before and after/i) as HTMLInputElement;
    expect(slider).toBeTruthy();
    fireEvent.change(slider, { target: { value: '75' } });
    expect(slider.value).toBe('75');
    expect(screen.getByText(/Left · Dec 17, 2026/i)).toBeTruthy();
  });

  it('swaps cross-archive Compare scenes without losing pinned scene and preserves radiusKm during Compare', () => {
    const onQuery = vi.fn();
    const landsat1995: Sentinel2Data = {
      found: true,
      collection: 'landsat-c2-l2',
      scene_id: 'LT05_19950630',
      platform: 'Landsat 5',
      resolution_m: 30,
      datetime: '1995-06-30T15:00:00Z',
      cloud_cover: 10,
      thumbnail_url: 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/0,0,1,1/1280x720.jpg?item=LT05',
    };

    const { rerender } = render(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={33.9416}
        lng={-118.4085}
        placeName="Selected coordinates"
        onClose={vi.fn()}
        onQueryImagery={onQuery}
      />,
    );

    // Placeholder 'Selected coordinates' falls back cleanly to 'Satellite Time Machine'
    expect(screen.getByText('Satellite Time Machine')).toBeTruthy();

    // Pin Dec 23, 2026 Sentinel-2C
    fireEvent.click(screen.getByRole('button', { name: /^Compare$/i }));

    // Switch to 44-Year History tab while Compare is active -> MUST preserve 8 km radius (not jump to 25 km!)
    fireEvent.click(screen.getByRole('tab', { name: /44-Year History/i }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        radiusKm: 8,
      }),
    );

    // Simulate Landsat 1995 arriving while Sentinel-2C is pinned
    rerender(
      <RegionDossierPanel
        sentinel2={landsat1995}
        lat={33.9416}
        lng={-118.4085}
        onClose={vi.fn()}
        onQueryImagery={onQuery}
      />,
    );
    expect(screen.getByText(/Left · Dec 23, 2026 \(Sentinel-2C\)/i)).toBeTruthy();
    expect(screen.getByText(/Right · Jun 30, 1995 \(Landsat 5\)/i)).toBeTruthy();

    // Click Swap -> Left & Right trade cleanly without losing Dec 23, 2026!
    fireEvent.click(screen.getByRole('button', { name: /Swap/i }));
    expect(screen.getByText(/Left · Jun 30, 1995 \(Landsat 5\)/i)).toBeTruthy();
    expect(screen.getByText(/Right · Dec 23, 2026 \(Sentinel-2C\)/i)).toBeTruthy();
  });

  it('plays and pauses chronological time-lapse once frame loads', () => {
    vi.useFakeTimers();
    try {
      render(
        <RegionDossierPanel
          sentinel2={SAMPLE_SCENES}
          lat={33.9416}
          lng={-118.4085}
          onClose={vi.fn()}
          onQueryImagery={vi.fn()}
        />,
      );
      // Starts on newest pass (Pass 2 of 2)
      expect(screen.getByText('Pass 2 of 2')).toBeTruthy();
      fireEvent.load(screen.getByRole('img'));

      fireEvent.click(screen.getByRole('button', { name: /Play time-lapse/i }));
      expect(screen.getByRole('button', { name: /Pause time-lapse/i })).toBeTruthy();

      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(screen.getByText('Pass 1 of 2')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: /Pause time-lapse/i }));
      expect(screen.getByRole('button', { name: /Play time-lapse/i })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reveals loaded images, preserves date focus, shows clean error state, and resets compare on coord change', () => {
    const { rerender } = render(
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

    // Focus the date input and trigger a state update — modal backdrop must not steal focus
    const dateInput = screen.getByLabelText(/Jump to date/i) as HTMLInputElement;
    dateInput.focus();
    fireEvent.change(dateInput, { target: { value: '1999-05-01' } });
    expect(document.activeElement).toBe(dateInput);

    // Default Clear (<=30%) sky filter pill is active on open
    const cloudBtn = screen.getByRole('button', { name: /Clear \(≤30%\)/i });
    expect(cloudBtn.style.background).toContain('0.2');

    // Compare pin resets when user right-clicks a new coordinate
    fireEvent.click(screen.getByRole('button', { name: /^Compare$/i }));
    expect(screen.getByText(/Left · Dec 23, 2026/i)).toBeTruthy();

    rerender(
      <RegionDossierPanel
        sentinel2={SAMPLE_SCENES}
        lat={40.7128}
        lng={-74.006}
        onClose={vi.fn()}
        onQueryImagery={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Left · Dec 23, 2026/i)).toBeNull();

    // Error state renders cleanly on image failure
    fireEvent.error(screen.getByRole('img'));
    expect(screen.getByText(/Frame could not be loaded/i)).toBeTruthy();
  });
});

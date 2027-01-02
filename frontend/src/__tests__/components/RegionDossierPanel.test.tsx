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

describe('RegionDossierPanel — Native ShadowBroker Satellite Time Machine', () => {
  it('renders native ShadowBroker archive tabs, present-to-past pass filmstrip, and switches passes cleanly', () => {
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
    expect(screen.getByRole('tab', { name: /RECENT/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /44-YEAR/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /WAYBACK HD/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /US AERIAL/i })).toBeTruthy();

    // Present (newest) is Pass 1 of 2 on the left; stepping right goes back into the past
    expect(screen.getByText('Pass 1 of 2')).toBeTruthy();
    expect(screen.getByText('Dec 23, 2026')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Older pass/i }));
    expect(screen.getByText('Pass 2 of 2')).toBeTruthy();
    expect(screen.getByText('Dec 18, 2026')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Newer pass/i }));
    expect(screen.getByText('Pass 1 of 2')).toBeTruthy();
    expect(screen.getByText('Dec 23, 2026')).toBeTruthy();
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

    const dateInput = screen.getByLabelText(/DATE/i) as HTMLInputElement;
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

    // Explicitly clicking WAYBACK HD clears pre-2014 date & adopts 2 km radius
    fireEvent.click(screen.getByRole('tab', { name: /WAYBACK HD/i }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'wayback',
        date: undefined,
        radiusKm: 2,
      }),
    );

    // Clicking 1995 milestone button jumps directly to Landsat 1995
    fireEvent.click(screen.getByRole('button', { name: '1995' }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        date: '1995-07-01',
      }),
    );

    // Scrubber goes Present (left, 0) -> Past (right, max = 1982)
    const scrubber = screen.getByRole('slider', { name: /present back to 1982/i }) as HTMLInputElement;
    expect(scrubber.min).toBe('0');
    fireEvent.mouseUp(scrubber, { target: { value: scrubber.max } });
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        date: '1982-07-01',
      }),
    );

    // Switching to US AERIAL (NAIP) and submitting pre-2010 date also auto-routes to Landsat
    fireEvent.click(screen.getByRole('tab', { name: /US AERIAL/i }));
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

    expect(screen.getAllByRole('img')).toHaveLength(15);
    expect(screen.getByTestId('wayback-mosaic-grid').style.aspectRatio).toBe('5 / 3');
    expect(screen.getByRole('button', { name: /Save Mosaic/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'FIT' }));
    expect(screen.getByRole('button', { name: 'FILL' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('1.5×')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Reset pan and zoom/i }));
    expect(screen.getByText('1.0×')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Hide controls/i }));
    expect(screen.getByRole('button', { name: /Show Controls/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Show Controls/i }));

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

    expect(screen.getByText('Satellite Time Machine')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Compare$/i }));

    fireEvent.click(screen.getByRole('tab', { name: /44-YEAR/i }));
    expect(onQuery).toHaveBeenLastCalledWith(
      33.9416,
      -118.4085,
      expect.objectContaining({
        collection: 'landsat-c2-l2',
        radiusKm: 8,
      }),
    );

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

    fireEvent.click(screen.getByRole('button', { name: /Swap/i }));
    expect(screen.getByText(/Left · Jun 30, 1995 \(Landsat 5\)/i)).toBeTruthy();
    expect(screen.getByText(/Right · Dec 23, 2026 \(Sentinel-2C\)/i)).toBeTruthy();
  });

  it('plays and pauses present-to-past time-lapse once frame loads', () => {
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
      expect(screen.getByText('Pass 1 of 2')).toBeTruthy();
      expect(screen.getByText('Dec 23, 2026')).toBeTruthy();
      fireEvent.load(screen.getByRole('img'));

      fireEvent.click(screen.getByRole('button', { name: /Play time-lapse/i }));
      expect(screen.getByRole('button', { name: /Pause time-lapse/i })).toBeTruthy();

      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(screen.getByText('Pass 2 of 2')).toBeTruthy();
      expect(screen.getByText('Dec 18, 2026')).toBeTruthy();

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

    const dateInput = screen.getByLabelText(/DATE/i) as HTMLInputElement;
    dateInput.focus();
    fireEvent.change(dateInput, { target: { value: '1999-05-01' } });
    expect(document.activeElement).toBe(dateInput);

    const cloudBtn = screen.getByRole('button', { name: '≤30%' });
    expect(cloudBtn.className).toContain('is-active');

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

    fireEvent.error(screen.getByRole('img'));
    expect(screen.getByText(/Frame could not be loaded/i)).toBeTruthy();
  });
});

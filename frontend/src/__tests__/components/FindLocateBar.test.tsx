import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FindLocateBar from '@/components/FindLocateBar';
import { getDefaultActiveLayers, saveActiveLayers } from '@/lib/layerPreferences';

const mockState = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
}));

vi.mock('@/hooks/useDataStore', () => ({
  useDataKeys: () => mockState.data,
}));

vi.mock('@/i18n', () => ({
  useTranslation: () => ({ t: () => 'Find / Locate' }),
}));

describe('FindLocateBar supplemental visible-layer search', () => {
  beforeEach(() => {
    localStorage.clear();
    mockState.data = {
      commercial_flights: [],
      private_flights: [],
      private_jets: [],
      military_flights: [],
      tracked_flights: [],
      ships: [],
      fishing_activity: [
        {
          id: 'gfw-rauda',
          type: 'fishing',
          lat: 57.1,
          lng: 21.4,
          start: '2026-08-20T00:00:00Z',
          end: '2026-08-20T01:00:00Z',
          vessel_id: 'v-1',
          vessel_ssvid: '275123456',
          vessel_name: 'RAUDA',
          vessel_flag: 'LVA',
          duration_hrs: 1,
        },
      ],
      satellites: [],
      trains: [],
      military_bases: [],
      kiwisdr: [],
    };
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('finds a fishing vessel while the fishing layer is visible', async () => {
    const onLocate = vi.fn();
    render(<FindLocateBar onLocate={onLocate} />);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'RAUDA' } });

    const result = await screen.findByText('RAUDA');
    expect(result).toBeTruthy();
    fireEvent.click(result);
    expect(onLocate).toHaveBeenCalledWith(57.1, 21.4, 'fishing-gfw-rauda', 'fishing_activity');
  });

  it('does not surface assets from a hidden supplemental layer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ results: [] }) }),
    );
    saveActiveLayers({ ...getDefaultActiveLayers(), fishing_activity: false });
    render(<FindLocateBar onLocate={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'RAUDA' } });

    expect(await screen.findByText('NO MATCHING ASSETS')).toBeTruthy();
    expect(screen.queryByText('RAUDA')).toBeNull();
  });

  it('searches coordinates, countries, and street addresses in FindLocateBar', async () => {
    const onLocate = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            results: [
              {
                label: 'Japan',
                lat: 36.2048,
                lng: 138.2529,
                bbox: ['24.0', '45.5', '122.9', '153.9'],
                place_rank: 4,
                addresstype: 'country',
              },
            ],
          }),
      }),
    );

    render(<FindLocateBar onLocate={onLocate} />);
    const input = screen.getByRole('textbox');

    // Direct coordinates parse instantly
    fireEvent.change(input, { target: { value: '48.85, 2.35' } });
    const coordHit = await screen.findByText('48.8500, 2.3500');
    fireEvent.click(coordHit);
    expect(onLocate).toHaveBeenCalledWith(48.85, 2.35, expect.stringContaining('place-'), 'place', expect.any(Array));

    // Country / address geocoding
    fireEvent.change(input, { target: { value: 'Japan' } });
    const countryHit = await screen.findByText('Japan', {}, { timeout: 2000 });
    expect(screen.getByText('COUNTRY')).toBeTruthy();
    fireEvent.click(countryHit);
    expect(onLocate).toHaveBeenLastCalledWith(
      36.2048,
      138.2529,
      expect.stringContaining('place-'),
      'place',
      [122.9, 24, 153.9, 45.5],
    );
  });
});

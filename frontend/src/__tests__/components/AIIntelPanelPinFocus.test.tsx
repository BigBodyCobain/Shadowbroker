import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useOperatorSession', () => ({ useOperatorSession: () => true }));
import AIIntelPanel from '@/components/AIIntelPanel';
import { PIN_FOCUS_ZOOM } from '@/lib/mapZoom';

const layer = { id: 'l1', name: 'Harbours', color: '#fff', source: 'user', visible: true };
const pin = { id: 'p1', layer_id: 'l1', lat: 52.1, lng: 4.3, label: 'Scheveningen' };
const orphan = { id: 'p2', layer_id: null, lat: 51.9, lng: 4.5, label: 'Rotterdam' };

describe('AIIntelPanel pin focus', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = url.includes('/api/ai/layers')
          ? { layers: [layer] }
          : url.includes('/api/ai/pins')
            ? { pins: [pin, orphan] }
            : {};
        return { ok: true, json: async () => body };
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('flies to a local zoom when a layer pin is clicked', async () => {
    const onFlyTo = vi.fn();
    render(<AIIntelPanel embedded onFlyTo={onFlyTo} />);
    fireEvent.click(await screen.findByText('Harbours'));
    fireEvent.click(await screen.findByText('Scheveningen'));
    expect(onFlyTo).toHaveBeenCalledWith(52.1, 4.3, PIN_FOCUS_ZOOM);
  });

  it('flies to a local zoom when an ungrouped pin is clicked', async () => {
    const onFlyTo = vi.fn();
    render(<AIIntelPanel embedded onFlyTo={onFlyTo} />);
    await waitFor(() => screen.getByText('Rotterdam'));
    fireEvent.click(screen.getByText('Rotterdam'));
    expect(onFlyTo).toHaveBeenCalledWith(51.9, 4.5, PIN_FOCUS_ZOOM);
  });
});

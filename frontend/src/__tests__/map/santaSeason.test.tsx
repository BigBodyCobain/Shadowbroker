import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap } from 'maplibre-gl';

const LAYER = '@/components/map/santa/SantaLayer';
const map = {} as MapLibreMap;

/** A map with Santa on it, using this stand-in for his own file. */
async function openMap(layer: () => unknown) {
  vi.resetModules();
  vi.doMock(LAYER, layer as () => object);
  const { SantaSeason } = await import('@/components/map/santa/SantaSeason');
  render(
    <div>
      the map
      <SantaSeason map={map} clicksPassThrough={false} />
    </div>,
  );
  await settle();
}
/** The import itself takes real time, so let that pass too. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(1);
    });
  }
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.doUnmock(LAYER);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Santa season on an open map', () => {
  it('comes and goes on a tab left open, two years running', async () => {
    vi.setSystemTime(new Date('2026-12-23T23:58:30Z'));
    await openMap(() => ({ default: () => <i>santa</i> }));
    expect(screen.queryByText('santa')).toBeNull();
    for (const year of [2026, 2027]) {
      vi.setSystemTime(new Date(`${year}-12-23T23:59:30Z`));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      await settle();
      expect(screen.queryByText('santa'), `${year}`).not.toBeNull();
      vi.setSystemTime(new Date(`${year}-12-25T11:59:30Z`));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(screen.queryByText('santa'), `${year}`).toBeNull();
    }
  });

  it('keeps the map when his file cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
    await openMap(() => {
      throw new Error('ChunkLoadError');
    });
    expect(warn).toHaveBeenCalled();
    expect(document.body.textContent).toBe('the map');
  });

  it('keeps the map, with no error box, when he crashes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const drawn = vi.fn();
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
    await openMap(() => ({
      default: () => {
        drawn();
        throw new Error('broken sleigh');
      },
    }));
    expect(drawn).toHaveBeenCalled();
    expect(document.body.textContent).toBe('the map');
  });
});

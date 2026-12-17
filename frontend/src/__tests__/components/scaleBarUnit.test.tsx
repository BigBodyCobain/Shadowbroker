import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ScaleBar from '@/components/ScaleBar';
import { DISTANCE_UNIT_STORAGE_KEY, readDistanceUnit } from '@/lib/distanceUnit';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount() {
  return render(<ScaleBar zoom={8} latitude={52} />);
}

describe('scale bar distance unit', () => {
  it('defaults to imperial when nothing is stored', () => {
    mount();
    expect(screen.getByRole('button', { name: 'MI' })).toBeTruthy();
    expect(readDistanceUnit()).toBe('mi');
  });

  it('keeps the chosen unit after the scale bar is remounted', () => {
    const first = mount();
    fireEvent.click(screen.getByRole('button', { name: 'MI' }));
    expect(screen.getByRole('button', { name: 'KM' })).toBeTruthy();
    first.unmount();

    mount();
    expect(screen.getByRole('button', { name: 'KM' })).toBeTruthy();
    expect(localStorage.getItem(DISTANCE_UNIT_STORAGE_KEY)).toBe('km');
  });

  it('starts in the stored unit', () => {
    localStorage.setItem(DISTANCE_UNIT_STORAGE_KEY, 'km');
    mount();
    expect(screen.getByRole('button', { name: 'KM' })).toBeTruthy();
  });

  it('ignores an unrecognised stored value', async () => {
    vi.resetModules();
    const fresh = await import('@/lib/distanceUnit');
    localStorage.setItem(fresh.DISTANCE_UNIT_STORAGE_KEY, 'furlongs');
    expect(fresh.readDistanceUnit()).toBe('mi');
  });

  it('uses the sb_ prefixed storage key', () => {
    expect(DISTANCE_UNIT_STORAGE_KEY).toBe('sb_distance_unit');
  });

  it('still toggles when localStorage throws', async () => {
    vi.resetModules();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    const fresh = await import('@/lib/distanceUnit');
    expect(fresh.readDistanceUnit()).toBe('mi');
    fresh.writeDistanceUnit('km');
    expect(fresh.readDistanceUnit()).toBe('km');
    fresh.writeDistanceUnit('mi');
    expect(fresh.readDistanceUnit()).toBe('mi');
  });
});

import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import ScaleBar from '@/components/ScaleBar';
import { DISTANCE_UNIT_STORAGE_KEY, readDistanceUnit } from '@/lib/distanceUnit';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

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

  it('ignores an unrecognised stored value', () => {
    localStorage.setItem(DISTANCE_UNIT_STORAGE_KEY, 'furlongs');
    expect(readDistanceUnit()).toBe('mi');
  });
});

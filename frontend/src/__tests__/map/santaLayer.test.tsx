import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap } from 'maplibre-gl';

const marker = vi.hoisted(() => ({ setLngLat: vi.fn(), addTo: vi.fn(), remove: vi.fn(), element: null as HTMLElement | null }));
vi.mock('maplibre-gl', () => ({
  Marker: class {
    constructor(options: { element: HTMLElement }) {
      marker.element = options.element;
    }
    setLngLat = (at: unknown) => (marker.setLngLat(at), this);
    addTo = (map: unknown) => (marker.addTo(map), this);
    remove = marker.remove;
  },
}));
vi.mock('react-map-gl/maplibre', () => ({
  Source: ({ children }: { children: React.ReactNode }) => <div data-testid="trail">{children}</div>,
  Layer: () => null,
}));

import { I18nProvider } from '@/i18n';
import SantaLayer from '@/components/map/santa/SantaLayer';
import { SANTA_CITIES } from '@/components/map/santa/santaRoute';

/** Places whose main town shares the country's name. */
const sameName = new Set(['SG', 'LU', 'MC', 'SM', 'VA', 'DJ', 'GI', 'KW', 'PA', 'GT', 'MO', 'HK', 'MX']);

let host: HTMLDivElement;
let map: MapLibreMap;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  host = document.createElement('div');
  const container = document.createElement('div');
  host.append(container);
  document.body.append(host);
  map = {
    getContainer: () => container,
    getZoom: () => 3,
    project: ([x, y]: [number, number]) => ({ x: x * 10, y: -y * 10 }),
    flyTo: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  } as unknown as MapLibreMap;
});
afterEach(() => {
  cleanup();
  host.remove();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Santa on the map', () => {
  it('draws nothing outside the season', () => {
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
    render(<SantaLayer map={map} clicksPassThrough={false} />);
    expect(marker.addTo).not.toHaveBeenCalled();
    expect(host.querySelector('.sb-santa-panel')).toBeNull();
  });

  it('counts down to takeoff, then shows where he is', () => {
    vi.setSystemTime(new Date('2026-12-24T08:30:00Z'));
    render(<SantaLayer map={map} clicksPassThrough={false} />);
    expect(screen.getByText(/Santa takes off in 1h\s15m/)).toBeTruthy();
    act(() => void vi.setSystemTime(new Date('2026-12-24T23:20:00Z')));
    act(() => void vi.advanceTimersByTime(1000));
    fireEvent.click(screen.getByText('Santa tracker'));
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Presents delivered')).toBeTruthy();
    expect(screen.getByText('Next stop')).toBeTruthy();
    // Countries only: a city name would leave its neighbours out.
    const card = host.querySelector('.sb-santa-card')!.textContent!;
    for (const [city, country] of SANTA_CITIES) if (!sameName.has(country)) expect(card).not.toContain(city);
  });

  it('can be hidden for the year and brought back', () => {
    vi.setSystemTime(new Date('2026-12-24T23:20:00Z'));
    const first = render(<SantaLayer map={map} clicksPassThrough={false} />);
    fireEvent.click(screen.getByText('Santa tracker'));
    fireEvent.click(screen.getByText('Hide Santa'));
    expect(marker.remove).toHaveBeenCalled();
    expect(screen.queryByTestId('trail')).toBeNull();
    first.unmount();

    marker.addTo.mockClear();
    render(<SantaLayer map={map} clicksPassThrough={false} />);
    expect(marker.addTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Santa tracker'));
    expect(marker.addTo).toHaveBeenCalled();
  });

  it('opens his card when clicked, without clicking the map under him', () => {
    vi.setSystemTime(new Date('2026-12-24T23:20:00Z'));
    render(<SantaLayer map={map} clicksPassThrough={false} />);
    const canvas = document.createElement('div');
    const mapClick = vi.fn();
    canvas.addEventListener('click', mapClick);
    canvas.append(marker.element!);
    host.append(canvas);
    const sleigh = marker.element!.querySelector('svg')!;

    fireEvent.pointerDown(sleigh, { clientX: 10, clientY: 10 });
    fireEvent.click(sleigh, { clientX: 90, clientY: 10 });
    expect(screen.queryByText('Next stop')).toBeNull(); // that was a drag

    fireEvent.pointerDown(sleigh, { clientX: 10, clientY: 10 });
    fireEvent.click(sleigh, { clientX: 11, clientY: 10 });
    expect(screen.getByText('Next stop')).toBeTruthy();
    expect(mapClick).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByText('Find Santa'), { key: 'Escape' });
    expect(screen.queryByText('Next stop')).toBeNull();
  });

  it('writes times, numbers and speeds the way each language does', () => {
    localStorage.setItem('sb_locale', 'fa');
    vi.setSystemTime(new Date('2026-12-24T23:20:00Z'));
    render(
      <I18nProvider>
        <SantaLayer map={map} clicksPassThrough={false} />
      </I18nProvider>,
    );
    fireEvent.click(host.querySelector('.sb-santa-button')!);
    const visited = host.querySelector('.sb-santa-card bdi[dir="ltr"]')!;
    expect(visited.textContent).toMatch(/^[۰-۹]+ \/ ۲۴۳$/);
  });
});

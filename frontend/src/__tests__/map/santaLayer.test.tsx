import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap } from 'maplibre-gl';

const marker = vi.hoisted(() => ({
  setLngLat: vi.fn(),
  addTo: vi.fn(),
  remove: vi.fn(),
  element: null as HTMLElement | null,
  at: { lng: 0, lat: 0 },
}));
vi.mock('maplibre-gl', () => ({
  Marker: class {
    constructor(options: { element: HTMLElement }) {
      marker.element = options.element;
    }
    setLngLat = ([lng, lat]: [number, number]) => {
      marker.setLngLat([lng, lat]);
      // Like the real one, which shows him on the copy of the world in view.
      marker.at = { lng: ((((lng + 180) % 360) + 360) % 360) - 180, lat };
      return this;
    };
    getLngLat = () => marker.at;
    addTo = (map: unknown) => (marker.addTo(map), this);
    remove = marker.remove;
  },
}));
vi.mock('react-map-gl/maplibre', () => ({
  Source: ({ children }: { children: React.ReactNode }) => <div data-testid="trail">{children}</div>,
  Layer: () => null,
}));

import { I18nProvider } from '@/i18n';
import { santaPose, santaSpot } from '@/components/map/santa/SantaMarker';
import SantaLayer from '@/components/map/santa/SantaLayer';
import { SANTA_CITIES } from '@/components/map/santa/santaRoute';

/** Places whose main town shares the country's name. */
const sameName = new Set(['SG', 'LU', 'MC', 'SM', 'VA', 'DJ', 'GI', 'KW', 'PA', 'GT', 'MO', 'HK', 'MX']);

let host: HTMLDivElement;
let map: MapLibreMap;
/** Where the mock map puts a place on screen; tests swap it to look elsewhere. */
const project = vi.fn();
const wholeWorld = (at: [number, number] | { lng: number; lat: number }) => {
  const [lng, lat] = Array.isArray(at) ? at : [at.lng, at.lat];
  return { x: (lng + 180) * 5, y: (90 - lat) * 5 };
};
/** Shows him, once his trip is planned. */
const show = async (when: string, node = <SantaLayer map={map} clicksPassThrough={false} />) => {
  vi.setSystemTime(new Date(when));
  const view = render(node);
  await act(() => vi.advanceTimersByTimeAsync(50));
  return view;
};
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
  project.mockImplementation(wholeWorld);
  localStorage.clear();
  host = document.createElement('div');
  const container = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: 1800 });
  Object.defineProperty(container, 'clientHeight', { value: 900 });
  host.append(container);
  document.body.append(host);
  map = {
    getContainer: () => container,
    getZoom: () => 3,
    getBearing: () => 0,
    project,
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
  it('draws nothing outside the season', async () => {
    await show('2026-12-20T12:00:00Z');
    expect(marker.addTo).not.toHaveBeenCalled();
    expect(host.querySelector('.sb-santa-panel')).toBeNull();
  });

  it('counts down to takeoff, then shows where he is', async () => {
    await show('2026-12-24T08:30:00Z');
    expect(screen.getByText(/Santa takes off in 1h\s15m/)).toBeTruthy();
    act(() => void vi.setSystemTime(new Date('2026-12-24T23:20:00Z')));
    act(() => void vi.advanceTimersByTime(1000));
    fireEvent.click(screen.getByText('Santa tracker'));
    act(() => void vi.advanceTimersByTime(50));
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Presents delivered')).toBeTruthy();
    expect(screen.getByText('Next stop')).toBeTruthy();
    // Countries only: a city name would leave its neighbours out.
    const card = host.querySelector('.sb-santa-card')!.textContent!;
    for (const [city, country] of SANTA_CITIES) if (!sameName.has(country)) expect(card).not.toContain(city);
  });

  it('can be hidden for the year and brought back', async () => {
    const first = await show('2026-12-24T23:20:00Z');
    fireEvent.click(screen.getByText('Santa tracker'));
    fireEvent.click(screen.getByText('Hide Santa'));
    expect(marker.remove).toHaveBeenCalled();
    expect(screen.queryByTestId('trail')).toBeNull();
    // Only a quiet icon is left, and it has the keyboard's focus.
    expect(host.querySelector('.sb-santa-panel')!.textContent).toBe('');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show Santa' }));
    first.unmount();

    marker.addTo.mockClear();
    await show('2026-12-24T23:30:00Z');
    expect(marker.addTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show Santa' }));
    expect(marker.addTo).toHaveBeenCalled();
  });

  it('opens his card when clicked, without clicking the map under him', async () => {
    await show('2026-12-24T23:20:00Z');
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

  it('writes times and numbers the way each language does', async () => {
    localStorage.setItem('sb_locale', 'fa');
    await show(
      '2026-12-24T23:20:00Z',
      <I18nProvider>
        <SantaLayer map={map} clicksPassThrough={false} />
      </I18nProvider>,
    );
    fireEvent.click(host.querySelector('.sb-santa-button')!);
    const visited = host.querySelector('.sb-santa-card bdi[dir="ltr"]')!;
    expect(visited.textContent).toMatch(/^[۰-۹]+ \/ ۲۴۳$/);
    expect(host.querySelector('.sb-santa-card')!.textContent).not.toMatch(/[a-z]/i);
  });

  it('returns the focus to his button when the card closes', async () => {
    await show('2026-12-24T23:20:00Z');
    fireEvent.click(screen.getByText('Santa tracker'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Santa tracker' }));
  });

  it('lets clicks through while the map is measuring or placing pins', async () => {
    await show('2026-12-24T23:20:00Z', <SantaLayer map={map} clicksPassThrough />);
    expect(marker.element!.querySelector('.sb-santa-turn')!.getAttribute('data-through')).toBe('true');
  });

  it('rests while he is out of view: no drawing, one look a second', async () => {
    project.mockImplementation(() => ({ x: -5000, y: 0 }));
    await show('2026-12-24T23:20:00Z');
    expect(marker.element!.querySelector('svg')).toBeNull();
    marker.setLngLat.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(marker.setLngLat.mock.calls.length).toBeLessThanOrEqual(10);

    project.mockImplementation(wholeWorld);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(marker.element!.querySelector('svg')).not.toBeNull();
  });

  it('leaves when he is home, and when something goes wrong, for good', async () => {
    const view = await show('2026-12-25T11:59:50Z');
    expect(host.querySelector('.sb-santa-panel')).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(host.querySelector('.sb-santa-panel')).toBeNull();
    view.unmount();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await show('2026-12-24T23:20:00Z');
    project.mockImplementation(() => {
      throw new Error('map gone');
    });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(host.querySelector('.sb-santa-panel')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('faces the way he flies and is never upside down', () => {
    expect(santaPose(10, 0, false).flip).toBe(false);
    expect(santaPose(-10, 0, false).flip).toBe(true);
    // Straight down keeps the side he was on.
    expect(santaPose(0.1, 10, true).flip).toBe(true);
    expect(santaPose(-0.1, 10, false).flip).toBe(false);
    expect(santaPose(10, -10, false).tilt).toBeLessThan(0); // climbing lifts the team
    for (let a = 0; a < 360; a += 5) {
      const { tilt } = santaPose(Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180), false);
      expect(Math.abs(tilt)).toBeLessThan(80);
    }
  });

  it('is brought into view clear of the panels, whichever way he flies', () => {
    const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    // Measured on the page: the open card, the dock and the side columns at each size.
    const screens = [
      { view: box(0, 0, 1280, 720), size: 400, panels: [box(465, 96, 815, 333), box(288, 573, 945, 688), box(32, 96, 312, 680), box(920, 96, 1238, 688)] },
      { view: box(0, 0, 1600, 900), size: 490, panels: [box(625, 96, 975, 333), box(393, 753, 1127, 868), box(32, 96, 336, 860), box(1184, 96, 1558, 868)] },
      { view: box(0, 0, 390, 844), size: 246, panels: [box(20, 492, 370, 766), box(0, 785, 390, 844)] },
      { view: box(0, 0, 844, 390), size: 246, panels: [box(482, 144, 832, 378), box(0, 0, 60, 390)] },
    ];
    for (const { view, size, panels } of screens) {
      for (let turn = 0; turn < 360; turn += 15) {
        const { x, y } = santaSpot(view, panels, size, (turn * Math.PI) / 180);
        const half = size * 0.22;
        const name = `${view.right}x${view.bottom} heading ${turn}`;
        expect(x - half >= view.left && x + half <= view.right && y - half >= view.top && y + half <= view.bottom, name).toBe(true);
        for (const p of panels) {
          expect(x - half < p.right && x + half > p.left && y - half < p.bottom && y + half > p.top, name).toBe(false);
        }
      }
    }
  });

  it('stands still until takeoff, however the map turns, then points along his route', async () => {
    const pose = () => marker.element!.style.getPropertyValue('--sb-santa-pose');
    await show('2026-12-24T09:44:00Z');
    const parked = pose();
    expect(parked).not.toBe('');
    // Turn the world a quarter and a half round under him.
    for (const turned of [
      (p: { x: number; y: number }) => ({ x: p.y + 400, y: 900 - p.x / 2 }),
      (p: { x: number; y: number }) => ({ x: 1800 - p.x, y: 900 - p.y }),
    ]) {
      project.mockImplementation((at) => turned(wholeWorld(at)));
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(pose()).toBe(parked);
    }
    project.mockImplementation(wholeWorld);
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(pose()).not.toBe(parked);
  });
});

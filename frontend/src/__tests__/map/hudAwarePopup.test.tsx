import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const popupProps: Record<string, unknown>[] = [];
const container = document.createElement('div');

vi.mock('react-map-gl/maplibre', async () => {
  const react = await import('react');
  const popupEl = document.createElement('div');
  popupEl.className = 'maplibregl-popup maplibregl-popup-anchor-bottom';
  popupEl.getBoundingClientRect = () => {
    const last = popupProps[popupProps.length - 1];
    const [dx, dy] = Array.isArray(last?.offset) ? (last.offset as number[]) : [0, 0];
    return {
      left: 250 + dx,
      top: 300 + dy,
      right: 450 + dx,
      bottom: 420 + dy,
      width: 200,
      height: 120,
    } as DOMRect;
  };
  const map = {
    getContainer: () => container,
    project: () => ({ x: 300, y: 450 }),
    on: vi.fn(),
    off: vi.fn(),
  };
  const mapRef = { current: { getMap: () => map } };
  return {
    useMap: () => mapRef,
    Popup: react.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
      popupProps.push(props);
      react.useImperativeHandle(ref, () => ({ getElement: () => popupEl }), []);
      return null;
    }),
  };
});

import { HudAwarePopup } from '@/components/map/HudAwarePopup';

beforeEach(() => {
  popupProps.length = 0;
  document.body.innerHTML = '';
  document.body.appendChild(container);
  container.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }) as DOMRect;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function addPanel(rect: { left: number; top: number; right: number; bottom: number }) {
  const zone = document.createElement('div');
  zone.className = 'hud-zone';
  zone.getBoundingClientRect = () =>
    ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top }) as DOMRect;
  const panel = document.createElement('div');
  panel.getBoundingClientRect = () =>
    ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top }) as DOMRect;
  zone.appendChild(panel);
  document.body.appendChild(zone);
}

describe('HudAwarePopup', () => {
  it('leaves the popup and draws no callout when no HUD panel overlaps it', async () => {
    await act(async () => {
      render(<HudAwarePopup longitude={1} latitude={2} offset={12} />);
    });
    const last = popupProps[popupProps.length - 1];
    expect(last.offset).toBe(12);
    expect(container.querySelector('.hud-popup-callout')).toBeNull();
  });

  it('shifts the popup clear of an overlapping panel and points a callout at the track', async () => {
    addPanel({ left: 24, top: 96, right: 344, bottom: 740 });
    await act(async () => {
      render(<HudAwarePopup longitude={1} latitude={2} offset={12} />);
    });
    const last = popupProps[popupProps.length - 1];
    expect(last.offset).toEqual([102, -12]);
    expect(last.anchor).toBe('bottom');
    const line = container.querySelector('.hud-popup-callout line');
    expect(line).not.toBeNull();
    expect(line!.getAttribute('x2')).toBe('300');
    expect(line!.getAttribute('y2')).toBe('450');
  });

  it('returns to its own position once the panel no longer overlaps it', async () => {
    addPanel({ left: 24, top: 96, right: 344, bottom: 740 });
    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<HudAwarePopup longitude={1} latitude={2} />);
    });
    expect(popupProps[popupProps.length - 1].offset).toEqual([102, 0]);
    document.querySelectorAll('.hud-zone').forEach((zone) => zone.remove());
    await act(async () => {
      view.rerender(<HudAwarePopup longitude={1} latitude={3} />);
    });
    expect(popupProps[popupProps.length - 1].offset).toEqual([0, 0]);
    expect(container.querySelector('.hud-popup-callout')).toBeNull();
  });

  it('measures again when a HUD column is scrolled', async () => {
    addPanel({ left: 24, top: 96, right: 344, bottom: 740 });
    await act(async () => {
      render(<HudAwarePopup longitude={1} latitude={2} />);
    });
    expect(popupProps[popupProps.length - 1].offset).toEqual([102, 0]);
    const zone = document.querySelector('.hud-zone') as HTMLElement;
    (zone.firstElementChild as HTMLElement).getBoundingClientRect = () =>
      ({ left: 24, top: 600, right: 344, bottom: 740, width: 320, height: 140 }) as DOMRect;
    (zone as HTMLElement).getBoundingClientRect = () =>
      ({ left: 24, top: 96, right: 344, bottom: 500, width: 320, height: 404 }) as DOMRect;
    await act(async () => {
      zone.dispatchEvent(new Event('scroll'));
    });
    expect(popupProps[popupProps.length - 1].offset).toEqual([0, 0]);
  });
});

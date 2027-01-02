import { describe, expect, it } from 'vitest';
import {
  anchorFromClassName,
  baseOffsetFor,
  calloutTo,
  computeDisplacement,
  type Rect,
} from '@/components/map/popupAvoidance';

const bounds: Rect = { left: 0, top: 0, right: 1200, bottom: 800 };
const leftPanel: Rect = { left: 24, top: 96, right: 344, bottom: 740 };
const rightPanel: Rect = { left: 776, top: 96, right: 1176, bottom: 740 };

describe('computeDisplacement', () => {
  it('leaves a popup that clears every HUD panel alone', () => {
    const popup: Rect = { left: 500, top: 300, right: 700, bottom: 420 };
    expect(computeDisplacement(popup, [leftPanel, rightPanel], bounds)).toBeNull();
  });

  it('moves a popup that sits behind a panel to the nearest clear spot', () => {
    const popup: Rect = { left: 250, top: 600, right: 450, bottom: 720 };
    const result = computeDisplacement(popup, [leftPanel], bounds);
    expect(result).toEqual([102, 0]);
  });

  it('leaves a margin between the moved popup and the panel', () => {
    const popup: Rect = { left: 100, top: 300, right: 300, bottom: 420 };
    const [dx] = computeDisplacement(popup, [leftPanel], bounds, 10)!;
    expect(popup.left + dx).toBe(leftPanel.right + 10);
  });

  it('never picks a spot that lands on another panel', () => {
    const popup: Rect = { left: 300, top: 300, right: 600, bottom: 420 };
    const result = computeDisplacement(popup, [leftPanel, rightPanel], bounds)!;
    const moved: Rect = {
      left: popup.left + result[0],
      top: popup.top + result[1],
      right: popup.right + result[0],
      bottom: popup.bottom + result[1],
    };
    for (const panel of [leftPanel, rightPanel]) {
      const apart =
        moved.right <= panel.left ||
        moved.left >= panel.right ||
        moved.bottom <= panel.top ||
        moved.top >= panel.bottom;
      expect(apart).toBe(true);
    }
  });

  it('keeps the popup inside the map bounds', () => {
    const popup: Rect = { left: 1000, top: 300, right: 1190, bottom: 420 };
    const result = computeDisplacement(popup, [rightPanel], bounds)!;
    expect(popup.right + result[0]).toBeLessThanOrEqual(bounds.right);
    expect(popup.left + result[0]).toBeGreaterThanOrEqual(bounds.left);
  });

  it('falls back to the least overlapping spot when nothing clears every panel', () => {
    const wide: Rect = { left: 0, top: 100, right: 1200, bottom: 300 };
    const result = computeDisplacement(wide, [leftPanel, rightPanel], bounds)!;
    expect(result).not.toBeNull();
    const moved: Rect = {
      left: wide.left + result[0],
      top: wide.top + result[1],
      right: wide.right + result[0],
      bottom: wide.bottom + result[1],
    };
    expect(moved.left).toBeGreaterThanOrEqual(bounds.left);
    expect(moved.right).toBeLessThanOrEqual(bounds.right);
    expect(moved.top).toBeGreaterThanOrEqual(bounds.top);
    expect(moved.bottom).toBeLessThanOrEqual(bounds.bottom);
  });

  it('moves a wide popup left of a right-hand panel when there is room', () => {
    const popup: Rect = { left: 167, top: 127, right: 625, bottom: 600 };
    const dataFilters: Rect = { left: 538, top: 122, right: 1186, bottom: 190 };
    const card: Rect = { left: 538, top: 220, right: 1186, bottom: 620 };
    const result = computeDisplacement(popup, [dataFilters, card], {
      left: 0,
      top: 0,
      right: 1212,
      bottom: 753,
    })!;
    expect(popup.right + result[0]).toBeLessThanOrEqual(dataFilters.left - 8);
    expect(popup.left + result[0]).toBeGreaterThanOrEqual(0);
  });
});

describe('calloutTo', () => {
  const popup: Rect = { left: 400, top: 300, right: 600, bottom: 420 };

  it('draws from the nearest popup edge to the track point', () => {
    expect(calloutTo(popup, [100, 360])).toEqual({ x1: 400, y1: 360, x2: 100, y2: 360 });
    expect(calloutTo(popup, [700, 500])).toEqual({ x1: 600, y1: 420, x2: 700, y2: 500 });
  });

  it('draws nothing when the track point is under the popup', () => {
    expect(calloutTo(popup, [500, 350])).toBeNull();
  });
});

describe('baseOffsetFor', () => {
  it('expands a numeric offset by anchor like MapLibre', () => {
    expect(baseOffsetFor(12, 'bottom')).toEqual([0, -12]);
    expect(baseOffsetFor(12, 'top')).toEqual([0, 12]);
    expect(baseOffsetFor(12, 'left')).toEqual([12, 0]);
    expect(baseOffsetFor(12, 'right')).toEqual([-12, 0]);
  });

  it('rounds diagonal offsets to whole pixels', () => {
    expect(baseOffsetFor(12, 'top-left')).toEqual([8, 8]);
    expect(baseOffsetFor(12, 'bottom-right')).toEqual([-8, -8]);
  });

  it('passes point offsets through and resolves per-anchor objects', () => {
    expect(baseOffsetFor([3, -4], 'bottom')).toEqual([3, -4]);
    expect(baseOffsetFor({ bottom: [1, 2], top: [5, 6] }, 'top')).toEqual([5, 6]);
    expect(baseOffsetFor(undefined, 'bottom')).toEqual([0, 0]);
  });
});

describe('anchorFromClassName', () => {
  it('reads the anchor MapLibre chose', () => {
    expect(anchorFromClassName('maplibregl-popup maplibregl-popup-anchor-top-left')).toBe(
      'top-left',
    );
    expect(anchorFromClassName('maplibregl-popup')).toBeNull();
  });
});

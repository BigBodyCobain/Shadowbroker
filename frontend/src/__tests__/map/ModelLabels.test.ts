import { describe, expect, it } from 'vitest';
import { placeModelLabels, type ModelPoint } from '@/components/map/ModelLabels';

const at =
  (points: Record<string, { x: number; y: number; r: number }>): ModelPoint =>
  (id) =>
    points[id] ?? null;

describe('aircraft names on the globe', () => {
  it('puts each name under its model, clear of a large one', () => {
    expect(placeModelLabels([{ ids: ['small'] }, { ids: ['large'] }], at({
      small: { x: 100.4, y: 50, r: 6 },
      large: { x: 400, y: 50, r: 60 },
    }))).toEqual([{ x: 100, y: 60 }, { x: 400, y: 112 }]);
  });

  it('gives no place to a name whose model is not drawn, and tries every id', () => {
    const points = at({ a1b2c3: { x: 10, y: 10, r: 5 } });
    expect(placeModelLabels([{ ids: ['gone'] }, { ids: ['uav-7', 'a1b2c3'] }, { ids: [''] }], points)).toEqual([
      null,
      { x: 10, y: 20 },
      null,
    ]);
  });

  it('keeps the first of two names that would print over each other', () => {
    const points = at({ a: { x: 100, y: 100, r: 5 }, b: { x: 150, y: 105, r: 5 }, c: { x: 150, y: 130, r: 5 } });
    const placed = placeModelLabels([{ ids: ['a'] }, { ids: ['b'] }, { ids: ['c'] }], points);
    expect(placed.map((p) => p != null)).toEqual([true, false, true]);
  });
});

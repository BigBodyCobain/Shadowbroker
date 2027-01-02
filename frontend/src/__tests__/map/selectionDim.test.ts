import { describe, expect, it } from 'vitest';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { selectionOpacity, UNSELECTED_TRACK_OPACITY } from '@/components/map/selectionDim';

function evaluate(expression: unknown, properties: Record<string, unknown>): number {
  const compiled = createExpression(expression as never, {
    type: 'number',
    'property-type': 'data-driven',
    expression: { interpolated: false, parameters: ['feature'] },
  } as never);
  if (compiled.result !== 'success') throw new Error('expression failed to compile');
  return compiled.value.evaluate(
    { zoom: 0 },
    { type: 1, properties, geometry: [] } as never,
  ) as number;
}

describe('selectionOpacity', () => {
  it('is fully opaque when nothing is selected', () => {
    expect(selectionOpacity(null)).toBe(1);
  });

  it('dims every other track type instead of hiding it', () => {
    const expression = selectionOpacity({ type: 'ship', id: '244000001' });
    expect(evaluate(expression, { type: 'flight', id: 'abc123' })).toBe(UNSELECTED_TRACK_OPACITY);
    expect(evaluate(expression, { type: 'satellite', id: 25544 })).toBe(UNSELECTED_TRACK_OPACITY);
    expect(UNSELECTED_TRACK_OPACITY).toBeGreaterThan(0);
  });

  it('keeps the selected track opaque when ids differ only by number or string type', () => {
    const shipExpression = selectionOpacity({ type: 'ship', id: 244000001 });
    expect(evaluate(shipExpression, { type: 'ship', id: '244000001' })).toBe(1);
    const satExpression = selectionOpacity({ type: 'satellite', id: '25544' });
    expect(evaluate(satExpression, { type: 'satellite', id: 25544 })).toBe(1);
  });

  it('dims vessels when an aircraft is selected', () => {
    const expression = selectionOpacity({ type: 'flight', id: 'abc123' });
    expect(evaluate(expression, { type: 'ship', id: '244000001' })).toBe(UNSELECTED_TRACK_OPACITY);
  });
});

import { describe, expect, it } from 'vitest';
import { mapCanvasAttributes } from '@/components/map/canvasAttributes';

describe('mapCanvasAttributes', () => {
  it('turns multisampling off for the flat map', () => {
    expect(mapCanvasAttributes(false)).toEqual({ antialias: false });
  });

  it('keeps multisampling for the globe', () => {
    expect(mapCanvasAttributes(true)).toEqual({ antialias: true });
  });
});

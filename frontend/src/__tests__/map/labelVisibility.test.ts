import { describe, expect, it } from 'vitest';
import { planLabelVisibility, type LabelBox } from '@/components/map/labelVisibility';

const box = (x: number, y: number, w = 80, h = 14): LabelBox => ({
  left: x,
  right: x + w,
  top: y,
  bottom: y + h,
});

const cluster = box(100, 100, 24, 24);

describe('planLabelVisibility', () => {
  it('keeps tracked and carrier labels visible over cluster bubbles', () => {
    const plan = planLabelVisibility({
      fixed: [],
      webglClusters: [cluster, box(600, 100, 24, 24)],
      groups: [
        { kind: 'carrier', rects: [box(95, 105)] },
        { kind: 'tracked', rects: [box(590, 100), box(300, 300)] },
      ],
      pad: 6,
    });
    expect(plan.get('carrier')).toEqual([true]);
    expect(plan.get('tracked')).toEqual([true, true]);
  });

  it('still hides lower priority labels that sit on a cluster bubble', () => {
    const plan = planLabelVisibility({
      fixed: [],
      webglClusters: [cluster],
      groups: [{ kind: 'yacht', rects: [box(90, 100), box(300, 300)] }],
      pad: 6,
    });
    expect(plan.get('yacht')).toEqual([false, true]);
  });

  it('hides tracked labels that overlap fixed interface boxes', () => {
    const plan = planLabelVisibility({
      fixed: [box(0, 0, 200, 200)],
      webglClusters: [],
      groups: [{ kind: 'tracked', rects: [box(20, 20), box(400, 400)] }],
      pad: 6,
    });
    expect(plan.get('tracked')).toEqual([false, true]);
  });

  it('lets earlier labels win over later and lower priority ones', () => {
    const plan = planLabelVisibility({
      fixed: [],
      webglClusters: [],
      groups: [
        { kind: 'tracked', rects: [box(100, 100), box(110, 102)] },
        { kind: 'uav', rects: [box(105, 100)] },
      ],
      pad: 6,
    });
    expect(plan.get('tracked')).toEqual([true, false]);
    expect(plan.get('uav')).toEqual([false]);
  });

  it('treats zero-width labels as visible and does not let them block others', () => {
    const plan = planLabelVisibility({
      fixed: [],
      webglClusters: [],
      groups: [{ kind: 'tracked', rects: [box(100, 100, 0, 14), box(100, 100)] }],
      pad: 6,
    });
    expect(plan.get('tracked')).toEqual([true, true]);
  });
});

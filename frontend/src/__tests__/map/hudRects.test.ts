import { afterEach, describe, expect, it } from 'vitest';
import { hudRects } from '@/components/map/hudRects';

afterEach(() => {
  document.body.innerHTML = '';
});

function box(el: Element, left: number, top: number, right: number, bottom: number) {
  el.getBoundingClientRect = () =>
    ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect;
}

describe('hudRects', () => {
  it('looks through display: contents wrappers to the panels inside', () => {
    const zone = document.createElement('div');
    zone.className = 'hud-zone';
    box(zone, 24, 96, 344, 740);
    const wrapper = document.createElement('div');
    wrapper.style.display = 'contents';
    const panel = document.createElement('div');
    box(panel, 32, 100, 336, 500);
    wrapper.appendChild(panel);
    zone.appendChild(wrapper);
    document.body.appendChild(zone);
    expect(hudRects()).toEqual([{ left: 32, top: 100, right: 336, bottom: 500 }]);
  });

  it('clips a panel that is scrolled out of its zone', () => {
    const zone = document.createElement('div');
    zone.className = 'hud-zone';
    box(zone, 0, 100, 300, 400);
    const panel = document.createElement('div');
    box(panel, 0, 350, 300, 900);
    zone.appendChild(panel);
    document.body.appendChild(zone);
    expect(hudRects()).toEqual([{ left: 0, top: 350, right: 300, bottom: 400 }]);
  });

  it('skips boxes with no size', () => {
    const zone = document.createElement('div');
    zone.className = 'hud-zone';
    box(zone, 0, 0, 300, 300);
    const empty = document.createElement('div');
    box(empty, 0, 0, 0, 0);
    zone.appendChild(empty);
    document.body.appendChild(zone);
    expect(hudRects()).toEqual([]);
  });
});

import type { Rect } from '@/components/map/popupAvoidance';

function clip(rect: DOMRect, zone: DOMRect): Rect | null {
  const left = Math.max(rect.left, zone.left);
  const top = Math.max(rect.top, zone.top);
  const right = Math.min(rect.right, zone.right);
  const bottom = Math.min(rect.bottom, zone.bottom);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

function collect(el: Element, zone: DOMRect, into: Rect[]): void {
  if (getComputedStyle(el).display === 'contents') {
    Array.from(el.children).forEach((child) => collect(child, zone, into));
    return;
  }
  const rect = clip(el.getBoundingClientRect(), zone);
  if (rect) into.push(rect);
}

export function hudRects(root: ParentNode = document): Rect[] {
  const rects: Rect[] = [];
  root.querySelectorAll('.hud-zone').forEach((zone) => {
    const zoneRect = zone.getBoundingClientRect();
    if (zone.children.length === 0) {
      const own = clip(zoneRect, zoneRect);
      if (own) rects.push(own);
      return;
    }
    Array.from(zone.children).forEach((child) => collect(child, zoneRect, rects));
  });
  return rects;
}

export function hudObservables(root: ParentNode = document): Element[] {
  const found: Element[] = [];
  const walk = (el: Element) => {
    found.push(el);
    if (getComputedStyle(el).display === 'contents') Array.from(el.children).forEach(walk);
  };
  root.querySelectorAll('.hud-zone').forEach((zone) => {
    found.push(zone);
    Array.from(zone.children).forEach(walk);
  });
  return found;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type PopupAnchor =
  | 'center'
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export type Point = [number, number];

export interface Callout {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export const HUD_MARGIN = 8;

function overlaps(a: Rect, b: Rect, margin: number): boolean {
  return (
    a.left < b.right + margin &&
    a.right > b.left - margin &&
    a.top < b.bottom + margin &&
    a.bottom > b.top - margin
  );
}

function shifted(rect: Rect, dx: number, dy: number): Rect {
  return {
    left: rect.left + dx,
    top: rect.top + dy,
    right: rect.right + dx,
    bottom: rect.bottom + dy,
  };
}

function within(inner: Rect, outer: Rect): boolean {
  return (
    inner.left >= outer.left &&
    inner.top >= outer.top &&
    inner.right <= outer.right &&
    inner.bottom <= outer.bottom
  );
}

export function computeDisplacement(
  natural: Rect,
  blockers: Rect[],
  bounds: Rect,
  margin: number = HUD_MARGIN,
): Point | null {
  const hit = blockers.filter((b) => overlaps(natural, b, 0));
  if (hit.length === 0) return null;
  const candidates: Point[] = [];
  for (const b of hit) {
    candidates.push([b.right + margin - natural.left, 0]);
    candidates.push([b.left - margin - natural.right, 0]);
    candidates.push([0, b.bottom + margin - natural.top]);
    candidates.push([0, b.top - margin - natural.bottom]);
  }
  let best: Point | null = null;
  let bestDistance = Infinity;
  for (const [dx, dy] of candidates) {
    const moved = shifted(natural, dx, dy);
    if (!within(moved, bounds)) continue;
    if (blockers.some((b) => overlaps(moved, b, margin))) continue;
    const distance = Math.hypot(dx, dy);
    if (distance < bestDistance) {
      best = [dx, dy];
      bestDistance = distance;
    }
  }
  return best;
}

export function calloutTo(popup: Rect, target: Point): Callout | null {
  const [tx, ty] = target;
  const inside = tx >= popup.left && tx <= popup.right && ty >= popup.top && ty <= popup.bottom;
  if (inside) return null;
  const x1 = Math.min(Math.max(tx, popup.left), popup.right);
  const y1 = Math.min(Math.max(ty, popup.top), popup.bottom);
  return { x1, y1, x2: tx, y2: ty };
}

export function baseOffsetFor(offset: unknown, anchor: PopupAnchor): Point {
  if (typeof offset === 'number') {
    const n = Math.abs(offset);
    const d = n / Math.SQRT2;
    switch (anchor) {
      case 'top':
        return [0, n];
      case 'bottom':
        return [0, -n];
      case 'left':
        return [n, 0];
      case 'right':
        return [-n, 0];
      case 'top-left':
        return [d, d];
      case 'top-right':
        return [-d, d];
      case 'bottom-left':
        return [d, -d];
      case 'bottom-right':
        return [-d, -d];
      default:
        return [0, 0];
    }
  }
  if (Array.isArray(offset)) {
    return [Number(offset[0]) || 0, Number(offset[1]) || 0];
  }
  if (offset && typeof offset === 'object') {
    const entry = (offset as Record<string, unknown>)[anchor];
    return baseOffsetFor(entry, anchor);
  }
  return [0, 0];
}

export function anchorFromClassName(className: string): PopupAnchor | null {
  const match = /maplibregl-popup-anchor-([a-z-]+)/.exec(className);
  return match ? (match[1] as PopupAnchor) : null;
}

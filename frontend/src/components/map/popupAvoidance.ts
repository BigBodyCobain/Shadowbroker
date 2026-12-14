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

function clampInto(rect: Rect, bounds: Rect): Point {
  let dx = 0;
  let dy = 0;
  if (rect.right > bounds.right) dx -= rect.right - bounds.right;
  if (rect.bottom > bounds.bottom) dy -= rect.bottom - bounds.bottom;
  if (rect.left + dx < bounds.left) dx = bounds.left - rect.left;
  if (rect.top + dy < bounds.top) dy = bounds.top - rect.top;
  return [dx, dy];
}

function overlapArea(rect: Rect, blockers: Rect[], margin: number): number {
  let total = 0;
  for (const b of blockers) {
    const width = Math.min(rect.right, b.right + margin) - Math.max(rect.left, b.left - margin);
    const height = Math.min(rect.bottom, b.bottom + margin) - Math.max(rect.top, b.top - margin);
    if (width > 0 && height > 0) total += width * height;
  }
  return total;
}

export function computeDisplacement(
  natural: Rect,
  blockers: Rect[],
  bounds: Rect,
  margin: number = HUD_MARGIN,
): Point | null {
  if (!blockers.some((b) => overlaps(natural, b, 0))) return null;
  const xs = [0];
  const ys = [0];
  for (const b of blockers) {
    xs.push(b.right + margin - natural.left, b.left - margin - natural.right);
    ys.push(b.bottom + margin - natural.top, b.top - margin - natural.bottom);
  }
  const naturalCost = overlapArea(natural, blockers, margin);
  let best: Point | null = null;
  let bestCost = naturalCost;
  let bestDistance = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const [cx, cy] = clampInto(shifted(natural, x, y), bounds);
      const dx = x + cx;
      const dy = y + cy;
      const cost = overlapArea(shifted(natural, dx, dy), blockers, margin);
      const distance = Math.hypot(dx, dy);
      if (cost < bestCost || (cost === bestCost && best !== null && distance < bestDistance)) {
        best = [dx, dy];
        bestCost = cost;
        bestDistance = distance;
      }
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
    const d = Math.round(n / Math.SQRT2);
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

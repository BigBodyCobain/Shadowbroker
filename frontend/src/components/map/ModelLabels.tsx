import React from 'react';
import { createPortal } from 'react-dom';
import { useMap } from 'react-map-gl/maplibre';

/** Where an aircraft's 3D model is on screen right now (CSS pixels), or null if not drawn. */
export type ModelPoint = (id: string) => { x: number; y: number; r: number } | null;

export type ModelLabel = {
  key: string;
  /** Feature ids the model may be drawn under, tried in order. */
  ids: string[];
  node: React.ReactNode;
};

/** Labels closer than this would print over each other: the first in the list keeps its place. */
const CLASH_X = 96;
const CLASH_Y = 18;
/** At least this far below the middle of the model, and this far below its edge. */
const MIN_DROP = 10;
const EDGE_GAP = 2;

/** Screen spot of each label (top centre), or null for those with no model or no room. */
export function placeModelLabels(
  labels: readonly Pick<ModelLabel, 'ids'>[],
  pointOf: ModelPoint,
): ({ x: number; y: number } | null)[] {
  const kept: { x: number; y: number }[] = [];
  return labels.map(({ ids }) => {
    let p: ReturnType<ModelPoint> = null;
    for (const id of ids) if (id && (p = pointOf(id))) break;
    if (!p) return null;
    const at = { x: Math.round(p.x), y: Math.round(p.y + Math.max(MIN_DROP, p.r + EDGE_GAP)) };
    if (kept.some((q) => Math.abs(q.x - at.x) < CLASH_X && Math.abs(q.y - at.y) < CLASH_Y)) return null;
    kept.push(at);
    return at;
  });
}

/**
 * Names of aircraft drawn as 3D models on the globe. The 3D layer moves each model on from
 * the time its position was taken and draws it at its height, so a map marker put at the
 * reported position falls behind it (by miles when the feed is minutes old). These are put
 * under the model itself, each time the map draws.
 */
export function ModelLabels({ labels, pointOf }: { labels: ModelLabel[]; pointOf: ModelPoint }) {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.();
  const nodes = React.useRef(new Map<string, HTMLDivElement>());
  const latest = React.useRef({ labels, pointOf });

  const place = React.useCallback(() => {
    const { labels: list, pointOf: at } = latest.current;
    placeModelLabels(list, at).forEach((p, i) => {
      const el = nodes.current.get(list[i].key);
      if (!el) return;
      // Not drawn at all rather than invisible, so it takes no room in the label tidy-up.
      el.style.display = p ? '' : 'none';
      if (p) el.style.transform = `translate(${p.x}px, ${p.y}px) translateX(-50%)`;
    });
  }, []);

  React.useLayoutEffect(() => {
    latest.current = { labels, pointOf };
    place();
  }, [labels, pointOf, place]);

  React.useEffect(() => {
    if (!map) return;
    map.on('render', place);
    return () => {
      map.off('render', place);
    };
  }, [map, place]);

  if (!map) return null;
  return createPortal(
    labels.map(({ key, node }) => (
      <div
        key={key}
        ref={(el) => {
          if (el) nodes.current.set(key, el);
          else nodes.current.delete(key);
        }}
        style={{ position: 'absolute', left: 0, top: 0, zIndex: 2, pointerEvents: 'none', display: 'none' }}
      >
        {node}
      </div>
    )),
    map.getCanvasContainer(),
  );
}

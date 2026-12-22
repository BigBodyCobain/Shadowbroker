/**
 * The amateur (TinyGS) satellites' names on the globe, beside their 3D models.
 *
 * A map label can only sit on the ground, so these are written on a canvas over the map, at
 * the screen position the 3D layer gives each satellite (its orbit height, its motion,
 * hidden behind the planet). Same text as on the flat map.
 */
import type { Map as MaplibreMap } from 'maplibre-gl';
import type { AltitudeObjectsLayer } from '@/components/map/altitudeObjectsLayer';

const TYPE = 'tinygs_satellite';
const FONT = '10px "Noto Sans", system-ui, sans-serif';
/** Name below the model: its radius plus this (px). */
const LABEL_GAP = 9;
const LABEL_H = 12;

export type LabelBox = { x: number; y: number; w: number };

/** Which names to write so that none overlap: first come, first served (a fixed order). */
export function labelsThatFit(boxes: LabelBox[], height = LABEL_H, gap = 4): boolean[] {
  const kept: LabelBox[] = [];
  return boxes.map((b) => {
    const clash = kept.some(
      (k) => Math.abs(k.x - b.x) < (k.w + b.w) / 2 + gap && Math.abs(k.y - b.y) < height,
    );
    if (!clash) kept.push(b);
    return !clash;
  });
}

/** Starts drawing; returns the function that stops it and removes the canvas. */
export function attachTinygsGlobeNames(
  map: MaplibreMap,
  layer: () => AltitudeObjectsLayer | null,
): () => void {
  const mapCanvas = map.getCanvas();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.tinygsNames = '';
  canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
  mapCanvas.insertAdjacentElement('afterend', canvas);
  const ctx = canvas.getContext('2d');
  const widths = new Map<string, number>();

  const draw = () => {
    if (!ctx) return;
    const W = mapCanvas.clientWidth;
    const H = mapCanvas.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const view = layer()?.screenPointsOf(TYPE);
    if (!view) return;
    // With one object selected the 3D layer shows only that one; these step back, not away.
    ctx.globalAlpha = view.othersHidden ? 0.35 : 1;
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#c084fc';
    const far = Math.min(1, Math.max(0, (4 - map.getZoom()) / 2));
    const names = view.points.map((p) => String(p.props.name ?? ''));
    const fits = labelsThatFit(
      view.points.map((p, i) => {
        let w = widths.get(names[i]);
        if (w === undefined) widths.set(names[i], (w = ctx.measureText(names[i]).width));
        return { x: p.x, y: p.y + p.r, w };
      }),
      // The whole globe in view: fewer names, well apart; every one that fits from zoom 4.
      LABEL_H + 44 * far,
      4 + 40 * far,
    );
    view.points.forEach((p, i) => {
      if (!fits[i]) return;
      ctx.strokeText(names[i], p.x, p.y + p.r + LABEL_GAP);
      ctx.fillText(names[i], p.x, p.y + p.r + LABEL_GAP);
    });
  };
  map.on('render', draw);
  map.triggerRepaint();
  return () => {
    map.off('render', draw);
    canvas.remove();
  };
}

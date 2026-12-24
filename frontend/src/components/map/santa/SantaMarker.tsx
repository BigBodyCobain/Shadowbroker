'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import { santaAt, type SantaTrip } from './santaRoute';
import { SantaSleigh, SLEIGH_AT, TEAM_REACH } from './SantaSleigh';

const RAD = Math.PI / 180;
/** The team is already drawn climbing by about this much. */
const DRAWN_CLIMB = 7;
const STEEPEST = 62;

export type SantaLayout = 'wide' | 'phone' | 'sideways';

/** The same sizes the styles in SantaSleigh.tsx switch at. */
export function santaLayout(map: maplibregl.Map): SantaLayout {
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  if (h <= 520 && w >= 560) return 'sideways';
  return w <= 820 || h <= 520 ? 'phone' : 'wide';
}

/** Width of the drawing: bigger as you zoom in, smaller on a phone. */
export function sleighSize(map: maplibregl.Map, zoom: number): number {
  const [small, large] = santaLayout(map) === 'wide' ? [340, 540] : [210, 330];
  return Math.round(small + (large - small) * Math.min(1, Math.max(0, (zoom - 2) / 4)));
}

/** How he should face for a direction on screen (y down): mirrored to go left, never upside down. */
export function santaPose(dx: number, dy: number, wasFlipped: boolean): { flip: boolean; tilt: number } {
  // Going almost straight up or down, he keeps facing the way he was instead of flickering.
  const flip = Math.abs(dx) < 0.08 * Math.hypot(dx, dy) ? wasFlipped : dx < 0;
  const climb = Math.atan2(-dy, Math.abs(dx)) / RAD;
  return { flip, tilt: -Math.max(-STEEPEST, Math.min(STEEPEST, climb - DRAWN_CLIMB)) };
}

/** Fly to him, leaving room for the open card and for the team ahead of the sleigh. */
export function flyToSanta(map: maplibregl.Map, trip: SantaTrip): void {
  const santa = santaAt(trip, Date.now());
  const zoom = Math.max(3.2, Math.min(map.getZoom(), 5));
  const clear = { wide: [0, 100], phone: [0, -110], sideways: [-150, 0] }[santaLayout(map)];
  const ahead = (sleighSize(map, zoom) * TEAM_REACH) / 2;
  const course = (santa.heading - map.getBearing()) * RAD;
  map.flyTo({
    center: [santa.lng, santa.lat],
    zoom,
    offset: [clear[0] - Math.sin(course) * ahead, clear[1] + Math.cos(course) * ahead],
    duration: 2600,
  });
}

/**
 * The sleigh on the map. It sits exactly on his position, with the team ahead of it, and is moved
 * only as often as he visibly moves: up to 30 times a second zoomed in, once a second (with the
 * drawing taken out) while he is out of view.
 */
export function SantaMarker({
  map,
  trip,
  label,
  clicksPassThrough,
  onOpen,
  onAway,
  onFail,
}: {
  map: maplibregl.Map;
  trip: SantaTrip;
  label: string;
  clicksPassThrough: boolean;
  onOpen: () => void;
  onAway: (away: boolean) => void;
  onFail: () => void;
}) {
  const [holder] = useState(() => {
    const el = document.createElement('div');
    el.className = 'sb-santa-marker';
    return el;
  });
  const [away, setAway] = useState(false);
  const calls = useRef({ onOpen, onAway, onFail });
  useEffect(() => {
    calls.current = { onOpen, onAway, onFail };
  });

  // Clicking him opens his card and nothing else. The map listens on an element around this
  // one, so the click has to stop here or it would also pick whatever he is flying over.
  // Presses still go through: a drag that starts on the sleigh moves the map as usual.
  useEffect(() => {
    let pressed = [0, 0];
    const press = (e: PointerEvent) => {
      pressed = [e.clientX, e.clientY];
    };
    const click = (e: MouseEvent) => {
      e.stopPropagation();
      if (Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) < 6) calls.current.onOpen();
    };
    holder.addEventListener('pointerdown', press);
    holder.addEventListener('click', click);
    return () => {
      holder.removeEventListener('pointerdown', press);
      holder.removeEventListener('click', click);
    };
  }, [holder]);

  useEffect(() => {
    const first = santaAt(trip, Date.now());
    const marker = new maplibregl.Marker({ element: holder, opacityWhenCovered: '0', subpixelPositioning: true })
      .setLngLat([first.lng, first.lat])
      .addTo(map);

    let timer = 0;
    let last = 0;
    let gone: boolean | null = null;
    let flip = false;
    /** Places him, and says how long that will stay right to within half a pixel. */
    const place = (): number => {
      const santa = santaAt(trip, Date.now());
      marker.setLngLat([santa.lng, santa.lat]);
      const size = sleighSize(map, map.getZoom());
      holder.style.setProperty('--sb-santa-size', `${size}px`);

      const { clientWidth: w, clientHeight: h } = map.getContainer();
      const at = marker.getLngLat();
      const from = map.project(at);
      const out =
        from.x < -size || from.x > w + size || from.y < -size || from.y > h + size ||
        holder.classList.contains('maplibregl-marker-covered');
      if (out !== gone) {
        gone = out;
        setAway(out);
        calls.current.onAway(out);
      }
      if (out) return 1000;

      const step = 0.05;
      const to = map.project([
        at.lng + (Math.sin(santa.heading * RAD) * step) / Math.max(0.05, Math.cos(at.lat * RAD)),
        at.lat + Math.cos(santa.heading * RAD) * step,
      ]);
      const [dx, dy] = [to.x - from.x, to.y - from.y];
      const length = Math.hypot(dx, dy);
      if (!Number.isFinite(length) || length < 1e-6) return 500;
      const facing = santaPose(dx, dy, flip);
      flip = facing.flip;
      holder.style.setProperty('--sb-santa-pose', `scaleX(${flip ? -1 : 1}) rotate(${facing.tilt.toFixed(1)}deg)`);
      const pixelsPerSecond = (santa.speedKmh / 3600 / (step * 111.2)) * length;
      return Math.min(500, Math.max(33, 500 / Math.max(1, pixelsPerSecond)));
    };
    const tick = () => {
      window.clearTimeout(timer);
      last = performance.now();
      try {
        timer = window.setTimeout(tick, place());
      } catch (error) {
        console.warn('Santa stopped', error);
        calls.current.onFail();
      }
    };
    // Moving the map can bring him into view, or change his size and heading on screen.
    const moved = () => {
      if (performance.now() - last > 100) tick();
    };
    tick();
    map.on('move', moved);
    map.on('resize', moved);
    return () => {
      window.clearTimeout(timer);
      map.off('move', moved);
      map.off('resize', moved);
      marker.remove();
    };
  }, [map, trip, holder]);

  if (away) return null;
  return createPortal(
    <div
      className="sb-santa-turn"
      data-through={clicksPassThrough}
      style={{ transformOrigin: `${SLEIGH_AT.x * 100}% ${SLEIGH_AT.y * 100}%` }}
    >
      <SantaSleigh label={label} />
    </div>,
    holder,
  );
}

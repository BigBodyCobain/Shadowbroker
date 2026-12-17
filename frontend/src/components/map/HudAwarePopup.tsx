'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Popup, useMap } from 'react-map-gl/maplibre';
import type { PopupProps } from 'react-map-gl/maplibre';
import { hudObservables, hudRects } from '@/components/map/hudRects';
import {
  anchorFromClassName,
  baseOffsetFor,
  calloutTo,
  computeDisplacement,
  type Callout,
  type PopupAnchor,
  type Rect,
} from '@/components/map/popupAvoidance';

interface Displacement {
  dx: number;
  dy: number;
  anchor: PopupAnchor;
}

function toRect(r: DOMRect): Rect {
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

type PopupInstance = React.ComponentRef<typeof Popup>;

export const HudAwarePopup = React.forwardRef<PopupInstance, PopupProps>(function HudAwarePopup(
  props,
  forwardedRef,
) {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap();
  const popupRef = useRef<PopupInstance | null>(null);
  const setPopupRef = useCallback(
    (node: PopupInstance | null) => {
      popupRef.current = node;
      if (typeof forwardedRef === 'function') forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef],
  );
  const appliedRef = useRef<Displacement | null>(null);
  const frameRef = useRef(0);
  const [displacement, setDisplacement] = useState<Displacement | null>(null);
  const [callout, setCallout] = useState<Callout | null>(null);
  const { longitude, latitude } = props;

  const measure = useCallback(() => {
    const popup = popupRef.current;
    const el = popup?.getElement();
    if (!map || !popup || !el) return;
    const applied = appliedRef.current;
    const box = toRect(el.getBoundingClientRect());
    const natural: Rect = applied
      ? {
          left: box.left - applied.dx,
          top: box.top - applied.dy,
          right: box.right - applied.dx,
          bottom: box.bottom - applied.dy,
        }
      : box;
    const container = map.getContainer().getBoundingClientRect();
    const next = computeDisplacement(natural, hudRects(), toRect(container));
    const anchor = applied?.anchor ?? anchorFromClassName(el.className) ?? 'bottom';
    const resolved: Displacement | null = next ? { dx: next[0], dy: next[1], anchor } : null;
    const unchanged =
      (!resolved && !applied) ||
      (resolved && applied && resolved.dx === applied.dx && resolved.dy === applied.dy);
    if (!unchanged) {
      appliedRef.current = resolved;
      setDisplacement(resolved);
    }
    const point = map.project([longitude, latitude]);
    const target: [number, number] = [point.x + container.left, point.y + container.top];
    const finalRect = resolved
      ? {
          left: natural.left + resolved.dx,
          top: natural.top + resolved.dy,
          right: natural.right + resolved.dx,
          bottom: natural.bottom + resolved.dy,
        }
      : natural;
    const line = resolved ? calloutTo(finalRect, target) : null;
    const nextCallout = line
      ? {
          x1: line.x1 - container.left,
          y1: line.y1 - container.top,
          x2: line.x2 - container.left,
          y2: line.y2 - container.top,
        }
      : null;
    setCallout((prev) =>
      prev === nextCallout ||
      (prev &&
        nextCallout &&
        prev.x1 === nextCallout.x1 &&
        prev.y1 === nextCallout.y1 &&
        prev.x2 === nextCallout.x2 &&
        prev.y2 === nextCallout.y2)
        ? prev
        : nextCallout,
    );
  }, [map, longitude, latitude]);

  useEffect(() => {
    if (!map) return;
    const schedule = () => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = requestAnimationFrame(measure);
    };
    schedule();
    map.on('move', schedule);
    map.on('resize', schedule);
    window.addEventListener('resize', schedule);
    const observer = new ResizeObserver(schedule);
    const el = popupRef.current?.getElement();
    if (el) observer.observe(el);
    hudObservables().forEach((node) => observer.observe(node));
    const mutations = new MutationObserver(schedule);
    const zones = Array.from(document.querySelectorAll('.hud-zone'));
    zones.forEach((zone) => {
      mutations.observe(zone, { childList: true, subtree: true, attributes: true });
      zone.addEventListener('scroll', schedule, { passive: true });
    });
    return () => {
      cancelAnimationFrame(frameRef.current);
      map.off('move', schedule);
      map.off('resize', schedule);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
      mutations.disconnect();
      zones.forEach((zone) => zone.removeEventListener('scroll', schedule));
    };
  }, [map, measure]);

  const container = map?.getContainer();
  const offset = displacement
    ? (() => {
        const [bx, by] = baseOffsetFor(props.offset, displacement.anchor);
        return [bx + displacement.dx, by + displacement.dy] as [number, number];
      })()
    : (props.offset ?? [0, 0]);
  const anchor = displacement ? displacement.anchor : props.anchor;

  return (
    <>
      <Popup {...props} ref={setPopupRef} anchor={anchor} offset={offset} />
      {callout &&
        container &&
        createPortal(
          <svg
            aria-hidden="true"
            className="hud-popup-callout"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
              overflow: 'visible',
            }}
          >
            <line
              x1={callout.x1}
              y1={callout.y1}
              x2={callout.x2}
              y2={callout.y2}
              stroke="rgba(34,211,238,0.85)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <circle
              cx={callout.x2}
              cy={callout.y2}
              r={4}
              fill="none"
              stroke="rgba(34,211,238,0.95)"
              strokeWidth={1.5}
            />
          </svg>,
          container,
        )}
    </>
  );
});

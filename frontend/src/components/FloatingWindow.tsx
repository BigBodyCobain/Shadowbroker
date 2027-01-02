'use client';

import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Maximize2, Minimize2, Minus, X } from 'lucide-react';

export interface WindowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface FloatingWindowProps {
  title: React.ReactNode;
  /** Plain-text name for screen readers, e.g. "Live TV, United Kingdom, BBC News". */
  label?: string;
  /** Shorter title shown while minimized (e.g. a LIVE dot and the channel). */
  minimizedTitle?: React.ReactNode;
  /**
   * Keep the content at this width/height ratio while resizing (hold Shift to
   * resize freely). chrome(width) is the height of the bars around the content.
   */
  aspect?: { ratio: number; chrome: (width: number) => number };
  /** A screen point the window should not cover when it first opens (e.g. a clicked map marker). */
  avoidPoint?: { x: number; y: number };
  /** Changing this re-shows the window: un-minimizes it, raises it and re-applies avoidPoint. */
  revealKey?: number | string;
  /** Accent colour for the frame and title (any CSS colour). */
  accent?: string;
  /** Remembers size and position between sessions. */
  storageKey?: string;
  initialRect: WindowRect;
  minWidth?: number;
  minHeight?: number;
  zIndex: number;
  onFocus?: () => void;
  onClose: () => void;
  /** Extra buttons in the title bar, left of the window controls. */
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
}

const TITLE_BAR_H = 32;

const WindowWidthContext = createContext<number>(Infinity);

/** Edge distance that snaps a dropped window flush to the screen edge. */
const SNAP_PX = 36;
const SNAP_MARGIN = 12;
/** The open map area: right of the layer panel and its LAYERS tab, left of the
 *  right-hand panels, above the bottom control bar. Used to place windows that
 *  open from a map click. */
function mapArea(vw: number, vh: number) {
  const wide = vw >= 1100;
  return {
    left: wide ? 384 : SNAP_MARGIN,
    right: wide ? vw - 420 : vw - SNAP_MARGIN,
    top: SNAP_MARGIN,
    bottom: wide ? vh - 70 : vh - SNAP_MARGIN,
  };
}

/**
 * Place a window so it does not cover a point (a clicked map marker). Tries the
 * side with more room in the open map area, shrinking the window (keeping its
 * aspect) to fit; falls back to moving it above or below the point.
 */
function moveOffPoint(
  r: WindowRect,
  pt: { x: number; y: number },
  minW: number,
  minH: number,
  aspect?: { ratio: number; chrome: (w: number) => number },
): WindowRect {
  const covers = (q: WindowRect) => pt.x >= q.x && pt.x <= q.x + q.w && pt.y >= q.y && pt.y <= q.y + q.h;
  if (!covers(r)) return r;
  const { vw, vh } = viewport();
  const GAP = 40;
  const { left, right, top, bottom } = mapArea(vw, vh);
  const maxH = bottom - top;
  const sides = [
    { room: pt.x - GAP - left, place: (w: number) => pt.x - GAP - w },
    { room: right - (pt.x + GAP), place: () => pt.x + GAP },
  ].sort((a, b) => b.room - a.room);
  for (const s of sides) {
    if (s.room < minW) continue;
    let w = Math.min(r.w, s.room);
    let h = aspect ? Math.round(w / aspect.ratio + aspect.chrome(w)) : Math.min(r.h, maxH);
    if (aspect && h > maxH) {
      // Too tall for the map area: shrink further, keeping the picture's shape.
      w = Math.max(minW, Math.round((maxH - aspect.chrome(w)) * aspect.ratio));
      h = Math.round(w / aspect.ratio + aspect.chrome(w));
    }
    h = Math.max(minH, h);
    const y = Math.min(Math.max(top, pt.y - h / 2), bottom - h);
    return clampRect({ x: s.place(w), y, w, h }, minW, minH);
  }
  const y = pt.y > vh / 2 ? Math.max(SNAP_MARGIN, pt.y - r.h - GAP) : Math.min(vh - r.h - SNAP_MARGIN, pt.y + GAP);
  return clampRect({ ...r, y }, minW, minH);
}

/** Minimized windows line up from the right, above the bottom ticker, wrapping upward. */
function dockSlot(index: number): React.CSSProperties {
  const vw = window.innerWidth;
  const perRow = Math.max(1, Math.floor((vw - DOCK_RIGHT - DOCK_MIN_LEFT + DOCK_GAP) / (MINIMIZED_W + DOCK_GAP)));
  const row = Math.floor(index / perRow);
  const col = index % perRow;
  const h = TITLE_BAR_H + 2;
  return {
    left: vw - DOCK_RIGHT - (col + 1) * MINIMIZED_W - col * DOCK_GAP,
    top: window.innerHeight - DOCK_BOTTOM - h - row * (h + DOCK_GAP),
    width: MINIMIZED_W,
    height: h,
  };
}

const DOCK_BOTTOM = 28;
/** Starts left of the MARKETS button in the bottom-right corner. */
const DOCK_RIGHT = 140;
const DOCK_GAP = 6;
/** Leave the left panel's column free when wrapping the tray. */
const DOCK_MIN_LEFT = 350;

const dock = { ids: [] as string[], listeners: new Set<() => void>() };
function dockSet(id: string, on: boolean) {
  const has = dock.ids.includes(id);
  if (on === has) return;
  dock.ids = on ? [...dock.ids, id] : dock.ids.filter((d) => d !== id);
  dock.listeners.forEach((l) => l());
}
function useDockIndex(id: string): number {
  const ids = useSyncExternalStore(
    (l) => {
      dock.listeners.add(l);
      return () => dock.listeners.delete(l);
    },
    () => dock.ids,
    () => dock.ids,
  );
  return ids.indexOf(id);
}
/** Current width of the enclosing FloatingWindow, for compact layouts. */
export function useFloatingWindowWidth(): number {
  return useContext(WindowWidthContext);
}
const KEEP_VISIBLE = 80;
/** Minimized windows shrink to a short title bar so they block less of the map. */
const MINIMIZED_W = 300;
/** Maximized windows sit above toasts and side panels. */
const MAXIMIZED_Z = 99000;
const KEY_STEP = 20;

function viewport() {
  return { vw: window.innerWidth, vh: window.innerHeight };
}

function clampRect(r: WindowRect, minW: number, minH: number): WindowRect {
  const { vw, vh } = viewport();
  const w = Math.min(Math.max(r.w, minW), vw);
  const h = Math.min(Math.max(r.h, minH), vh);
  const x = Math.min(Math.max(r.x, KEEP_VISIBLE - w), vw - KEEP_VISIBLE);
  const y = Math.min(Math.max(r.y, 0), vh - TITLE_BAR_H);
  return { x, y, w, h };
}

function readStored(key?: string): WindowRect | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const r = JSON.parse(raw) as Partial<WindowRect>;
    if ([r.x, r.y, r.w, r.h].every((v) => typeof v === 'number' && Number.isFinite(v))) return r as WindowRect;
  } catch {
    /* ignore */
  }
  return null;
}

const EDGE_CURSORS: Record<Edge, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

const EDGE_STYLE: Record<Edge, React.CSSProperties> = {
  n: { top: -3, left: 8, right: 8, height: 6 },
  s: { bottom: -3, left: 8, right: 8, height: 6 },
  e: { right: -3, top: 8, bottom: 8, width: 6 },
  w: { left: -3, top: 8, bottom: 8, width: 6 },
  ne: { right: -4, top: -4, width: 12, height: 12 },
  nw: { left: -4, top: -4, width: 12, height: 12 },
  se: { right: -4, bottom: -4, width: 14, height: 14 },
  sw: { left: -4, bottom: -4, width: 12, height: 12 },
};

/**
 * A movable, resizable window drawn above the map. Drag the title bar to move
 * it; drag any edge or corner to resize; double-click the title to maximise.
 */
export function FloatingWindow({
  title,
  label,
  minimizedTitle,
  aspect,
  avoidPoint,
  revealKey,
  accent = '#22d3ee',
  storageKey,
  initialRect,
  minWidth = 260,
  minHeight = 160,
  zIndex,
  onFocus,
  onClose,
  headerExtra,
  children,
}: FloatingWindowProps) {
  const [mounted, setMounted] = useState(false);
  const [rect, setRect] = useState<WindowRect>(initialRect);
  const [maximized, setMaximized] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const gesture = useRef<{ kind: 'move' | Edge; px: number; py: number; start: WindowRect } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const firstReveal = useRef(true);
  /** true while the window sits where code put it (off a clicked point) rather than where the user put it */
  const autoPlaced = useRef(false);
  useEffect(() => {
    if (firstReveal.current) {
      firstReveal.current = false;
      return;
    }
    if (revealKey === undefined) return;
    setMinimized(false);
    onFocus?.();
    requestAnimationFrame(() => frameRef.current?.focus({ preventScroll: true }));
    if (avoidPoint)
      setRect((r) => {
        const moved = moveOffPoint(r, avoidPoint, minWidth, minHeight, aspect);
        if (moved !== r) autoPlaced.current = true;
        return moved;
      });
    // Only when the caller re-targets the window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealKey]);
  const dockId = useId();
  const hintId = `${dockId}-hint`;
  const dockIndex = useDockIndex(dockId);
  useEffect(() => {
    dockSet(dockId, minimized);
    return () => dockSet(dockId, false);
  }, [dockId, minimized]);

  // Move focus into the window when it opens and give it back when it closes.
  useEffect(() => {
    if (!mounted) return;
    const previous = document.activeElement as HTMLElement | null;
    frameRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous && previous.isConnected && typeof previous.focus === 'function') previous.focus({ preventScroll: true });
    };
  }, [mounted]);

  useEffect(() => {
    setMounted(true);
    const stored = readStored(storageKey);
    let start = clampRect(stored ?? initialRect, minWidth, minHeight);
    if (avoidPoint) {
      const moved = moveOffPoint(start, avoidPoint, minWidth, minHeight, aspect);
      // A placement made for one map click is not the user's chosen size: don't save it.
      if (moved !== start) autoPlaced.current = true;
      start = moved;
    }
    setRect(start);
    // Only on mount: later changes to initialRect must not yank the window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mounted || !storageKey || maximized || autoPlaced.current) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(rect));
    } catch {
      /* ignore */
    }
  }, [mounted, storageKey, rect, maximized]);

  useEffect(() => {
    const onResize = () => setRect((r) => clampRect(r, minWidth, minHeight));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [minWidth, minHeight]);

  const begin = useCallback(
    (kind: 'move' | Edge) => (e: React.PointerEvent) => {
      if (e.button !== 0 || maximized || minimized) return;
      e.preventDefault();
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      gesture.current = { kind, px: e.clientX, py: e.clientY, start: rect };
      autoPlaced.current = false;
      setInteracting(true);
      onFocus?.();
    },
    [maximized, minimized, rect, onFocus],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const g = gesture.current;
      if (!g) return;
      const dx = e.clientX - g.px;
      const dy = e.clientY - g.py;
      const s = g.start;
      if (g.kind === 'move') {
        setRect(clampRect({ ...s, x: s.x + dx, y: s.y + dy }, minWidth, minHeight));
        return;
      }
      let { x, y, w, h } = s;
      if (g.kind.includes('e')) w = s.w + dx;
      if (g.kind.includes('s')) h = s.h + dy;
      if (g.kind.includes('w')) {
        w = Math.max(minWidth, s.w - dx);
        x = s.x + s.w - w;
      }
      if (g.kind.includes('n')) {
        h = Math.max(minHeight, s.h - dy);
        y = s.y + s.h - h;
      }
      if (aspect && !e.shiftKey) {
        // Keep the picture's shape: width leads, except on the top/bottom edges.
        if (g.kind === 'n' || g.kind === 's') {
          w = Math.max(minWidth, Math.round((h - aspect.chrome(w)) * aspect.ratio));
        } else {
          const nh = Math.max(minHeight, Math.round(w / aspect.ratio + aspect.chrome(w)));
          if (g.kind.includes('n')) y = s.y + s.h - nh;
          h = nh;
        }
        if (g.kind.includes('w')) x = s.x + s.w - w;
      }
      setRect(clampRect({ x, y, w, h }, minWidth, minHeight));
    },
    [minWidth, minHeight, aspect],
  );

  const end = useCallback((e: React.PointerEvent) => {
    if (!gesture.current) return;
    const wasMove = gesture.current.kind === 'move';
    gesture.current = null;
    if (wasMove) {
      // Dropped near a screen edge: snap flush to it.
      setRect((r) => {
        const { vw, vh } = viewport();
        let { x, y } = r;
        if (x < SNAP_PX) x = SNAP_MARGIN;
        else if (vw - (x + r.w) < SNAP_PX) x = vw - r.w - SNAP_MARGIN;
        if (y < SNAP_PX) y = SNAP_MARGIN;
        else if (vh - (y + r.h) < SNAP_PX) y = vh - r.h - SNAP_MARGIN;
        return clampRect({ ...r, x, y }, minWidth, minHeight);
      });
    }
    setInteracting(false);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }, [minWidth, minHeight]);

  if (!mounted) return null;

  // Minimized wins over maximized, so a minimized window never covers the screen.
  const showMax = maximized && !minimized;
  const box: React.CSSProperties = showMax
    ? { left: 0, top: 0, width: '100vw', height: '100vh' }
    : minimized
      ? dockSlot(Math.max(0, dockIndex))
      : { left: rect.x, top: rect.y, width: rect.w, height: rect.h };

  // Shift+arrow resize: keeps the picture's shape when the window has an aspect.
  const keyResize = (r: WindowRect, step: number): WindowRect => {
    if (!aspect) return r;
    const w = Math.max(minWidth, r.w + step * KEY_STEP);
    return { ...r, w, h: Math.max(minHeight, Math.round(w / aspect.ratio + aspect.chrome(w))) };
  };

  // Title bar keyboard: arrows move the window, Shift+arrows resize it.
  const onTitleKey = (e: React.KeyboardEvent) => {
    if (e.target !== titleRef.current || maximized || minimized) return;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    autoPlaced.current = false;
    setRect((r) =>
      clampRect(
        e.shiftKey
          ? aspect
            ? keyResize(r, d[0] !== 0 ? d[0] : d[1])
            : { ...r, w: Math.max(minWidth, r.w + d[0] * KEY_STEP), h: Math.max(minHeight, r.h + d[1] * KEY_STEP) }
          : { ...r, x: r.x + d[0] * KEY_STEP, y: r.y + d[1] * KEY_STEP },
        minWidth,
        minHeight,
      ),
    );
  };

  const iconBtn =
    'h-[26px] w-[26px] flex items-center justify-center rounded text-white/70 hover:text-white hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60';

  return createPortal(
    <div
      ref={frameRef}
      role="dialog"
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      tabIndex={-1}
      onPointerDownCapture={() => onFocus?.()}
      onKeyDown={(e) => {
        // Escape closes only from the frame or title bar, never from a player or search box.
        if (e.key === 'Escape' && (e.target === frameRef.current || e.target === titleRef.current)) {
          // Leave full size first; a second Escape closes.
          if (maximized && !minimized) setMaximized(false);
          else onClose();
        }
      }}
      style={{
        position: 'fixed',
        zIndex: showMax ? Math.max(zIndex, MAXIMIZED_Z) : zIndex,
        outline: 'none',
        ...box,
        display: 'flex',
        flexDirection: 'column',
        background: showMax ? 'rgb(4, 8, 12)' : 'rgba(4, 8, 12, 0.96)',
        border: `1px solid ${accent}66`,
        borderRadius: showMax ? 0 : 8,
        boxShadow: `0 0 30px ${accent}26, 0 12px 40px rgba(0,0,0,0.6)`,
        overflow: 'hidden',
        userSelect: interacting ? 'none' : undefined,
      }}
    >
      <div
        ref={titleRef}
        tabIndex={0}
        role="group"
        aria-roledescription="window title bar"
        aria-label={label ?? (typeof title === 'string' ? title : 'Window')}
        aria-describedby={hintId}
        onKeyDown={onTitleKey}
        className="focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2"
        onPointerDown={begin('move')}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => {
          if (minimized) {
            setMinimized(false);
            return;
          }
          setMaximized((m) => !m);
        }}
        style={{
          height: TITLE_BAR_H,
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 6px 0 10px',
          background: `linear-gradient(90deg, ${accent}22, rgba(0,0,0,0.2))`,
          borderBottom: `1px solid ${accent}40`,
          cursor: maximized ? 'default' : interacting ? 'grabbing' : 'grab',
          touchAction: 'none',
          userSelect: 'none',
          outlineColor: accent,
        }}
      >
        <div
          className="flex-1 min-w-0 truncate font-mono text-[12px] tracking-[0.12em] font-bold"
          style={{ color: accent }}
        >
          {minimized && minimizedTitle ? minimizedTitle : title}
        </div>
        <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
          {headerExtra}
          <button className={iconBtn} title={minimized ? 'Restore' : 'Minimize'} aria-label={minimized ? 'Restore window' : 'Minimize window'} onClick={() => setMinimized((m) => !m)}>
            {minimized ? <Copy size={12} /> : <Minus size={14} />}
          </button>
          {!minimized && (
          <button
            className={iconBtn}
            title={maximized ? 'Restore size' : 'Maximize'}
            aria-label={maximized ? 'Restore window size' : 'Maximize window'}
            onClick={() => {
              setMinimized(false);
              setMaximized((m) => !m);
            }}
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          )}
          <button className={`${iconBtn} hover:!bg-red-500/30 hover:!text-red-300`} title="Close" aria-label="Close window" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
      </div>
      <span id={hintId} className="sr-only">
        Arrow keys move the window, Shift and arrow keys resize it, Escape closes it.
      </span>
      <div style={{ flex: 1, minHeight: 0, display: minimized ? 'none' : 'flex', flexDirection: 'column', position: 'relative' }}>
        <WindowWidthContext.Provider value={maximized ? window.innerWidth : rect.w}>{children}</WindowWidthContext.Provider>
        {/* While dragging, stop videos/iframes from eating pointer events */}
        {interacting && <div style={{ position: 'absolute', inset: 0 }} />}
      </div>
      {!maximized &&
        !minimized &&
        (Object.keys(EDGE_STYLE) as Edge[]).map((edge) => (
          <div
            key={edge}
            onPointerDown={begin(edge)}
            onPointerMove={onPointerMove}
            onPointerUp={end}
            onPointerCancel={end}
            style={{ position: 'absolute', ...EDGE_STYLE[edge], cursor: EDGE_CURSORS[edge], touchAction: 'none', zIndex: 2 }}
          />
        ))}
      {!maximized && !minimized && (
        <div
          aria-hidden
          style={{
            position: 'absolute',
            right: 2,
            bottom: 2,
            width: 10,
            height: 10,
            borderRight: `2px solid ${accent}99`,
            borderBottom: `2px solid ${accent}99`,
            borderBottomRightRadius: 3,
            pointerEvents: 'none',
          }}
        />
      )}
    </div>,
    document.body,
  );
}

export default FloatingWindow;

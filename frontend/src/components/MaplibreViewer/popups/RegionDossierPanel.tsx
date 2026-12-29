'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  SplitSquareHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export type SatelliteArchive = 'sentinel-2-l2a' | 'landsat-c2-l2' | 'wayback' | 'naip';

export interface SatelliteQueryOptions {
  collection?: SatelliteArchive;
  date?: string;
  maxCloud?: number;
  radiusKm?: number;
  limit?: number;
}

export interface TileGrid {
  z: number;
  cols: number;
  rows: number;
  release_id: number;
  tiles: string[];
}

export interface Sentinel2Data {
  found: boolean;
  scene_id?: string | null;
  collection?: string;
  fullres_url?: string | null;
  thumbnail_url?: string | null;
  tile_grid?: TileGrid;
  platform?: string;
  resolution_m?: number;
  datetime?: string | null;
  cloud_cover?: number | null;
  fallback?: boolean;
  /** True while a live satellite archive search is still in flight. */
  searching?: boolean;
  message?: string;
  scenes?: Sentinel2Data[];
}

export interface RegionDossierPanelProps {
  sentinel2: Sentinel2Data;
  lat: number;
  lng: number;
  placeName?: string;
  onClose: () => void;
  onQueryImagery?: (lat: number, lng: number, opts: SatelliteQueryOptions) => void | Promise<void>;
}

const MIN_ARCHIVE_YEAR = 1982;

const ARCHIVE_TABS: Array<{
  id: SatelliteArchive;
  label: string;
  sub: string;
  tooltip: string;
  minYear: number;
}> = [
  {
    id: 'sentinel-2-l2a',
    label: 'RECENT',
    sub: 'S2 · 10M · 2015+',
    tooltip: 'Copernicus Sentinel-2 — 10m global imagery every 5 days (2015–present)',
    minYear: 2015,
  },
  {
    id: 'landsat-c2-l2',
    label: '44-YEAR',
    sub: 'LANDSAT · 1982+',
    tooltip: 'NASA/USGS Landsat 4–9 — 30m global archive back to August 1982',
    minYear: 1982,
  },
  {
    id: 'wayback',
    label: 'WAYBACK HD',
    sub: 'AERIAL · 2014+',
    tooltip: 'Esri World Imagery Wayback — 0.5m sub-meter snapshots (2014–present)',
    minYear: 2014,
  },
  {
    id: 'naip',
    label: 'US AERIAL',
    sub: 'NAIP · 0.6M',
    tooltip: 'USDA NAIP Aerial Photography — 0.6m building-level US imagery (2010–present)',
    minYear: 2010,
  },
];

const RADIUS_OPTIONS = [
  { label: '2 KM', value: 2 },
  { label: '8 KM', value: 8 },
  { label: '25 KM', value: 25 },
];

const CLOUD_OPTIONS = [
  { label: '≤30%', value: 30 },
  { label: '≤60%', value: 60 },
  { label: 'ANY', value: 100 },
];

function defaultRadiusForArchive(col: SatelliteArchive): number {
  if (col === 'wayback' || col === 'naip') return 2;
  if (col === 'landsat-c2-l2') return 25;
  return 8;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function currentUtcYear(): number {
  return new Date().getUTCFullYear();
}

function formatHumanDate(iso?: string | null, short = false): string {
  if (!iso) return 'Current View';
  const raw = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (Number.isNaN(dt.getTime())) return raw;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: short ? '2-digit' : 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function formatCoords(lat: number, lng: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}°${ns}, ${Math.abs(lng).toFixed(4)}°${ew}`;
}

function extractYear(iso?: string | null): number | null {
  if (!iso) return null;
  const y = Number(iso.slice(0, 4));
  return Number.isFinite(y) && y >= MIN_ARCHIVE_YEAR && y <= 2100 ? y : null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

async function renderSceneToBlob(scene: Sentinel2Data): Promise<Blob | null> {
  if (scene.tile_grid?.tiles?.length) {
    const { cols, rows, tiles } = scene.tile_grid;
    const tilePx = 256;
    const canvas = document.createElement('canvas');
    canvas.width = cols * tilePx;
    canvas.height = rows * tilePx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    try {
      const loaded = await Promise.all(
        tiles.map(
          (url) =>
            new Promise<HTMLImageElement>((resolve, reject) => {
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => resolve(img);
              img.onerror = () => reject(new Error('Tile failed to load'));
              img.src = url;
            }),
        ),
      );
      loaded.forEach((img, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        ctx.drawImage(img, c * tilePx, r * tilePx, tilePx, tilePx);
      });
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
    } catch {
      return null;
    }
  }
  const url = scene.fullres_url || scene.thumbnail_url;
  if (!url) return null;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    return await resp.blob();
  } catch {
    return null;
  }
}

interface SceneVisualProps {
  scene: Sentinel2Data;
  alt: string;
  fitMode: 'cover' | 'contain';
  onFrameReady?: (url: string) => void;
}

function SceneVisual({ scene, alt, fitMode, onFrameReady }: SceneVisualProps) {
  const displayUrl = scene.thumbnail_url || scene.fullres_url || '';
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [prevLoadedUrl, setPrevLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (displayUrl && img && img.complete && img.naturalWidth > 0) {
      setLoadedUrl(displayUrl);
      setPrevLoadedUrl(displayUrl);
      setFailedUrl(null);
      onFrameReady?.(displayUrl);
    }
  }, [displayUrl, onFrameReady]);

  if (scene.tile_grid?.tiles?.length) {
    const { cols, rows, tiles } = scene.tile_grid;
    const gridStyle: React.CSSProperties =
      fitMode === 'cover'
        ? {
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, 1fr)`,
            gridTemplateRows: `repeat(${rows}, 1fr)`,
            width: `max(100%, calc(100vh * ${cols} / ${rows}))`,
            aspectRatio: `${cols} / ${rows}`,
            flexShrink: 0,
            background: 'var(--background, #03060c)',
            lineHeight: 0,
          }
        : {
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, 1fr)`,
            gridTemplateRows: `repeat(${rows}, 1fr)`,
            maxWidth: '100%',
            maxHeight: '100%',
            height: '100%',
            aspectRatio: `${cols} / ${rows}`,
            flexShrink: 0,
            background: 'var(--background, #03060c)',
            lineHeight: 0,
          };
    return (
      <div
        data-testid="wayback-mosaic-wrapper"
        className="w-full h-full flex items-center justify-center overflow-hidden bg-[var(--background)]"
      >
        <div data-testid="wayback-mosaic-grid" style={gridStyle}>
          {tiles.map((tileUrl, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${tileUrl}_${i}`}
              src={tileUrl}
              crossOrigin="anonymous"
              alt={`${alt} tile ${i + 1}`}
              draggable={false}
              onLoad={() => {
                if (i === Math.floor(tiles.length / 2)) onFrameReady?.(tileUrl);
              }}
              className="w-full h-full object-fill block select-none"
            />
          ))}
        </div>
      </div>
    );
  }

  if (!displayUrl) return null;
  const loaded = loadedUrl === displayUrl;
  const failed = failedUrl === displayUrl;

  return (
    <div className="relative w-full h-full bg-[var(--background)]">
      {prevLoadedUrl && prevLoadedUrl !== displayUrl && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={prevLoadedUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="absolute inset-0 w-full h-full block select-none brightness-85"
          style={{ objectFit: fitMode }}
        />
      )}

      {failed ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
          <span className="font-mono text-xs uppercase tracking-[0.14em] text-amber-300 font-bold">
            Frame could not be loaded
          </span>
          <span className="sb-prose text-xs text-[var(--text-muted)]">
            Try another pass in the timeline below or open the full-resolution image directly.
          </span>
        </div>
      ) : (
        <>
          {!loaded && (
            <div className="sb-chip absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[5] inline-flex items-center gap-2.5 px-4 py-2 pointer-events-none">
              <span className="w-3.5 h-3.5 rounded-full border-2 border-cyan-500/25 border-t-cyan-400 animate-spin" />
              <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-primary)]">
                Rendering satellite frame…
              </span>
            </div>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={displayUrl}
            alt={alt}
            decoding="async"
            draggable={false}
            onLoad={() => {
              setLoadedUrl(displayUrl);
              setPrevLoadedUrl(displayUrl);
              setFailedUrl(null);
              onFrameReady?.(displayUrl);
            }}
            onError={() => setFailedUrl(displayUrl)}
            style={{
              objectFit: fitMode,
              opacity: loaded ? 1 : 0,
              transition: 'opacity 220ms ease-out',
            }}
            className="relative w-full h-full block select-none"
          />
        </>
      )}
    </div>
  );
}

export function RegionDossierPanel({
  sentinel2: s2,
  lat,
  lng,
  placeName,
  onClose,
  onQueryImagery,
}: RegionDossierPanelProps) {
  const maxYear = currentUtcYear();

  const { orderedScenes, defaultIndex } = useMemo(() => {
    const raw = s2.scenes?.length ? s2.scenes : [s2];
    const primary = raw[0];
    const decorated = raw.map((item, origIdx) => ({
      item,
      origIdx,
      ts: item.datetime ? Date.parse(item.datetime) : Number.NaN,
    }));
    // Present -> Past (newest first on the left, stepping backward in time to the right)
    decorated.sort((a, b) => {
      const aValid = Number.isFinite(a.ts);
      const bValid = Number.isFinite(b.ts);
      if (aValid && bValid && a.ts !== b.ts) return b.ts - a.ts;
      return a.origIdx - b.origIdx;
    });
    const sorted = decorated.map((d) => d.item);
    const matchIdx = sorted.findIndex((item) => item === primary);
    return {
      orderedScenes: sorted,
      defaultIndex: matchIdx >= 0 ? matchIdx : 0,
    };
  }, [s2]);

  const [idx, setIdx] = useState(defaultIndex);
  const [archive, setArchive] = useState<SatelliteArchive>(
    (s2.collection as SatelliteArchive) && ARCHIVE_TABS.some((t) => t.id === s2.collection)
      ? (s2.collection as SatelliteArchive)
      : 'sentinel-2-l2a',
  );
  const [dateInput, setDateInput] = useState('');
  const [radiusKm, setRadiusKm] = useState(8);
  const [maxCloud, setMaxCloud] = useState(30);
  const [compareBefore, setCompareBefore] = useState<Sentinel2Data | null>(null);
  const [compareSwapped, setCompareSwapped] = useState(false);
  const [comparePct, setComparePct] = useState(50);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeedMs, setPlaySpeedMs] = useState<1400 | 750>(1400);
  const [readyFrameKey, setReadyFrameKey] = useState<string>('');
  const [theaterMode, setTheaterMode] = useState(false);
  const [fitMode, setFitMode] = useState<'cover' | 'contain'>('cover');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [scrubYear, setScrubYear] = useState<number | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const activePassBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    backdropRef.current?.focus();
  }, []);

  useEffect(() => {
    setCompareBefore(null);
    setCompareSwapped(false);
    setDateInput('');
    setIsPlaying(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setScrubYear(null);
  }, [lat, lng]);

  const sceneKey = `${s2.collection || ''}|${s2.scene_id || ''}|${orderedScenes.length}`;
  useEffect(() => {
    setIdx(defaultIndex);
    setIsPlaying(false);
    if (s2.collection && ARCHIVE_TABS.some((t) => t.id === s2.collection)) {
      setArchive(s2.collection as SatelliteArchive);
    }
  }, [sceneKey, s2.collection, defaultIndex]);

  const safeIdx = Math.min(idx, Math.max(0, orderedScenes.length - 1));
  const scene = orderedScenes[safeIdx] || s2;
  const imgUrl = scene.fullres_url || scene.thumbnail_url || undefined;
  const hasMultiple = orderedScenes.length > 1;
  const canQuery = typeof onQueryImagery === 'function';

  useEffect(() => {
    activePassBtnRef.current?.scrollIntoView?.({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [safeIdx, sceneKey]);

  useEffect(() => {
    if (!hasMultiple || typeof window === 'undefined') return;
    const nextScene = orderedScenes[(safeIdx + 1) % orderedScenes.length];
    const nextUrl = nextScene?.thumbnail_url || nextScene?.fullres_url;
    if (nextUrl && !nextScene?.tile_grid) {
      const pre = new window.Image();
      pre.src = nextUrl;
    }
  }, [safeIdx, orderedScenes, hasMultiple]);

  const activeFrameKey = `${scene.scene_id || ''}|${scene.thumbnail_url || scene.fullres_url || ''}`;
  const isActiveFrameReady = readyFrameKey === activeFrameKey;
  useEffect(() => {
    if (!isPlaying || !hasMultiple || s2.searching) return;
    const delayMs = isActiveFrameReady ? playSpeedMs : 4000;
    const timer = window.setTimeout(() => {
      setIdx((prev) => (prev + 1) % orderedScenes.length);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [isPlaying, hasMultiple, orderedScenes.length, playSpeedMs, s2.searching, isActiveFrameReady, activeFrameKey]);

  const handleMainFrameReady = useCallback(() => {
    setReadyFrameKey(activeFrameKey);
  }, [activeFrameKey]);

  const activeYear = scrubYear ?? extractYear(scene.datetime) ?? maxYear;

  const runQuery = useCallback(
    (next: Partial<SatelliteQueryOptions> & { clearDate?: boolean; userPickedArchive?: boolean }) => {
      if (!onQueryImagery) return;
      setIsPlaying(false);
      let nextCol = next.collection ?? archive;
      let nextDate = next.clearDate ? '' : (next.date ?? dateInput);
      let nextRadius = next.radiusKm ?? radiusKm;
      const nextCloud = next.maxCloud ?? maxCloud;

      if (next.userPickedArchive) {
        if (
          (nextCol === 'sentinel-2-l2a' && nextDate && nextDate < '2015-06-27') ||
          (nextCol === 'wayback' && nextDate && nextDate < '2014-02-20') ||
          (nextCol === 'naip' && nextDate && nextDate < '2010-01-01')
        ) {
          nextDate = '';
        }
        if (next.radiusKm === undefined && !compareBefore) {
          nextRadius = defaultRadiusForArchive(nextCol);
        }
      } else {
        if (nextCol === 'sentinel-2-l2a' && nextDate && nextDate < '2015-06-27') {
          nextCol = 'landsat-c2-l2';
        } else if (nextCol === 'wayback' && nextDate && nextDate < '2014-02-20') {
          nextCol = 'landsat-c2-l2';
        } else if (nextCol === 'naip' && nextDate && nextDate < '2010-01-01') {
          nextCol = 'landsat-c2-l2';
        }
      }

      setArchive(nextCol);
      setDateInput(nextDate);
      setRadiusKm(nextRadius);
      setMaxCloud(nextCloud);
      setScrubYear(null);

      void onQueryImagery(lat, lng, {
        collection: nextCol,
        date: nextDate || undefined,
        radiusKm: nextRadius,
        maxCloud: nextCloud,
        limit: 12,
      });
    },
    [archive, compareBefore, dateInput, lat, lng, maxCloud, onQueryImagery, radiusKm],
  );

  const jumpToYear = useCallback(
    (year: number) => {
      if (year >= maxYear) {
        runQuery({ clearDate: true });
        return;
      }
      runQuery({ date: `${year}-07-01` });
    },
    [maxYear, runQuery],
  );

  const adjustZoom = useCallback((delta: number) => {
    setZoom((z) => {
      const next = clamp(Math.round((z + delta) * 10) / 10, 1, 5);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (compareBefore) return;
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 0.35 : -0.35);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [adjustZoom, compareBefore]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (compareBefore || zoom <= 1 || e.button !== 0) return;
    setIsPanning(true);
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore in jsdom */
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    const rect = stageRef.current?.getBoundingClientRect();
    const maxPanX = Math.max(240, ((rect?.width || 1280) * (zoom - 1)) / 2);
    const maxPanY = Math.max(180, ((rect?.height || 720) * (zoom - 1)) / 2);
    setPan({
      x: clamp(panStartRef.current.panX + dx, -maxPanX, maxPanX),
      y: clamp(panStartRef.current.panY + dy, -maxPanY, maxPanY),
    });
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    setIsPanning(false);
    panStartRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
  };

  const handleSwapCompare = () => {
    if (!compareBefore) return;
    setCompareSwapped((s) => !s);
  };

  const leftCompareScene = compareBefore ? (compareSwapped ? scene : compareBefore) : null;
  const rightCompareScene = compareBefore ? (compareSwapped ? compareBefore : scene) : null;

  const timelineYears = useMemo(() => {
    const marks = [2020, 2015, 2010, 2005, 2000, 1995, 1990, 1985];
    return marks.filter((y) => y < maxYear);
  }, [maxYear]);

  const yearSpan = Math.max(1, maxYear - MIN_ARCHIVE_YEAR);
  // Left (0%) = Present (maxYear), Right (100%) = Past (1982)
  const pctForYear = (y: number) => clamp(((maxYear - y) / yearSpan) * 100, 0, 100);
  const yearFromOffset = (offset: number) => clamp(maxYear - offset, MIN_ARCHIVE_YEAR, maxYear);

  const humanDate = formatHumanDate(scene.datetime);
  const activeArchiveMeta = ARCHIVE_TABS.find((t) => t.id === archive) || ARCHIVE_TABS[0];
  const cleanPlaceName =
    placeName &&
    placeName.trim().toLowerCase() !== 'selected coordinates' &&
    !/^\s*-?\d+\.\d+,\s*-?\d+\.\d+\s*$/.test(placeName)
      ? placeName
      : null;

  const modalContent = (
    <div
      ref={backdropRef}
      className="sb-tm-root hud-zone bg-[var(--background)] text-[var(--text-primary)] overflow-hidden outline-none"
      style={{ position: 'fixed', inset: 0, zIndex: 10050 }}
      role="dialog"
      aria-modal="true"
      aria-label="Satellite Time Machine"
      tabIndex={-1}
      onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (e.key === 'Escape') {
          if (compareBefore) {
            setCompareBefore(null);
            setCompareSwapped(false);
          } else if (theaterMode) {
            setTheaterMode(false);
          } else {
            onClose();
          }
          return;
        }
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (hasMultiple && e.key === 'ArrowLeft' && safeIdx > 0) {
          setIsPlaying(false);
          setIdx(safeIdx - 1);
        } else if (hasMultiple && e.key === 'ArrowRight' && safeIdx < orderedScenes.length - 1) {
          setIsPlaying(false);
          setIdx(safeIdx + 1);
        } else if (hasMultiple && e.key === ' ') {
          e.preventDefault();
          setIsPlaying((p) => !p);
        } else if (e.key === '+' || e.key === '=') {
          adjustZoom(0.4);
        } else if (e.key === '-') {
          adjustZoom(-0.4);
        } else if (e.key === '0') {
          resetView();
        } else if (e.key === 'h' || e.key === 'H') {
          setTheaterMode((m) => !m);
        }
      }}
    >
      <style>{`
        .sb-tm-strip {
          scrollbar-width: none;
          -ms-overflow-style: none;
        }
        .sb-tm-strip::-webkit-scrollbar {
          display: none;
        }
        .sb-tm-root button:focus-visible,
        .sb-tm-root a:focus-visible,
        .sb-tm-root input:focus-visible {
          outline: 2px solid var(--sb-accent, #45d8ff);
          outline-offset: 2px;
        }
        .sb-tm-range {
          -webkit-appearance: none;
          appearance: none;
          background: transparent;
          cursor: pointer;
        }
        .sb-tm-range::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 10px;
          height: 18px;
          border-radius: 2px;
          background: var(--sb-accent, #45d8ff);
          border: 1px solid rgba(var(--sb-bg-rgb, 3, 6, 12), 0.9);
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.7);
        }
        .sb-tm-range::-moz-range-thumb {
          width: 10px;
          height: 18px;
          border-radius: 2px;
          background: var(--sb-accent, #45d8ff);
          border: 1px solid rgba(var(--sb-bg-rgb, 3, 6, 12), 0.9);
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.7);
        }
        .sb-tm-dock::after {
          content: '';
          position: absolute;
          left: 18px;
          right: 18px;
          bottom: -1px;
          height: 1px;
          background: linear-gradient(90deg, transparent, rgba(var(--sb-accent-rgb, 69, 216, 255), 0.7), transparent);
          pointer-events: none;
        }
        @media (max-width: 1320px) {
          .sb-tm-header-bar { padding: 6px 10px !important; gap: 8px !important; }
          .sb-tm-dock { padding: 8px 12px !important; gap: 6px !important; }
          .sb-tm-dock-row1 { gap: 8px !important; }
          .sb-tm-tab-sub, .sb-tm-date-label-text { display: none !important; }
          .sb-tm-date-hero { font-size: 14px !important; }
        }
        @media (max-width: 768px) {
          .sb-tm-tick-minor { display: none !important; }
          .sb-tm-header-wrap { top: 8px !important; left: 8px !important; right: 8px !important; }
          .sb-tm-dock { left: 8px !important; right: 8px !important; bottom: 8px !important; padding: 8px 10px !important; }
          .sb-tm-compare-hint { display: none !important; }
        }
      `}</style>

      {/* FULL-VIEWPORT HERO SATELLITE STAGE */}
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
        onDoubleClick={() => {
          if (compareBefore) return;
          if (zoom > 1.05) resetView();
          else setZoom(2.2);
        }}
        className="absolute inset-0 overflow-hidden bg-[var(--background)]"
        style={{
          touchAction: compareBefore || zoom > 1 ? 'none' : 'auto',
          cursor: compareBefore ? 'ew-resize' : zoom > 1 ? (isPanning ? 'grabbing' : 'grab') : 'default',
        }}
      >
        {s2.searching ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--background)]">
            <div className="w-6 h-6 rounded-full border-2 border-cyan-500/25 border-t-cyan-400 animate-spin" />
            <div className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-cyan-300">
              Querying {activeArchiveMeta.label} Archive…
            </div>
            <div className="font-mono text-[11px] text-[var(--text-muted)]">
              {formatCoords(lat, lng)}
            </div>
          </div>
        ) : s2.found && (imgUrl || scene.tile_grid) ? (
          leftCompareScene && rightCompareScene ? (
            /* FULL-SCREEN SPLIT COMPARE */
            <div className="absolute inset-0 select-none">
              <div className="absolute inset-0">
                <SceneVisual
                  scene={rightCompareScene}
                  alt={`Right view ${formatHumanDate(rightCompareScene.datetime)}`}
                  fitMode={fitMode}
                />
              </div>
              <div
                className="absolute inset-0"
                style={{ clipPath: `inset(0 ${100 - comparePct}% 0 0)` }}
              >
                <SceneVisual
                  scene={leftCompareScene}
                  alt={`Left view ${formatHumanDate(leftCompareScene.datetime)}`}
                  fitMode={fitMode}
                />
              </div>
              {/* Crisp hairline vertical divider + native instrument drag handle */}
              <div
                className="absolute top-0 bottom-0 w-[2px] pointer-events-none z-[8]"
                style={{
                  left: `${comparePct}%`,
                  background: 'var(--sb-accent, #45d8ff)',
                  boxShadow: '0 0 10px rgba(0, 0, 0, 0.85)',
                }}
              >
                <div
                  className="sb-chip absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-cyan-300 border-cyan-400/70"
                  style={{ borderRadius: 8 }}
                >
                  <ArrowLeftRight size={16} aria-hidden="true" />
                </div>
              </div>
              <input
                type="range"
                aria-label="Compare before and after satellite imagery"
                min={0}
                max={100}
                value={comparePct}
                onChange={(e) => setComparePct(Number(e.target.value))}
                className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-[9]"
                style={{ touchAction: 'none' }}
              />
            </div>
          ) : (
            <div
              className="absolute inset-0"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: 'center center',
                transition: isPanning ? 'none' : 'transform 140ms ease-out',
              }}
            >
              <SceneVisual
                scene={scene}
                alt={`${scene.platform || 'Satellite'} view from ${humanDate}`}
                fitMode={fitMode}
                onFrameReady={handleMainFrameReady}
              />
            </div>
          )
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="font-mono text-xs uppercase tracking-[0.16em] font-bold text-[var(--text-primary)]">
              No imagery found for this window
            </div>
            <div className="sb-prose text-xs text-[var(--text-muted)] max-w-md">
              Select another archive above (44-Year Landsat or Wayback HD) or switch Sky filter to ANY.
            </div>
            {canQuery && (
              <button
                type="button"
                onClick={() => runQuery({ maxCloud: 100 })}
                className="sb-chip mt-1 px-4 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-cyan-300"
              >
                Show All Skies
              </button>
            )}
          </div>
        )}

        {/* Minimal edge scrims for instrument legibility over bright clouds */}
        {!theaterMode && (
          <>
            <div
              className="absolute top-0 left-0 right-0 h-20 pointer-events-none z-10"
              style={{ background: 'linear-gradient(180deg, rgba(3,6,12,0.58) 0%, rgba(3,6,12,0) 100%)' }}
            />
            <div
              className="absolute bottom-0 left-0 right-0 h-36 pointer-events-none z-10"
              style={{ background: 'linear-gradient(0deg, rgba(3,6,12,0.68) 0%, rgba(3,6,12,0) 100%)' }}
            />
          </>
        )}
      </div>

      {/* THEATER MODE FLOATING RETURN CONTROLS */}
      {theaterMode && (
        <div className="absolute top-4 right-4 z-30 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTheaterMode(false)}
            className="sb-chip px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--text-primary)] hover:text-cyan-300 inline-flex items-center gap-1.5"
          >
            <Eye size={13} aria-hidden="true" />
            Show Controls
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Satellite Time Machine"
            className="sb-icon-btn border w-9 h-9 inline-flex items-center justify-center text-red-400 hover:text-red-300"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* NATIVE SHADOWBROKER TOP INSTRUMENT BAR */}
      {!theaterMode && (
        <header
          className="sb-tm-header-wrap flex flex-col gap-2 pointer-events-none"
          style={{ position: 'absolute', top: 12, left: 16, right: 16, zIndex: 25 }}
        >
          <div className="sb-panel sb-tm-header-bar px-3.5 py-2 flex flex-wrap items-center justify-between gap-3 pointer-events-auto">
            {/* Left: Native ShadowBroker .sb-title + mono coordinates */}
            <div className="flex items-center gap-3 min-w-0">
              <div className="min-w-0">
                <div className="sb-title text-cyan-300 truncate max-w-[260px]">
                  {cleanPlaceName ? cleanPlaceName : 'Satellite Time Machine'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      void navigator.clipboard?.writeText(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
                      setCopiedCoords(true);
                      window.setTimeout(() => setCopiedCoords(false), 1400);
                    } catch {
                      /* clipboard unavailable */
                    }
                  }}
                  title="Click to copy exact coordinates"
                  className="bg-transparent border-0 p-0 font-mono text-[10.5px] tracking-[0.08em] text-[var(--text-muted)] hover:text-cyan-300 transition-colors"
                >
                  {copiedCoords ? 'COORDINATES COPIED' : `${formatCoords(lat, lng)} · PRESENT → 1982`}
                </button>
              </div>
            </div>

            {/* Center: Native ShadowBroker .sb-seg Segmented Archive Switcher */}
            {canQuery && (
              <div
                role="tablist"
                aria-label="Satellite imagery archives"
                className="sb-seg !m-0 flex flex-wrap items-center gap-1"
              >
                {ARCHIVE_TABS.map((tab) => {
                  const active = archive === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      title={tab.tooltip}
                      onClick={() => runQuery({ collection: tab.id, userPickedArchive: true })}
                      className={`sb-seg-btn !h-auto px-2.5 py-1 flex flex-col items-start text-left transition-colors ${
                        active
                          ? 'is-active text-cyan-200'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="font-mono text-[10.5px] font-bold tracking-[0.12em] leading-tight">
                        {tab.label}
                      </span>
                      <span className="sb-tm-tab-sub font-mono text-[9px] tracking-[0.06em] opacity-75 leading-tight">
                        {tab.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Right: Native ShadowBroker .sb-chip & .sb-icon-btn Action Row */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {s2.found && (imgUrl || scene.tile_grid) && (
                <>
                  {compareBefore ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCompareBefore(null);
                        setCompareSwapped(false);
                      }}
                      className="sb-chip px-2.5 py-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] text-amber-300 border-amber-500/50 bg-amber-500/10 inline-flex items-center gap-1.5"
                    >
                      <X size={12} aria-hidden="true" />
                      Exit Compare
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        resetView();
                        setCompareBefore(scene);
                        setCompareSwapped(false);
                        setComparePct(50);
                      }}
                      title="Pin this pass as LEFT and pick another date below to compare"
                      className="sb-chip px-2.5 py-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] text-[var(--text-primary)] hover:text-cyan-300 inline-flex items-center gap-1.5"
                    >
                      <SplitSquareHorizontal size={12} aria-hidden="true" />
                      Compare
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={savingState === 'saving'}
                    onClick={async () => {
                      setSavingState('saving');
                      const fname = `satellite_${scene.collection || 'sentinel2'}_${lat.toFixed(4)}_${lng.toFixed(4)}_${scene.datetime?.slice(0, 10) || 'unknown'}.png`;
                      const blob = await renderSceneToBlob(scene);
                      if (blob) {
                        const objUrl = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = objUrl;
                        a.download = fname;
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        window.setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
                        setSavingState('saved');
                        window.setTimeout(() => setSavingState('idle'), 1600);
                      } else if (imgUrl) {
                        window.open(imgUrl, '_blank', 'noopener,noreferrer');
                        setSavingState('idle');
                      } else {
                        setSavingState('idle');
                      }
                    }}
                    title={scene.tile_grid ? 'Download stitched widescreen mosaic (PNG)' : 'Download high-resolution PNG'}
                    className={`sb-chip px-2.5 py-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] inline-flex items-center gap-1.5 ${
                      savingState === 'saved'
                        ? 'text-emerald-400 border-emerald-400/50'
                        : 'text-[var(--text-primary)] hover:text-cyan-300'
                    }`}
                  >
                    {savingState === 'saved' ? (
                      <Check size={12} aria-hidden="true" />
                    ) : (
                      <Download size={12} aria-hidden="true" />
                    )}
                    {savingState === 'saving'
                      ? 'Saving…'
                      : savingState === 'saved'
                        ? 'Saved'
                        : scene.tile_grid
                          ? 'Save Mosaic'
                          : 'Save'}
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const blob = await renderSceneToBlob(scene);
                        if (blob && typeof ClipboardItem !== 'undefined') {
                          await navigator.clipboard.write([
                            new ClipboardItem({ [blob.type || 'image/png']: blob }),
                          ]);
                        } else if (imgUrl) {
                          await navigator.clipboard.writeText(imgUrl);
                        }
                        setCopiedNotice(true);
                        window.setTimeout(() => setCopiedNotice(false), 1500);
                      } catch {
                        if (imgUrl) {
                          try {
                            await navigator.clipboard.writeText(imgUrl);
                            setCopiedNotice(true);
                            window.setTimeout(() => setCopiedNotice(false), 1500);
                          } catch {
                            /* clipboard denied */
                          }
                        }
                      }
                    }}
                    aria-label="Copy satellite image"
                    title="Copy image to clipboard"
                    className={`sb-chip px-2.5 py-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] inline-flex items-center gap-1.5 ${
                      copiedNotice
                        ? 'text-emerald-400 border-emerald-400/50'
                        : 'text-[var(--text-primary)] hover:text-cyan-300'
                    }`}
                  >
                    {copiedNotice ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                    {copiedNotice ? 'Copied' : 'Copy'}
                  </button>

                  {imgUrl && !scene.tile_grid && (
                    <a
                      href={imgUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open full resolution image in new tab"
                      title="Open full-resolution image in new tab"
                      className="sb-icon-btn border w-8 h-8 inline-flex items-center justify-center text-[var(--text-primary)] hover:text-cyan-300"
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => setTheaterMode(true)}
                aria-label="Hide controls (Theater mode)"
                title="Hide HUD controls (H)"
                className="sb-icon-btn border w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] hover:text-cyan-300"
              >
                <EyeOff size={13} aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close Satellite Time Machine"
                title="Close (Esc)"
                className="sb-icon-btn border w-8 h-8 inline-flex items-center justify-center text-red-400 hover:text-red-300"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Compare Bar OR Auto-Route Status Strip */}
          {leftCompareScene && rightCompareScene ? (
            <div className="sb-panel self-center px-3.5 py-1.5 inline-flex flex-wrap items-center gap-3 font-mono text-[11px] pointer-events-auto border-amber-500/40">
              <span className="text-amber-300 font-bold">
                Left · {formatHumanDate(leftCompareScene.datetime)} ({leftCompareScene.platform || 'Pinned'})
              </span>
              <button
                type="button"
                onClick={handleSwapCompare}
                title="Swap left and right images"
                className="sb-chip px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--text-primary)] hover:text-cyan-300 inline-flex items-center gap-1"
              >
                <ArrowLeftRight size={11} aria-hidden="true" />
                Swap
              </button>
              <span className="text-cyan-300 font-bold">
                Right · {formatHumanDate(rightCompareScene.datetime)} ({rightCompareScene.platform || 'Current'})
              </span>
              <span className="sb-tm-compare-hint text-[var(--text-muted)] text-[10px]">
                DRAG DIVIDER TO COMPARE · SELECT SECOND DATE BELOW
              </span>
            </div>
          ) : s2.message ? (
            <div className="sb-panel self-center px-3.5 py-1.5 inline-flex items-center gap-3 font-mono text-[11px] text-amber-300 pointer-events-auto border-amber-500/35">
              <span>{s2.message}</span>
              {canQuery && s2.fallback && maxCloud < 100 && (
                <button
                  type="button"
                  onClick={() => runQuery({ maxCloud: 100 })}
                  className="sb-chip px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-cyan-300"
                >
                  Show All Skies
                </button>
              )}
            </div>
          ) : null}
        </header>
      )}

      {/* NATIVE SHADOWBROKER RIGHT-SIDE ZOOM INSTRUMENT STRIP */}
      {!theaterMode && !compareBefore && s2.found && (imgUrl || scene.tile_grid) && (
        <div
          className="sb-panel p-1 flex flex-col items-center gap-1"
          style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', zIndex: 25 }}
        >
          <button
            type="button"
            onClick={() => adjustZoom(0.5)}
            aria-label="Zoom in"
            title="Zoom in (+)"
            className="sb-icon-btn border w-8 h-8 flex items-center justify-center text-[var(--text-primary)] hover:text-cyan-300"
          >
            <ZoomIn size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="Reset zoom (0)"
            className={`w-9 py-0.5 bg-transparent border-0 font-mono text-[10px] font-bold ${
              zoom > 1 ? 'text-cyan-300' : 'text-[var(--text-muted)]'
            }`}
          >
            {zoom.toFixed(1)}×
          </button>
          <button
            type="button"
            onClick={() => adjustZoom(-0.5)}
            disabled={zoom <= 1}
            aria-label="Zoom out"
            title="Zoom out (-)"
            className="sb-icon-btn border w-8 h-8 flex items-center justify-center text-[var(--text-primary)] hover:text-cyan-300 disabled:opacity-35"
          >
            <ZoomOut size={14} aria-hidden="true" />
          </button>
          {zoom > 1 && (
            <button
              type="button"
              onClick={resetView}
              aria-label="Reset pan and zoom"
              title="Reset view"
              className="sb-icon-btn border w-8 h-7 flex items-center justify-center text-cyan-300"
            >
              <RotateCcw size={12} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setFitMode((m) => (m === 'cover' ? 'contain' : 'cover'))}
            title={fitMode === 'cover' ? 'Switch to full-frame fit' : 'Fill entire screen'}
            className="sb-icon-btn border w-8 py-1 font-mono text-[9.5px] font-bold tracking-[0.08em] text-[var(--text-muted)] hover:text-cyan-300"
          >
            {fitMode === 'cover' ? 'FIT' : 'FILL'}
          </button>
        </div>
      )}

      {/* NATIVE SHADOWBROKER BOTTOM TIMELINE DOCK (.sb-panel + signature statusbar hairline) */}
      {!theaterMode && (
        <section
          className="sb-panel sb-tm-dock px-4 py-2.5 flex flex-col gap-2"
          style={{ position: 'absolute', left: 16, right: 16, bottom: 12, zIndex: 25 }}
          aria-label="Time travel timeline controls"
        >
          {/* ROW 1: Playback + Active Date Readout + Segmented Area / Sky / Date Jump */}
          <div className="sb-tm-dock-row1 flex flex-wrap items-center justify-between gap-3">
            {/* Left: Native instrument Play/Pause + Readout */}
            <div className="flex items-center gap-2.5 flex-wrap">
              {hasMultiple && (
                <div className="sb-seg !m-0 flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    aria-label={isPlaying ? 'Pause time-lapse' : 'Play time-lapse'}
                    title="Play / Pause time-lapse (Space)"
                    className={`sb-seg-btn px-2.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] inline-flex items-center gap-1.5 ${
                      isPlaying
                        ? 'is-active text-cyan-200'
                        : 'text-[var(--text-primary)] hover:text-cyan-300'
                    }`}
                  >
                    {isPlaying ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlaySpeedMs((s) => (s === 1400 ? 750 : 1400))}
                    title="Toggle time-lapse speed"
                    className="sb-seg-btn px-2 font-mono text-[10px] font-bold text-[var(--text-muted)] hover:text-cyan-300"
                  >
                    {playSpeedMs === 1400 ? '1×' : '2×'}
                  </button>
                </div>
              )}

              <div className="flex items-baseline gap-2.5 flex-wrap font-mono">
                <span className="sb-tm-date-hero text-[16px] font-bold tracking-[0.04em] text-[var(--text-heading)]">
                  {humanDate}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {scene.platform || activeArchiveMeta.label}
                  {typeof scene.resolution_m === 'number' ? ` · ${scene.resolution_m}m` : ''}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">·</span>
                <span className="text-[11px] text-[var(--text-primary)]">
                  {scene.cloud_cover != null
                    ? `${scene.cloud_cover.toFixed(0)}% cloud`
                    : scene.fallback
                      ? 'Fallback imagery'
                      : scene.collection === 'wayback' || scene.collection === 'naip'
                        ? 'Clear aerial'
                        : 'Cloud unknown'}
                </span>
                {hasMultiple && (
                  <>
                    <span className="text-[11px] text-[var(--text-muted)]">·</span>
                    <span className="text-[11px] font-bold text-cyan-400">
                      Pass {safeIdx + 1} of {orderedScenes.length}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Right: Native .sb-seg Controls for Area, Sky & Calendar Date Jump */}
            {canQuery && (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center gap-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-muted)]">
                    AREA
                  </span>
                  <div className="sb-seg !m-0 flex items-center gap-0.5">
                    {RADIUS_OPTIONS.map((opt) => {
                      const active = radiusKm === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => runQuery({ radiusKm: opt.value })}
                          className={`sb-seg-btn !h-6 px-2 font-mono text-[10px] tracking-[0.08em] ${
                            active
                              ? 'is-active text-cyan-200 font-bold'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {(archive === 'sentinel-2-l2a' || archive === 'landsat-c2-l2') && (
                  <div className="inline-flex items-center gap-1.5">
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-muted)]">
                      CLOUD
                    </span>
                    <div className="sb-seg !m-0 flex items-center gap-0.5">
                      {CLOUD_OPTIONS.map((opt) => {
                        const active = maxCloud === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => runQuery({ maxCloud: opt.value })}
                            className={`sb-seg-btn !h-6 px-2 font-mono text-[10px] tracking-[0.08em] ${
                              active
                                ? 'is-active text-cyan-200 font-bold'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (dateInput) runQuery({ date: dateInput });
                    else runQuery({ clearDate: true });
                  }}
                  className="inline-flex items-center gap-1.5"
                >
                  <label
                    htmlFor="sb-sat-date"
                    className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-muted)]"
                  >
                    <Calendar size={12} aria-hidden="true" />
                    <span className="sb-tm-date-label-text">DATE</span>
                  </label>
                  <input
                    id="sb-sat-date"
                    type="date"
                    min="1982-08-22"
                    max={todayIso()}
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    className="terminal-input border px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
                    style={{ colorScheme: 'dark' }}
                  />
                  <button
                    type="submit"
                    className="sb-chip px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-cyan-300"
                  >
                    Go
                  </button>
                </form>
              </div>
            )}
          </div>

          {/* ROW 2: PRECISION 44-YEAR INSTRUMENT TIMELINE SCRUBBER (PRESENT ON LEFT -> 1982 ON RIGHT) */}
          {canQuery && (
            <div className="flex flex-col gap-1">
              <div className="relative h-6 flex items-center">
                {/* Recessed matte instrument track */}
                <div
                  className="absolute left-0 right-0 h-[3px] pointer-events-none"
                  style={{ background: 'rgba(var(--sb-line-rgb, 64, 160, 255), 0.24)' }}
                >
                  {/* Active single-accent progress bar (Present -> selected past year) */}
                  <div
                    className="absolute top-0 bottom-0 left-0"
                    style={{
                      width: `${pctForYear(clamp(activeYear, MIN_ARCHIVE_YEAR, maxYear))}%`,
                      background: 'var(--sb-accent, #45d8ff)',
                      opacity: 0.72,
                    }}
                  />
                  {/* Subtle vertical tick at 2015 Sentinel-2 launch boundary */}
                  <div
                    title="2015 — Sentinel-2 high-res era boundary"
                    className="absolute top-[-3px] bottom-[-3px] w-[1px]"
                    style={{
                      left: `${pctForYear(2015)}%`,
                      background: 'rgba(var(--sb-accent-rgb, 69, 216, 255), 0.55)',
                    }}
                  />
                </div>

                {/* Live year readout while dragging */}
                {scrubYear !== null && (
                  <div
                    className="sb-chip absolute bottom-6 -translate-x-1/2 px-2 py-0.5 font-mono text-[10.5px] font-bold text-cyan-200 pointer-events-none whitespace-nowrap"
                    style={{ left: `${pctForYear(scrubYear)}%` }}
                  >
                    {scrubYear >= maxYear ? 'LATEST' : scrubYear}
                  </div>
                )}

                <input
                  type="range"
                  className="sb-tm-range relative w-full h-6 m-0 z-[2]"
                  aria-label="Time travel year scrubber (present back to 1982)"
                  aria-valuetext={activeYear >= maxYear ? 'Latest (Present)' : String(activeYear)}
                  min={0}
                  max={yearSpan}
                  value={clamp(maxYear - activeYear, 0, yearSpan)}
                  onChange={(e) => setScrubYear(yearFromOffset(Number(e.target.value)))}
                  onMouseUp={(e) => jumpToYear(yearFromOffset(Number(e.currentTarget.value)))}
                  onTouchEnd={(e) => jumpToYear(yearFromOffset(Number(e.currentTarget.value)))}
                  onKeyUp={(e) => {
                    if (
                      e.key === 'ArrowLeft' ||
                      e.key === 'ArrowRight' ||
                      e.key === 'Home' ||
                      e.key === 'End' ||
                      e.key === 'Enter'
                    ) {
                      jumpToYear(yearFromOffset(Number(e.currentTarget.value)));
                    }
                  }}
                />
              </div>

              {/* Pixel-aligned linear decade markers: LATEST (Present) on left -> 1982 on right */}
              <div className="relative h-5 w-full font-mono">
                <button
                  type="button"
                  onClick={() => runQuery({ clearDate: true })}
                  className={`absolute left-0 top-0 px-2 text-[10px] font-bold uppercase tracking-[0.1em] border ${
                    !dateInput
                      ? 'text-cyan-200 border-cyan-500/50 bg-cyan-500/15'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border-[var(--border-primary)] bg-transparent'
                  }`}
                >
                  Latest
                </button>
                {timelineYears.map((yr) => {
                  const isNear = Math.abs(activeYear - yr) <= 1;
                  const isMinor = yr % 10 !== 0;
                  return (
                    <button
                      key={yr}
                      type="button"
                      className={`${isMinor ? 'sb-tm-tick-minor ' : ''}absolute top-0 -translate-x-1/2 px-1.5 text-[10px] tracking-[0.08em] border ${
                        isNear
                          ? 'text-cyan-200 font-bold border-cyan-500/45 bg-cyan-500/12'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border-transparent bg-transparent'
                      }`}
                      style={{ left: `${pctForYear(yr)}%` }}
                      onClick={() => jumpToYear(yr)}
                    >
                      {yr}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => jumpToYear(1982)}
                  className={`absolute right-0 top-0 px-1 text-[10px] tracking-[0.08em] bg-transparent border-0 ${
                    activeYear <= 1984 ? 'text-cyan-300 font-bold' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  1982
                </button>
              </div>
            </div>
          )}

          {/* ROW 3: PASS FILMSTRIP (PRESENT ON LEFT -> PAST ON RIGHT, ZERO WHITE SCROLLBAR) */}
          {hasMultiple && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (safeIdx > 0) {
                    setIsPlaying(false);
                    setIdx(safeIdx - 1);
                  }
                }}
                disabled={safeIdx === 0}
                aria-label="Newer pass"
                title="Newer pass (←)"
                className="sb-icon-btn border w-7 h-7 shrink-0 flex items-center justify-center text-[var(--text-primary)] hover:text-cyan-300 disabled:opacity-30"
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>

              <div ref={stripRef} className="sb-tm-strip flex-1 flex items-center gap-1.5 overflow-x-auto py-0.5">
                {orderedScenes.map((item, i) => {
                  const active = i === safeIdx;
                  const shortLabel = formatHumanDate(item.datetime, true);
                  const isoLabel = item.datetime?.slice(0, 10) || `#${i + 1}`;
                  return (
                    <button
                      key={`${item.scene_id || isoLabel}_${i}`}
                      ref={active ? activePassBtnRef : undefined}
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setIdx(i);
                      }}
                      title={`${formatHumanDate(item.datetime)} (${isoLabel})${item.cloud_cover != null ? ` · ${item.cloud_cover.toFixed(0)}% cloud` : ''}`}
                      className={`shrink-0 px-2.5 py-1 font-mono text-[10.5px] tracking-[0.06em] border whitespace-nowrap transition-colors ${
                        active
                          ? 'border-cyan-400/70 bg-cyan-500/15 text-cyan-100 font-bold'
                          : 'border-[var(--border-primary)] bg-[rgba(var(--sb-bg-rgb),0.45)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-cyan-500/40'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (safeIdx < orderedScenes.length - 1) {
                    setIsPlaying(false);
                    setIdx(safeIdx + 1);
                  }
                }}
                disabled={safeIdx === orderedScenes.length - 1}
                aria-label="Older pass"
                title="Older pass (→)"
                className="sb-icon-btn border w-7 h-7 shrink-0 flex items-center justify-center text-[var(--text-primary)] hover:text-cyan-300 disabled:opacity-30"
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}

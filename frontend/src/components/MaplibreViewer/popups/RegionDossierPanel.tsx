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
  Globe,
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
    label: 'Recent Satellite',
    sub: '10m · 2015–Now',
    tooltip: 'Copernicus Sentinel-2 — sharp global updates every 5 days (2015–present)',
    minYear: 2015,
  },
  {
    id: 'landsat-c2-l2',
    label: '44-Year History',
    sub: '30m · 1982–Now',
    tooltip: 'NASA/USGS Landsat 4–9 — continuous global Earth archive back to August 1982',
    minYear: 1982,
  },
  {
    id: 'wayback',
    label: 'Ultra-HD Aerial',
    sub: '0.5m · 2014–Now',
    tooltip: 'Esri World Imagery Wayback — sub-meter historical snapshots where imagery changed',
    minYear: 2014,
  },
  {
    id: 'naip',
    label: 'US Street-Level',
    sub: '0.6m · US 2010+',
    tooltip: 'USDA NAIP Aerial Photography — crisp building-level imagery across the United States',
    minYear: 2010,
  },
];

const RADIUS_OPTIONS = [
  { label: 'Close', detail: '2 km', value: 2 },
  { label: 'City', detail: '8 km', value: 8 },
  { label: 'Region', detail: '25 km', value: 25 },
];

const CLOUD_OPTIONS = [
  { label: 'Clear', detail: '≤30%', value: 30 },
  { label: 'Mixed', detail: '≤60%', value: 60 },
  { label: 'All Skies', detail: 'Any', value: 100 },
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

function cloudColor(cloud?: number | null): string {
  if (cloud == null) return '#2cf5a0';
  if (cloud <= 15) return '#2cf5a0';
  if (cloud <= 40) return '#45d8ff';
  return '#ffb020';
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
            background: '#03060c',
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
            background: '#03060c',
            lineHeight: 0,
          };
    return (
      <div
        data-testid="wayback-mosaic-wrapper"
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          background: '#03060c',
        }}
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
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'fill',
                display: 'block',
                userSelect: 'none',
              }}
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
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#03060c' }}>
      {/* Keep previous loaded frame visible beneath while the next date crossfades in */}
      {prevLoadedUrl && prevLoadedUrl !== displayUrl && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={prevLoadedUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: fitMode,
            display: 'block',
            filter: 'brightness(0.85)',
            userSelect: 'none',
          }}
        />
      )}

      {failed ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            padding: 24,
            textAlign: 'center',
            color: '#ffd27d',
            fontFamily: 'var(--font-sans), system-ui, sans-serif',
            fontSize: 14,
          }}
        >
          <span style={{ fontWeight: 600 }}>Frame could not be loaded</span>
          <span style={{ fontSize: 12, color: '#8ea3bf' }}>
            Try another pass in the timeline below or open the full-resolution image directly.
          </span>
        </div>
      ) : (
        <>
          {!loaded && (
            <div
              style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                zIndex: 5,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 18px',
                borderRadius: 999,
                background: 'rgba(5, 11, 22, 0.86)',
                border: '1px solid rgba(69, 216, 255, 0.35)',
                backdropFilter: 'blur(14px)',
                color: '#cfe9ff',
                fontSize: 12,
                fontWeight: 500,
                letterSpacing: '0.04em',
                boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
                pointerEvents: 'none',
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  border: '2px solid rgba(69, 216, 255, 0.25)',
                  borderTopColor: '#45d8ff',
                  animation: 'spin 0.85s linear infinite',
                }}
              />
              Rendering high-resolution satellite view…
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
              position: 'relative',
              width: '100%',
              height: '100%',
              objectFit: fitMode,
              display: 'block',
              opacity: loaded ? 1 : 0,
              transition: 'opacity 240ms ease-out',
              userSelect: 'none',
            }}
          />
        </>
      )}
    </div>
  );
}

const GLASS_BAR: React.CSSProperties = {
  background: 'rgba(5, 11, 22, 0.84)',
  backdropFilter: 'blur(18px)',
  WebkitBackdropFilter: 'blur(18px)',
  border: '1px solid rgba(64, 160, 255, 0.22)',
  boxShadow: '0 16px 48px rgba(0, 0, 0, 0.55)',
};

export function RegionDossierPanel({
  sentinel2: s2,
  lat,
  lng,
  placeName,
  onClose,
  onQueryImagery,
}: RegionDossierPanelProps) {
  const maxYear = currentUtcYear();

  // Sort scenes chronologically (oldest -> newest left-to-right) for intuitive civilian time travel,
  // while preserving which scene the backend ranked #1 (newest for Latest, closest for a date jump).
  const { chronologicalScenes, defaultIndex } = useMemo(() => {
    const raw = s2.scenes?.length ? s2.scenes : [s2];
    const primary = raw[0];
    const decorated = raw.map((item, origIdx) => ({
      item,
      origIdx,
      ts: item.datetime ? Date.parse(item.datetime) : Number.NaN,
    }));
    decorated.sort((a, b) => {
      const aValid = Number.isFinite(a.ts);
      const bValid = Number.isFinite(b.ts);
      if (aValid && bValid && a.ts !== b.ts) return a.ts - b.ts;
      return b.origIdx - a.origIdx;
    });
    const sorted = decorated.map((d) => d.item);
    const matchIdx = sorted.findIndex((item) => item === primary);
    return {
      chronologicalScenes: sorted,
      defaultIndex: matchIdx >= 0 ? matchIdx : Math.max(0, sorted.length - 1),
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

  // Reset per-location state if coordinates change while mounted
  useEffect(() => {
    setCompareBefore(null);
    setCompareSwapped(false);
    setDateInput('');
    setIsPlaying(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setScrubYear(null);
  }, [lat, lng]);

  // Sync active archive tab & highlight the primary pass when fresh query results arrive
  const sceneKey = `${s2.collection || ''}|${s2.scene_id || ''}|${chronologicalScenes.length}`;
  useEffect(() => {
    setIdx(defaultIndex);
    setIsPlaying(false);
    if (s2.collection && ARCHIVE_TABS.some((t) => t.id === s2.collection)) {
      setArchive(s2.collection as SatelliteArchive);
    }
  }, [sceneKey, s2.collection, defaultIndex]);

  const safeIdx = Math.min(idx, Math.max(0, chronologicalScenes.length - 1));
  const scene = chronologicalScenes[safeIdx] || s2;
  const imgUrl = scene.fullres_url || scene.thumbnail_url || undefined;
  const hasMultiple = chronologicalScenes.length > 1;
  const canQuery = typeof onQueryImagery === 'function';

  // Auto-scroll active pass pill smoothly into center of the filmstrip
  useEffect(() => {
    activePassBtnRef.current?.scrollIntoView?.({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [safeIdx, sceneKey]);

  // Preload adjacent pass in the background so stepping and time-lapse playback feel instant
  useEffect(() => {
    if (!hasMultiple || typeof window === 'undefined') return;
    const nextScene = chronologicalScenes[(safeIdx + 1) % chronologicalScenes.length];
    const nextUrl = nextScene?.thumbnail_url || nextScene?.fullres_url;
    if (nextUrl && !nextScene?.tile_grid) {
      const pre = new window.Image();
      pre.src = nextUrl;
    }
  }, [safeIdx, chronologicalScenes, hasMultiple]);

  // Frame-aware time-lapse autoplay: wait for the active frame to finish loading
  // (with a 4s max fallback) so playback never races ahead of slow satellite renders.
  const activeFrameKey = `${scene.scene_id || ''}|${scene.thumbnail_url || scene.fullres_url || ''}`;
  const isActiveFrameReady = readyFrameKey === activeFrameKey;
  useEffect(() => {
    if (!isPlaying || !hasMultiple || s2.searching) return;
    const delayMs = isActiveFrameReady ? playSpeedMs : 4000;
    const timer = window.setTimeout(() => {
      setIdx((prev) => (prev + 1) % chronologicalScenes.length);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [isPlaying, hasMultiple, chronologicalScenes.length, playSpeedMs, s2.searching, isActiveFrameReady, activeFrameKey]);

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
      const targetIso = `${year}-07-01`;
      runQuery({ date: targetIso });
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

  // Native non-passive wheel listener so zoom never triggers Chrome's passive-listener warning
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
      /* synthetic events in jsdom may not have active pointers */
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
    // Keep clean 5-year spacing ending at 2020 so ticks never collide with the right-anchored Latest pill
    const marks = [1985, 1990, 1995, 2000, 2005, 2010, 2015, 2020];
    return marks.filter((y) => y < maxYear);
  }, [maxYear]);

  const yearSpan = Math.max(1, maxYear - MIN_ARCHIVE_YEAR);
  const pctForYear = (y: number) => clamp(((y - MIN_ARCHIVE_YEAR) / yearSpan) * 100, 0, 100);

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
      className="sb-tm-root"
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
        } else if (hasMultiple && e.key === 'ArrowRight' && safeIdx < chronologicalScenes.length - 1) {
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
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10050,
        background: '#03060c',
        color: '#e8f1ff',
        fontFamily: 'var(--font-sans), system-ui, -apple-system, sans-serif',
        overflow: 'hidden',
        outline: 'none',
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
          outline: 2px solid #45d8ff;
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
          width: 18px;
          height: 18px;
          border-radius: 9999px;
          background: #45d8ff;
          border: 2px solid #03060c;
          box-shadow: 0 0 0 3px rgba(69, 216, 255, 0.35), 0 4px 12px rgba(0, 0, 0, 0.6);
        }
        .sb-tm-range::-moz-range-thumb {
          width: 18px;
          height: 18px;
          border-radius: 9999px;
          background: #45d8ff;
          border: 2px solid #03060c;
          box-shadow: 0 0 0 3px rgba(69, 216, 255, 0.35), 0 4px 12px rgba(0, 0, 0, 0.6);
        }
        @media (max-width: 1320px) {
          .sb-tm-header-bar { padding: 6px 10px !important; gap: 6px !important; }
          .sb-tm-dock { padding: 8px 12px !important; gap: 6px !important; }
          .sb-tm-dock-row1 { gap: 8px !important; }
          .sb-tm-tab-sub, .sb-tm-date-label-text { display: none !important; }
          .sb-tm-date-hero { font-size: 15px !important; }
        }
        @media (max-width: 768px) {
          .sb-tm-tick-minor { display: none !important; }
          .sb-tm-header-wrap { top: 8px !important; left: 8px !important; right: 8px !important; }
          .sb-tm-dock { left: 8px !important; right: 8px !important; bottom: 8px !important; padding: 8px 10px !important; }
          .sb-tm-compare-hint { display: none !important; }
        }
      `}</style>

      {/* FULL-VIEWPORT HERO SATELLITE CANVAS (100vw x 100vh edge-to-edge) */}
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
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          background: '#03060c',
          touchAction: compareBefore || zoom > 1 ? 'none' : 'auto',
          cursor: compareBefore ? 'ew-resize' : zoom > 1 ? (isPanning ? 'grabbing' : 'grab') : 'default',
        }}
      >
        {s2.searching ? (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              background:
                'radial-gradient(circle at 50% 45%, rgba(18, 52, 86, 0.35) 0%, #03060c 68%)',
            }}
          >
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: '50%',
                border: '2.5px solid rgba(69, 216, 255, 0.22)',
                borderTopColor: '#45d8ff',
                animation: 'spin 0.85s linear infinite',
              }}
            />
            <div style={{ fontSize: 15, fontWeight: 600, color: '#e8f1ff' }}>
              Searching {activeArchiveMeta.label}…
            </div>
            <div style={{ fontSize: 12, color: '#8ea3bf' }}>
              Finding clear historical passes for {formatCoords(lat, lng)}
            </div>
          </div>
        ) : s2.found && (imgUrl || scene.tile_grid) ? (
          leftCompareScene && rightCompareScene ? (
            /* FULL-SCREEN BEFORE / AFTER SPLIT COMPARE */
            <div style={{ position: 'absolute', inset: 0, userSelect: 'none' }}>
              {/* Right layer */}
              <div style={{ position: 'absolute', inset: 0 }}>
                <SceneVisual
                  scene={rightCompareScene}
                  alt={`Right view ${formatHumanDate(rightCompareScene.datetime)}`}
                  fitMode={fitMode}
                />
              </div>
              {/* Left layer clipped by comparePct */}
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  clipPath: `inset(0 ${100 - comparePct}% 0 0)`,
                }}
              >
                <SceneVisual
                  scene={leftCompareScene}
                  alt={`Left view ${formatHumanDate(leftCompareScene.datetime)}`}
                  fitMode={fitMode}
                />
              </div>
              {/* Glowing vertical divider + generous 44px tactile drag handle */}
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${comparePct}%`,
                  width: 2,
                  background: '#45d8ff',
                  boxShadow: '0 0 18px rgba(69, 216, 255, 0.95)',
                  pointerEvents: 'none',
                  zIndex: 8,
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: 44,
                    height: 44,
                    borderRadius: '50%',
                    background: 'rgba(5, 11, 22, 0.92)',
                    border: '2px solid #45d8ff',
                    color: '#e8f1ff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 6px 24px rgba(0, 0, 0, 0.7), 0 0 20px rgba(69, 216, 255, 0.45)',
                  }}
                >
                  <ArrowLeftRight size={18} aria-hidden="true" />
                </div>
              </div>
              {/* Full-canvas accessible swipe range slider */}
              <input
                type="range"
                aria-label="Compare before and after satellite imagery"
                min={0}
                max={100}
                value={comparePct}
                onChange={(e) => setComparePct(Number(e.target.value))}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  opacity: 0,
                  cursor: 'ew-resize',
                  touchAction: 'none',
                  zIndex: 9,
                }}
              />
            </div>
          ) : (
            /* FULL-SCREEN SINGLE SCENE WITH SMOOTH PAN & ZOOM */
            <div
              style={{
                position: 'absolute',
                inset: 0,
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
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              padding: 24,
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 600, color: '#e8f1ff' }}>
              No clear satellite imagery found for this window
            </div>
            <div style={{ fontSize: 13, color: '#8ea3bf', maxWidth: 460 }}>
              Try choosing another archive above (like 44-Year History or Ultra-HD Aerial) or set Sky Filter to All Skies.
            </div>
            {canQuery && (
              <button
                type="button"
                onClick={() => runQuery({ maxCloud: 100 })}
                style={{
                  marginTop: 6,
                  padding: '8px 16px',
                  borderRadius: 999,
                  background: 'rgba(69, 216, 255, 0.16)',
                  border: '1px solid rgba(69, 216, 255, 0.5)',
                  color: '#e8f1ff',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Show All Skies
              </button>
            )}
          </div>
        )}

        {/* Subtle top & bottom readability vignettes (pointer-events none so imagery stays interactive) */}
        {!theaterMode && (
          <>
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 112,
                background: 'linear-gradient(180deg, rgba(3,6,12,0.72) 0%, rgba(3,6,12,0) 100%)',
                pointerEvents: 'none',
                zIndex: 10,
              }}
            />
            <div
              style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                height: 196,
                background: 'linear-gradient(0deg, rgba(3,6,12,0.82) 0%, rgba(3,6,12,0) 100%)',
                pointerEvents: 'none',
                zIndex: 10,
              }}
            />
          </>
        )}
      </div>

      {/* THEATER MODE FLOATING RETURN PILL */}
      {theaterMode && (
        <div
          style={{
            position: 'absolute',
            top: 16,
            right: 16,
            zIndex: 30,
            display: 'flex',
            gap: 8,
          }}
        >
          <button
            type="button"
            onClick={() => setTheaterMode(false)}
            style={{
              ...GLASS_BAR,
              borderRadius: 999,
              padding: '8px 14px',
              color: '#e8f1ff',
              fontSize: 12,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer',
            }}
          >
            <Eye size={14} aria-hidden="true" />
            Show Controls
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Satellite Time Machine"
            style={{
              ...GLASS_BAR,
              borderRadius: 999,
              width: 36,
              height: 36,
              color: '#ff96a8',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* FLOATING TOP GLASS HEADER BAR */}
      {!theaterMode && (
        <header
          className="sb-tm-header-wrap"
          style={{
            position: 'absolute',
            top: 14,
            left: 16,
            right: 16,
            zIndex: 25,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            pointerEvents: 'none',
          }}
        >
          <div
            className="sb-tm-header-bar"
            style={{
              ...GLASS_BAR,
              borderRadius: 14,
              padding: '8px 12px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              pointerEvents: 'auto',
            }}
          >
            {/* Brand + Location */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, rgba(69,216,255,0.22), rgba(44,245,160,0.14))',
                  border: '1px solid rgba(69,216,255,0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#45d8ff',
                  flexShrink: 0,
                }}
              >
                <Globe size={17} aria-hidden="true" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: '#e8f1ff',
                    letterSpacing: '0.01em',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 260,
                  }}
                >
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
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    color: copiedCoords ? '#2cf5a0' : '#8ea3bf',
                    fontSize: 11,
                    fontFamily: 'var(--font-roboto-mono), monospace',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  {copiedCoords ? 'Coordinates copied!' : `${formatCoords(lat, lng)} · 1982–Present`}
                </button>
              </div>
            </div>

            {/* Archive Source Tabs */}
            {canQuery && (
              <div
                role="tablist"
                aria-label="Satellite imagery archives"
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}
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
                      style={{
                        background: active
                          ? 'linear-gradient(135deg, rgba(69,216,255,0.22), rgba(30,155,255,0.16))'
                          : 'rgba(255,255,255,0.03)',
                        border: `1px solid ${active ? 'rgba(69,216,255,0.72)' : 'rgba(142,163,191,0.2)'}`,
                        borderRadius: 10,
                        padding: '5px 11px',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        lineHeight: 1.2,
                        transition: 'border-color 140ms ease, background 140ms ease',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: active ? '#ffffff' : '#cfdcee',
                        }}
                      >
                        {tab.label}
                      </span>
                      <span
                        className="sb-tm-tab-sub"
                        style={{
                          fontSize: 9.5,
                          color: active ? '#7fe0ff' : '#8ea3bf',
                        }}
                      >
                        {tab.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Right Utility Controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {s2.found && (imgUrl || scene.tile_grid) && (
                <>
                  {compareBefore ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCompareBefore(null);
                        setCompareSwapped(false);
                      }}
                      style={{
                        background: 'rgba(255, 176, 32, 0.2)',
                        border: '1px solid rgba(255, 194, 74, 0.65)',
                        borderRadius: 9,
                        color: '#ffe099',
                        fontSize: 11.5,
                        fontWeight: 600,
                        padding: '7px 11px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <X size={13} aria-hidden="true" />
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
                      title="Pin this date as BEFORE and pick another date below to compare side-by-side"
                      style={{
                        background: 'rgba(69, 216, 255, 0.12)',
                        border: '1px solid rgba(69, 216, 255, 0.35)',
                        borderRadius: 9,
                        color: '#cfe9ff',
                        fontSize: 11.5,
                        fontWeight: 600,
                        padding: '7px 11px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <SplitSquareHorizontal size={14} aria-hidden="true" />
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
                    title={scene.tile_grid ? 'Download full stitched widescreen mosaic (PNG)' : 'Download high-resolution satellite PNG'}
                    style={{
                      background:
                        savingState === 'saved'
                          ? 'rgba(44, 245, 160, 0.18)'
                          : 'rgba(255,255,255,0.05)',
                      border: `1px solid ${savingState === 'saved' ? 'rgba(44, 245, 160, 0.5)' : 'rgba(142,163,191,0.24)'}`,
                      borderRadius: 9,
                      color: savingState === 'saved' ? '#2cf5a0' : '#dbe7f7',
                      fontSize: 11.5,
                      fontWeight: 600,
                      padding: '7px 10px',
                      cursor: savingState === 'saving' ? 'wait' : 'pointer',
                      opacity: savingState === 'saving' ? 0.7 : 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {savingState === 'saved' ? (
                      <Check size={13} aria-hidden="true" />
                    ) : (
                      <Download size={13} aria-hidden="true" />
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
                    style={{
                      background: copiedNotice ? 'rgba(44, 245, 160, 0.18)' : 'rgba(255,255,255,0.05)',
                      border: `1px solid ${copiedNotice ? 'rgba(44, 245, 160, 0.5)' : 'rgba(142,163,191,0.24)'}`,
                      borderRadius: 9,
                      color: copiedNotice ? '#2cf5a0' : '#dbe7f7',
                      fontSize: 11.5,
                      fontWeight: 600,
                      padding: '7px 10px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {copiedNotice ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                    {copiedNotice ? 'Copied' : 'Copy'}
                  </button>

                  {imgUrl && !scene.tile_grid && (
                    <a
                      href={imgUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open full resolution image in new tab"
                      title="Open full-resolution image in new tab"
                      style={{
                        background: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(142,163,191,0.24)',
                        borderRadius: 9,
                        color: '#dbe7f7',
                        width: 34,
                        height: 34,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        textDecoration: 'none',
                      }}
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => setTheaterMode(true)}
                aria-label="Hide controls (Theater mode)"
                title="Hide controls for unobstructed view (H)"
                style={{
                  background: 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(142,163,191,0.24)',
                  borderRadius: 9,
                  color: '#dbe7f7',
                  width: 34,
                  height: 34,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <EyeOff size={14} aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close Satellite Time Machine"
                title="Close (Esc)"
                style={{
                  background: 'rgba(255, 59, 92, 0.16)',
                  border: '1px solid rgba(255, 102, 128, 0.45)',
                  borderRadius: 9,
                  color: '#ff9eb0',
                  width: 34,
                  height: 34,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Info / Auto-Route Banner OR Active Compare Status Strip */}
          {leftCompareScene && rightCompareScene ? (
            <div
              style={{
                ...GLASS_BAR,
                alignSelf: 'center',
                borderRadius: 999,
                padding: '6px 14px',
                display: 'inline-flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 10,
                fontSize: 12,
                pointerEvents: 'auto',
                borderColor: 'rgba(255, 194, 74, 0.45)',
              }}
            >
              <span style={{ color: '#ffe099', fontWeight: 600 }}>
                Left · {formatHumanDate(leftCompareScene.datetime)} ({leftCompareScene.platform || 'Pinned'})
              </span>
              <button
                type="button"
                onClick={handleSwapCompare}
                title="Swap left and right images"
                style={{
                  background: 'rgba(255,255,255,0.08)',
                  border: '1px solid rgba(142,163,191,0.3)',
                  borderRadius: 999,
                  color: '#e8f1ff',
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '3px 9px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <ArrowLeftRight size={12} aria-hidden="true" />
                Swap
              </button>
              <span style={{ color: '#7fe0ff', fontWeight: 600 }}>
                Right · {formatHumanDate(rightCompareScene.datetime)} ({rightCompareScene.platform || 'Current'})
              </span>
              <span className="sb-tm-compare-hint" style={{ color: '#8ea3bf', fontSize: 11 }}>
                Drag handle to swipe · Pick any second date below
              </span>
            </div>
          ) : s2.message ? (
            <div
              style={{
                ...GLASS_BAR,
                alignSelf: 'center',
                borderRadius: 999,
                padding: '6px 14px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 12,
                color: '#ffe099',
                borderColor: 'rgba(255, 194, 74, 0.35)',
                pointerEvents: 'auto',
              }}
            >
              <span>{s2.message}</span>
              {canQuery && s2.fallback && maxCloud < 100 && (
                <button
                  type="button"
                  onClick={() => runQuery({ maxCloud: 100 })}
                  style={{
                    background: 'rgba(69,216,255,0.18)',
                    border: '1px solid rgba(69,216,255,0.45)',
                    borderRadius: 999,
                    color: '#e8f1ff',
                    fontSize: 11,
                    fontWeight: 600,
                    padding: '2px 9px',
                    cursor: 'pointer',
                  }}
                >
                  Show All Skies
                </button>
              )}
            </div>
          ) : null}
        </header>
      )}

      {/* FLOATING RIGHT-SIDE ZOOM & FIT CONTROLS */}
      {!theaterMode && !compareBefore && s2.found && (imgUrl || scene.tile_grid) && (
        <div
          style={{
            position: 'absolute',
            right: 16,
            top: '50%',
            transform: 'translateY(-50%)',
            zIndex: 25,
            ...GLASS_BAR,
            borderRadius: 12,
            padding: 5,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <button
            type="button"
            onClick={() => adjustZoom(0.5)}
            aria-label="Zoom in"
            title="Zoom in (+)"
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(142,163,191,0.2)',
              color: '#e8f1ff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <ZoomIn size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="Reset zoom (0)"
            style={{
              width: 38,
              padding: '3px 0',
              borderRadius: 6,
              background: 'transparent',
              border: 'none',
              color: zoom > 1 ? '#45d8ff' : '#8ea3bf',
              fontSize: 10.5,
              fontFamily: 'var(--font-roboto-mono), monospace',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {zoom.toFixed(1)}×
          </button>
          <button
            type="button"
            onClick={() => adjustZoom(-0.5)}
            disabled={zoom <= 1}
            aria-label="Zoom out"
            title="Zoom out (-)"
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(142,163,191,0.2)',
              color: zoom <= 1 ? '#4d5f78' : '#e8f1ff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: zoom <= 1 ? 'default' : 'pointer',
            }}
          >
            <ZoomOut size={15} aria-hidden="true" />
          </button>
          {zoom > 1 && (
            <button
              type="button"
              onClick={resetView}
              aria-label="Reset pan and zoom"
              title="Reset view"
              style={{
                width: 34,
                height: 30,
                borderRadius: 8,
                background: 'rgba(69,216,255,0.14)',
                border: '1px solid rgba(69,216,255,0.4)',
                color: '#7fe0ff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <RotateCcw size={13} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setFitMode((m) => (m === 'cover' ? 'contain' : 'cover'))}
            title={fitMode === 'cover' ? 'Switch to full-frame fit' : 'Fill entire screen'}
            style={{
              marginTop: 2,
              width: 38,
              padding: '4px 2px',
              borderRadius: 6,
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(142,163,191,0.2)',
              color: '#b0c0d6',
              fontSize: 9.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {fitMode === 'cover' ? 'FIT' : 'FILL'}
          </button>
        </div>
      )}

      {/* FLOATING BOTTOM CIVILIAN TIME-TRAVEL DOCK */}
      {!theaterMode && (
        <section
          className="sb-tm-dock"
          aria-label="Time travel timeline controls"
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: 14,
            zIndex: 25,
            ...GLASS_BAR,
            borderRadius: 16,
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {/* ROW 1: Active Date Hero + Time-Lapse Playback + Area / Sky / Calendar Controls */}
          <div
            className="sb-tm-dock-row1"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            {/* Left: Play/Pause + Active Date Hero */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              {hasMultiple && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    aria-label={isPlaying ? 'Pause time-lapse' : 'Play time-lapse'}
                    title="Play / Pause time-lapse (Space)"
                    style={{
                      background: isPlaying
                        ? 'rgba(44, 245, 160, 0.22)'
                        : 'linear-gradient(135deg, #45d8ff, #1e9bff)',
                      border: isPlaying ? '1px solid rgba(44, 245, 160, 0.65)' : '1px solid transparent',
                      color: isPlaying ? '#2cf5a0' : '#03101d',
                      borderRadius: 999,
                      padding: '7px 14px',
                      fontSize: 12,
                      fontWeight: 700,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      cursor: 'pointer',
                    }}
                  >
                    {isPlaying ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlaySpeedMs((s) => (s === 1400 ? 750 : 1400))}
                    title="Toggle time-lapse speed"
                    style={{
                      background: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(142,163,191,0.22)',
                      color: '#b0c0d6',
                      borderRadius: 999,
                      padding: '6px 8px',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {playSpeedMs === 1400 ? '1×' : '2×'}
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span className="sb-tm-date-hero" style={{ fontSize: 18, fontWeight: 700, color: '#ffffff', letterSpacing: '-0.01em' }}>
                  {humanDate}
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    color: '#b0c0d6',
                  }}
                >
                  <span>
                    {scene.platform || activeArchiveMeta.label}
                    {typeof scene.resolution_m === 'number' ? ` · ${scene.resolution_m}m` : ''}
                  </span>
                  <span style={{ color: '#4d5f78' }}>•</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: cloudColor(scene.cloud_cover),
                        display: 'inline-block',
                      }}
                    />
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
                      <span style={{ color: '#4d5f78' }}>•</span>
                      <span style={{ color: '#7fe0ff', fontWeight: 600 }}>
                        Pass {safeIdx + 1} of {chronologicalScenes.length}
                      </span>
                    </>
                  )}
                </span>
              </div>
            </div>

            {/* Right: Plain-English Area, Sky Filter, and Calendar Date Picker */}
            {canQuery && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                {/* View Area */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ fontSize: 11, color: '#8ea3bf', marginRight: 2 }}>Area</span>
                  {RADIUS_OPTIONS.map((opt) => {
                    const active = radiusKm === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => runQuery({ radiusKm: opt.value })}
                        title={`${opt.label} (${opt.detail} half-height)`}
                        style={{
                          background: active ? 'rgba(69,216,255,0.2)' : 'rgba(255,255,255,0.04)',
                          border: `1px solid ${active ? 'rgba(69,216,255,0.65)' : 'rgba(142,163,191,0.2)'}`,
                          borderRadius: 7,
                          color: active ? '#ffffff' : '#b0c0d6',
                          fontSize: 11,
                          fontWeight: active ? 600 : 500,
                          padding: '4px 8px',
                          cursor: 'pointer',
                        }}
                      >
                        {opt.label} · {opt.detail}
                      </button>
                    );
                  })}
                </div>

                {/* Sky Cloud Filter (for Sentinel-2 & Landsat) */}
                {(archive === 'sentinel-2-l2a' || archive === 'landsat-c2-l2') && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span style={{ fontSize: 11, color: '#8ea3bf', marginRight: 2 }}>Sky</span>
                    {CLOUD_OPTIONS.map((opt) => {
                      const active = maxCloud === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => runQuery({ maxCloud: opt.value })}
                          style={{
                            background: active ? 'rgba(44,245,160,0.2)' : 'rgba(255,255,255,0.04)',
                            border: `1px solid ${active ? 'rgba(44,245,160,0.6)' : 'rgba(142,163,191,0.2)'}`,
                            borderRadius: 7,
                            color: active ? '#eafff5' : '#b0c0d6',
                            fontSize: 11,
                            fontWeight: active ? 600 : 500,
                            padding: '4px 8px',
                            cursor: 'pointer',
                          }}
                        >
                          {opt.label} ({opt.detail})
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Calendar Date Lookup */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (dateInput) runQuery({ date: dateInput });
                    else runQuery({ clearDate: true });
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <label
                    htmlFor="sb-sat-date"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 11,
                      color: '#8ea3bf',
                    }}
                  >
                    <Calendar size={13} aria-hidden="true" />
                    <span className="sb-tm-date-label-text">Jump to date</span>
                  </label>
                  <input
                    id="sb-sat-date"
                    type="date"
                    min="1982-08-22"
                    max={todayIso()}
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    style={{
                      background: 'rgba(255,255,255,0.06)',
                      border: '1px solid rgba(69,216,255,0.35)',
                      borderRadius: 7,
                      color: '#e8f1ff',
                      fontSize: 11.5,
                      padding: '4px 8px',
                      colorScheme: 'dark',
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      background: 'rgba(69,216,255,0.2)',
                      border: '1px solid rgba(69,216,255,0.55)',
                      borderRadius: 7,
                      color: '#ffffff',
                      fontSize: 11.5,
                      fontWeight: 600,
                      padding: '4px 10px',
                      cursor: 'pointer',
                    }}
                  >
                    Go
                  </button>
                </form>
              </div>
            )}
          </div>

          {/* ROW 2: INTERACTIVE 44-YEAR MASTER TIMELINE SCRUBBER (1982 -> TODAY) */}
          {canQuery && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ position: 'relative', height: 28, display: 'flex', alignItems: 'center' }}>
                {/* Visual rail with archive era bands */}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    height: 6,
                    borderRadius: 999,
                    background: 'rgba(142, 163, 191, 0.2)',
                    overflow: 'hidden',
                    pointerEvents: 'none',
                  }}
                >
                  {/* Landsat 1982–present full span */}
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background: 'linear-gradient(90deg, rgba(167,139,250,0.45), rgba(69,216,255,0.45))',
                    }}
                  />
                  {/* Sentinel-2 / Wayback HD high-res era (2014 -> now) */}
                  <div
                    style={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: `${pctForYear(2014)}%`,
                      right: 0,
                      background: 'linear-gradient(90deg, rgba(69,216,255,0.78), rgba(44,245,160,0.85))',
                    }}
                  />
                </div>

                {/* Live floating year badge while scrubbing */}
                {scrubYear !== null && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 26,
                      left: `${pctForYear(scrubYear)}%`,
                      transform: 'translateX(-50%)',
                      background: '#45d8ff',
                      color: '#03101d',
                      fontSize: 11,
                      fontWeight: 800,
                      padding: '2px 8px',
                      borderRadius: 6,
                      pointerEvents: 'none',
                      boxShadow: '0 4px 14px rgba(0,0,0,0.5)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {scrubYear >= maxYear ? 'Latest' : scrubYear}
                  </div>
                )}

                {/* Accessible 44-year scrubber input */}
                <input
                  type="range"
                  className="sb-tm-range"
                  aria-label="Time travel year scrubber (1982 to present)"
                  min={MIN_ARCHIVE_YEAR}
                  max={maxYear}
                  value={clamp(activeYear, MIN_ARCHIVE_YEAR, maxYear)}
                  onChange={(e) => setScrubYear(Number(e.target.value))}
                  onMouseUp={(e) => jumpToYear(Number(e.currentTarget.value))}
                  onTouchEnd={(e) => jumpToYear(Number(e.currentTarget.value))}
                  onKeyUp={(e) => {
                    if (
                      e.key === 'ArrowLeft' ||
                      e.key === 'ArrowRight' ||
                      e.key === 'Home' ||
                      e.key === 'End' ||
                      e.key === 'Enter'
                    ) {
                      jumpToYear(Number(e.currentTarget.value));
                    }
                  }}
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: 24,
                    margin: 0,
                    zIndex: 2,
                  }}
                />
              </div>

              {/* Pixel-aligned linear decade / era milestone markers directly matching the slider thumb */}
              <div
                style={{
                  position: 'relative',
                  height: 22,
                  width: '100%',
                }}
              >
                <button
                  type="button"
                  onClick={() => jumpToYear(1982)}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    background: 'transparent',
                    border: 'none',
                    color: activeYear <= 1984 ? '#45d8ff' : '#8ea3bf',
                    fontSize: 10.5,
                    fontWeight: activeYear <= 1984 ? 700 : 500,
                    cursor: 'pointer',
                    padding: '1px 2px',
                  }}
                >
                  1982
                </button>
                {timelineYears.map((yr) => {
                  const isNear = Math.abs(activeYear - yr) <= 1;
                  const isMinor = yr % 10 !== 0;
                  return (
                    <button
                      key={yr}
                      type="button"
                      className={isMinor ? 'sb-tm-tick-minor' : undefined}
                      onClick={() => jumpToYear(yr)}
                      style={{
                        position: 'absolute',
                        left: `${pctForYear(yr)}%`,
                        top: 0,
                        transform: 'translateX(-50%)',
                        background: isNear ? 'rgba(69,216,255,0.18)' : 'transparent',
                        border: isNear ? '1px solid rgba(69,216,255,0.5)' : '1px solid transparent',
                        borderRadius: 6,
                        color: isNear ? '#7fe0ff' : '#8ea3bf',
                        fontSize: 10.5,
                        fontWeight: isNear ? 700 : 500,
                        cursor: 'pointer',
                        padding: '1px 6px',
                      }}
                    >
                      {yr}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => runQuery({ clearDate: true })}
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 0,
                    background: !dateInput ? 'rgba(44,245,160,0.18)' : 'rgba(255,255,255,0.06)',
                    border: `1px solid ${!dateInput ? 'rgba(44,245,160,0.55)' : 'rgba(142,163,191,0.25)'}`,
                    borderRadius: 6,
                    color: !dateInput ? '#2cf5a0' : '#dbe7f7',
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: '1px 8px',
                  }}
                >
                  Latest
                </button>
              </div>
            </div>
          )}

          {/* ROW 3: CHRONOLOGICAL PASS FILMSTRIP (OLDEST LEFT -> NEWEST RIGHT, ZERO NATIVE WHITE SCROLLBAR) */}
          {hasMultiple && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                onClick={() => {
                  if (safeIdx > 0) {
                    setIsPlaying(false);
                    setIdx(safeIdx - 1);
                  }
                }}
                disabled={safeIdx === 0}
                aria-label="Previous older pass"
                title="Older pass (←)"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  flexShrink: 0,
                  background: 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(142,163,191,0.22)',
                  color: safeIdx === 0 ? '#4d5f78' : '#e8f1ff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: safeIdx === 0 ? 'default' : 'pointer',
                }}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>

              <div
                ref={stripRef}
                className="sb-tm-strip"
                style={{
                  flex: 1,
                  display: 'flex',
                  gap: 6,
                  overflowX: 'auto',
                  padding: '2px 0',
                }}
              >
                {chronologicalScenes.map((item, i) => {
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
                      style={{
                        flexShrink: 0,
                        background: active
                          ? 'linear-gradient(135deg, rgba(69,216,255,0.26), rgba(30,155,255,0.18))'
                          : 'rgba(255,255,255,0.04)',
                        border: `1px solid ${active ? 'rgba(69,216,255,0.85)' : 'rgba(142,163,191,0.18)'}`,
                        borderRadius: 8,
                        color: active ? '#ffffff' : '#b0c0d6',
                        fontSize: 11,
                        fontWeight: active ? 700 : 500,
                        padding: '5px 10px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: cloudColor(item.cloud_cover),
                          flexShrink: 0,
                        }}
                      />
                      <span>{shortLabel}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (safeIdx < chronologicalScenes.length - 1) {
                    setIsPlaying(false);
                    setIdx(safeIdx + 1);
                  }
                }}
                disabled={safeIdx === chronologicalScenes.length - 1}
                aria-label="Next newer pass"
                title="Newer pass (→)"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  flexShrink: 0,
                  background: 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(142,163,191,0.22)',
                  color: safeIdx === chronologicalScenes.length - 1 ? '#4d5f78' : '#e8f1ff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: safeIdx === chronologicalScenes.length - 1 ? 'default' : 'pointer',
                }}
              >
                <ChevronRight size={16} aria-hidden="true" />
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

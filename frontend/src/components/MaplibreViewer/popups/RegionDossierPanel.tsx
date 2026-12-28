'use client';

import React, { useEffect, useRef, useState } from 'react';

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
  onClose: () => void;
  onQueryImagery?: (lat: number, lng: number, opts: SatelliteQueryOptions) => void | Promise<void>;
}

const ARCHIVE_TABS: Array<{ id: SatelliteArchive; label: string; meta: string }> = [
  { id: 'sentinel-2-l2a', label: 'SENTINEL-2', meta: '10m · 2015–NOW' },
  { id: 'landsat-c2-l2', label: 'LANDSAT', meta: '30m · 1982–NOW' },
  { id: 'wayback', label: 'WAYBACK HD', meta: '0.5m · 2014–NOW' },
  { id: 'naip', label: 'NAIP AERIAL', meta: '0.6m · US 2010+' },
];

function buildEraJumps(): Array<{ label: string; date?: string; collection?: SatelliteArchive }> {
  return [
    { label: 'LATEST' },
    { label: '1Y', date: yearsAgoIso(1) },
    { label: '5Y', date: yearsAgoIso(5) },
    { label: '2016', date: '2016-07-01' },
    { label: '2005', date: '2005-07-01', collection: 'landsat-c2-l2' },
    { label: '1995', date: '1995-07-01', collection: 'landsat-c2-l2' },
    { label: '1985', date: '1985-07-01', collection: 'landsat-c2-l2' },
  ];
}

function defaultRadiusForArchive(col: SatelliteArchive): number {
  if (col === 'wayback' || col === 'naip') return 2;
  if (col === 'landsat-c2-l2') return 25;
  return 8;
}

const RADIUS_OPTIONS = [
  { label: '2 km', value: 2 },
  { label: '8 km', value: 8 },
  { label: '25 km', value: 25 },
];

const CLOUD_OPTIONS = [
  { label: '≤30%', value: 30 },
  { label: '≤60%', value: 60 },
  { label: 'ANY', value: 100 },
];

function yearsAgoIso(years: number): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

const NAV_BTN: React.CSSProperties = {
  background: 'rgba(34,197,94,0.2)',
  border: '1px solid rgba(34,197,94,0.5)',
  borderRadius: 6,
  color: '#4ade80',
  fontSize: 11,
  fontFamily: 'monospace',
  padding: '4px 10px',
  cursor: 'pointer',
  letterSpacing: '0.08em',
  fontWeight: 'bold',
};

const NAV_BTN_DISABLED: React.CSSProperties = {
  ...NAV_BTN,
  opacity: 0.3,
  cursor: 'default',
};

const ACTION_BTN: React.CSSProperties = {
  background: 'rgba(34,197,94,0.2)',
  border: '1px solid rgba(34,197,94,0.5)',
  borderRadius: 6,
  color: '#4ade80',
  fontSize: 11,
  fontFamily: 'monospace',
  padding: '6px 14px',
  cursor: 'pointer',
  textDecoration: 'none',
  letterSpacing: '0.12em',
  fontWeight: 'bold',
};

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
      return await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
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

function SceneVisual({ scene, alt }: { scene: Sentinel2Data; alt: string }) {
  const displayUrl = scene.thumbnail_url || scene.fullres_url || '';
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (displayUrl && img && img.complete && img.naturalWidth > 0) {
      setLoadedUrl(displayUrl);
    }
  }, [displayUrl]);

  if (scene.tile_grid?.tiles?.length) {
    const { cols, tiles } = scene.tile_grid;
    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
          width: '100%',
          height: '100%',
          aspectRatio: '1 / 1',
          background: '#050a08',
          lineHeight: 0,
        }}
      >
        {tiles.map((tileUrl, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${tileUrl}_${i}`}
            src={tileUrl}
            crossOrigin="anonymous"
            alt={`${alt} tile ${i + 1}`}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        ))}
      </div>
    );
  }
  if (!displayUrl) return null;
  const loaded = loadedUrl === displayUrl;
  const failed = failedUrl === displayUrl;
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#050a08' }}>
      {failed ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            textAlign: 'center',
            fontFamily: 'monospace',
            fontSize: 11,
            letterSpacing: '0.12em',
            color: 'rgba(253,230,138,0.85)',
          }}
        >
          FRAME FAILED TO LOAD — TRY ANOTHER PASS OR OPEN FULL RES
        </div>
      ) : (
        <>
          {!loaded && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: 'monospace',
                fontSize: 11,
                letterSpacing: '0.14em',
                color: 'rgba(134,239,172,0.7)',
                pointerEvents: 'none',
              }}
            >
              RENDERING SATELLITE FRAME…
            </div>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={displayUrl}
            alt={alt}
            width={512}
            height={512}
            decoding="async"
            onLoad={() => setLoadedUrl(displayUrl)}
            onError={() => setFailedUrl(displayUrl)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              display: 'block',
              opacity: loaded ? 1 : 0,
              transition: 'opacity 180ms ease-out',
            }}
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
  onClose,
  onQueryImagery,
}: RegionDossierPanelProps) {
  const scenes = s2.scenes?.length ? s2.scenes : [s2];
  const [idx, setIdx] = useState(0);
  const [archive, setArchive] = useState<SatelliteArchive>(
    (s2.collection as SatelliteArchive) && ARCHIVE_TABS.some((t) => t.id === s2.collection)
      ? (s2.collection as SatelliteArchive)
      : 'sentinel-2-l2a',
  );
  const [dateInput, setDateInput] = useState('');
  const [radiusKm, setRadiusKm] = useState(8);
  const [maxCloud, setMaxCloud] = useState(30);
  const [compareBefore, setCompareBefore] = useState<Sentinel2Data | null>(null);
  const [comparePct, setComparePct] = useState(50);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const eraJumps = buildEraJumps();

  useEffect(() => {
    backdropRef.current?.focus();
  }, []);

  // Reset compare pin, historical date, and index if user right-clicks a new coordinate while mounted
  useEffect(() => {
    setCompareBefore(null);
    setDateInput('');
    setIdx(0);
  }, [lat, lng]);

  // Sync active archive tab & reset pass index whenever fresh query results arrive
  const sceneKey = `${s2.collection || ''}|${s2.scene_id || ''}|${scenes.length}`;
  useEffect(() => {
    setIdx(0);
    if (s2.collection && ARCHIVE_TABS.some((t) => t.id === s2.collection)) {
      setArchive(s2.collection as SatelliteArchive);
    }
  }, [sceneKey, s2.collection]);

  const safeIdx = Math.min(idx, Math.max(0, scenes.length - 1));
  const scene = scenes[safeIdx] || s2;
  const imgUrl = scene.fullres_url || scene.thumbnail_url || undefined;
  const hasMultiple = scenes.length > 1;
  const canQuery = typeof onQueryImagery === 'function';

  const runQuery = (
    next: Partial<SatelliteQueryOptions> & { clearDate?: boolean; userPickedArchive?: boolean },
  ) => {
    if (!onQueryImagery) return;
    let nextCol = next.collection ?? archive;
    let nextDate = next.clearDate ? '' : (next.date ?? dateInput);
    let nextRadius = next.radiusKm ?? radiusKm;
    const nextCloud = next.maxCloud ?? maxCloud;

    if (next.userPickedArchive) {
      // When the user explicitly clicks an archive tab whose launch date is newer
      // than the previously selected historical date, clear the date so their tab
      // click always switches to that archive instead of bouncing back to Landsat.
      if (
        (nextCol === 'sentinel-2-l2a' && nextDate && nextDate < '2015-06-27') ||
        (nextCol === 'wayback' && nextDate && nextDate < '2014-02-20') ||
        (nextCol === 'naip' && nextDate && nextDate < '2010-01-01')
      ) {
        nextDate = '';
      }
      if (next.radiusKm === undefined) {
        nextRadius = defaultRadiusForArchive(nextCol);
      }
    } else {
      // When the user picks a historical date via calendar or era jump, auto-switch
      // to Landsat (1982–present) if the date predates Sentinel-2, Wayback, or NAIP.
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

    void onQueryImagery(lat, lng, {
      collection: nextCol,
      date: nextDate || undefined,
      radiusKm: nextRadius,
      maxCloud: nextCloud,
      limit: 12,
    });
  };

  const sceneDateLabel =
    scene.datetime?.slice(0, 10) || (scene.fallback ? 'CURRENT COMPOSITE' : 'UNKNOWN DATE');

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 10050,
        background: 'rgba(0,0,0,0.88)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '64px 24px 24px 24px',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Escape') onClose();
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (hasMultiple && e.key === 'ArrowLeft' && safeIdx > 0) setIdx(safeIdx - 1);
        if (hasMultiple && e.key === 'ArrowRight' && safeIdx < scenes.length - 1) setIdx(safeIdx + 1);
      }}
      tabIndex={-1}
      ref={backdropRef}
    >
      <div
        style={{
          background: 'rgba(4,9,7,0.97)',
          border: '1px solid rgba(34,197,94,0.5)',
          borderRadius: 12,
          overflow: 'hidden',
          width: 'min(920px, calc(100vw - 48px))',
          maxHeight: 'calc(100vh - 88px)',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 0 60px rgba(34,197,94,0.28)',
        }}
      >
        {/* Header bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 16px',
            background: 'rgba(20,83,45,0.42)',
            borderBottom: '1px solid rgba(34,197,94,0.3)',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: '#4ade80',
                animation: 'pulse 2s infinite',
              }}
            />
            <span
              style={{
                fontSize: 12,
                color: '#4ade80',
                fontFamily: 'monospace',
                letterSpacing: '0.16em',
                fontWeight: 'bold',
              }}
            >
              SATELLITE TIME MACHINE · 1982–PRESENT
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              style={{
                fontSize: 11,
                color: 'rgba(134,239,172,0.7)',
                fontFamily: 'monospace',
              }}
            >
              {lat.toFixed(4)}, {lng.toFixed(4)}
            </span>
            <button
              onClick={onClose}
              style={{
                background: 'rgba(239,68,68,0.2)',
                border: '1px solid rgba(239,68,68,0.4)',
                borderRadius: 6,
                color: '#ef4444',
                fontSize: 11,
                fontFamily: 'monospace',
                padding: '4px 10px',
                cursor: 'pointer',
                letterSpacing: '0.1em',
              }}
            >
              ✕ CLOSE
            </button>
          </div>
        </div>

        {/* Archive Tabs + Calendar Date Lookup + Zoom/Cloud Controls */}
        {canQuery && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              padding: '8px 14px',
              background: 'rgba(6,24,15,0.85)',
              borderBottom: '1px solid rgba(34,197,94,0.22)',
              fontFamily: 'monospace',
            }}
          >
            {/* Row 1: Archive source tabs */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              {ARCHIVE_TABS.map((tab) => {
                const active = archive === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => runQuery({ collection: tab.id, userPickedArchive: true })}
                    style={{
                      background: active ? 'rgba(34,197,94,0.28)' : 'rgba(255,255,255,0.03)',
                      border: `1px solid ${active ? 'rgba(74,222,128,0.8)' : 'rgba(34,197,94,0.25)'}`,
                      borderRadius: 6,
                      color: active ? '#86efac' : 'rgba(134,239,172,0.65)',
                      fontSize: 10,
                      padding: '4px 9px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span style={{ fontWeight: 'bold', letterSpacing: '0.08em' }}>{tab.label}</span>
                    <span style={{ opacity: 0.7, fontSize: 9 }}>{tab.meta}</span>
                  </button>
                );
              })}
            </div>

            {/* Row 2: Calendar lookup + Era quick-jumps + Area radius + Cloud filter */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 8,
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runQuery({ date: dateInput });
                }}
                style={{ display: 'flex', alignItems: 'center', gap: 4 }}
              >
                <label
                  htmlFor="sb-sat-date"
                  style={{ fontSize: 10, color: 'rgba(134,239,172,0.7)', marginRight: 2 }}
                >
                  DATE:
                </label>
                <input
                  id="sb-sat-date"
                  type="date"
                  min="1982-08-22"
                  max={todayIso()}
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  style={{
                    background: 'rgba(0,0,0,0.65)',
                    border: '1px solid rgba(34,197,94,0.4)',
                    borderRadius: 5,
                    color: '#86efac',
                    fontSize: 11,
                    fontFamily: 'monospace',
                    padding: '2px 6px',
                    colorScheme: 'dark',
                  }}
                />
                <button
                  type="submit"
                  style={{ ...NAV_BTN, padding: '3px 8px', fontSize: 10 }}
                >
                  GO
                </button>
              </form>

              {/* Era quick-jump pills */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                {eraJumps.map((jump) => (
                  <button
                    key={jump.label}
                    type="button"
                    onClick={() =>
                      runQuery(
                        jump.date
                          ? { date: jump.date, collection: jump.collection ?? archive }
                          : { clearDate: true },
                      )
                    }
                    style={{
                      background:
                        (jump.date && dateInput === jump.date) || (!jump.date && !dateInput)
                          ? 'rgba(34,197,94,0.28)'
                          : 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(34,197,94,0.3)',
                      borderRadius: 4,
                      color: '#86efac',
                      fontSize: 10,
                      padding: '2px 6px',
                      cursor: 'pointer',
                    }}
                  >
                    {jump.label}
                  </button>
                ))}
              </div>

              {/* Zoom radius + Max Cloud % */}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                  <span style={{ fontSize: 9, color: 'rgba(134,239,172,0.55)' }}>AREA:</span>
                  {RADIUS_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => runQuery({ radiusKm: opt.value })}
                      style={{
                        background:
                          radiusKm === opt.value ? 'rgba(34,197,94,0.28)' : 'rgba(255,255,255,0.04)',
                        border: '1px solid rgba(34,197,94,0.3)',
                        borderRadius: 4,
                        color: '#86efac',
                        fontSize: 9,
                        padding: '2px 5px',
                        cursor: 'pointer',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {(archive === 'sentinel-2-l2a' || archive === 'landsat-c2-l2') && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    <span style={{ fontSize: 9, color: 'rgba(134,239,172,0.55)' }}>CLOUD:</span>
                    {CLOUD_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => runQuery({ maxCloud: opt.value })}
                        style={{
                          background:
                            maxCloud === opt.value ? 'rgba(34,197,94,0.28)' : 'rgba(255,255,255,0.04)',
                          border: '1px solid rgba(34,197,94,0.3)',
                          borderRadius: 4,
                          color: '#86efac',
                          fontSize: 9,
                          padding: '2px 5px',
                          cursor: 'pointer',
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {s2.searching ? (
          <div
            style={{
              padding: '72px 24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
              fontFamily: 'monospace',
              color: '#86efac',
              fontSize: 12,
              letterSpacing: '0.15em',
            }}
          >
            <div
              style={{
                width: 18,
                height: 18,
                borderRadius: '50%',
                border: '2px solid rgba(74,222,128,0.25)',
                borderTopColor: '#4ade80',
                animation: 'spin 1s linear infinite',
              }}
            />
            <span>
              SEARCHING {ARCHIVE_TABS.find((t) => t.id === archive)?.label || archive.toUpperCase()} ARCHIVE…
            </span>
          </div>
        ) : s2.found ? (
          <>
            {/* Metadata & navigation bar */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '7px 16px',
                background: 'rgba(0,0,0,0.65)',
                borderBottom: '1px solid rgba(34,197,94,0.18)',
                fontSize: 11,
                fontFamily: 'monospace',
              }}
            >
              <span style={{ color: '#86efac' }}>
                {scene.platform || 'Satellite'}
                {typeof scene.resolution_m === 'number' ? ` · ${scene.resolution_m}m` : ''}
              </span>

              {hasMultiple ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    onClick={() => safeIdx > 0 && setIdx(safeIdx - 1)}
                    disabled={safeIdx === 0}
                    style={safeIdx === 0 ? NAV_BTN_DISABLED : NAV_BTN}
                  >
                    ← PREV
                  </button>
                  <span style={{ color: '#4ade80', fontWeight: 'bold', minWidth: 96, textAlign: 'center' }}>
                    {sceneDateLabel}
                  </span>
                  <button
                    onClick={() => safeIdx < scenes.length - 1 && setIdx(safeIdx + 1)}
                    disabled={safeIdx === scenes.length - 1}
                    style={safeIdx === scenes.length - 1 ? NAV_BTN_DISABLED : NAV_BTN}
                  >
                    NEXT →
                  </button>
                  <span style={{ color: 'rgba(134,239,172,0.55)', fontSize: 10 }}>
                    {safeIdx + 1}/{scenes.length}
                  </span>
                </div>
              ) : (
                <span style={{ color: '#4ade80', fontWeight: 'bold' }}>{sceneDateLabel}</span>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ color: '#86efac' }}>
                  {scene.cloud_cover != null
                    ? `${scene.cloud_cover.toFixed(0)}% cloud`
                    : scene.fallback
                      ? 'fallback imagery'
                      : scene.collection === 'wayback' || scene.collection === 'naip'
                        ? 'clear aerial'
                        : 'cloud unknown'}
                </span>
                {compareBefore ? (
                  <button
                    type="button"
                    onClick={() => setCompareBefore(null)}
                    style={{
                      ...NAV_BTN,
                      background: 'rgba(234,179,8,0.22)',
                      borderColor: 'rgba(250,204,21,0.6)',
                      color: '#fde047',
                    }}
                  >
                    ✕ EXIT COMPARE
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCompareBefore(scene);
                      setComparePct(50);
                    }}
                    title="Pin this pass as BEFORE and pick another date/archive to swipe-compare"
                    style={NAV_BTN}
                  >
                    ⇄ COMPARE
                  </button>
                )}
              </div>
            </div>

            {/* Info/auto-route/fallback banner if present */}
            {s2.message && (
              <div
                style={{
                  padding: '5px 16px',
                  background: 'rgba(120,53,15,0.35)',
                  borderBottom: '1px solid rgba(251,191,36,0.28)',
                  color: '#fde68a',
                  fontSize: 10,
                  fontFamily: 'monospace',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>{s2.message}</span>
                {canQuery && s2.fallback && maxCloud < 100 && (
                  <button
                    type="button"
                    onClick={() => runQuery({ maxCloud: 100 })}
                    style={{ ...NAV_BTN, fontSize: 9, padding: '2px 7px' }}
                  >
                    RETRY ANY CLOUD
                  </button>
                )}
              </div>
            )}

            {/* Clickable dated pass timeline strip */}
            {hasMultiple && (
              <div
                style={{
                  display: 'flex',
                  gap: 5,
                  overflowX: 'auto',
                  padding: '6px 14px',
                  background: 'rgba(0,0,0,0.55)',
                  borderBottom: '1px solid rgba(34,197,94,0.16)',
                  fontFamily: 'monospace',
                }}
              >
                {scenes.map((item, i) => {
                  const active = i === safeIdx;
                  const label = item.datetime?.slice(0, 10) || `#${i + 1}`;
                  return (
                    <button
                      key={`${item.scene_id || label}_${i}`}
                      type="button"
                      onClick={() => setIdx(i)}
                      style={{
                        flexShrink: 0,
                        background: active ? 'rgba(34,197,94,0.3)' : 'rgba(255,255,255,0.04)',
                        border: `1px solid ${active ? 'rgba(74,222,128,0.85)' : 'rgba(34,197,94,0.22)'}`,
                        borderRadius: 4,
                        color: active ? '#dcfce7' : 'rgba(134,239,172,0.7)',
                        fontSize: 10,
                        padding: '2px 7px',
                        cursor: 'pointer',
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Main visual canvas — Single Scene OR Before/After Swipe Compare */}
            {imgUrl || scene.tile_grid ? (
              <div
                style={{
                  flex: 1,
                  minHeight: 340,
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: '#030806',
                  padding: 8,
                }}
              >
                {compareBefore ? (
                  <div
                    style={{
                      position: 'relative',
                      width: 'min(560px, calc(100vh - 320px), 100%)',
                      aspectRatio: '1 / 1',
                      overflow: 'hidden',
                      border: '1px solid rgba(74,222,128,0.35)',
                      borderRadius: 6,
                      userSelect: 'none',
                    }}
                  >
                    {/* AFTER (current scene) base layer */}
                    <div style={{ position: 'absolute', inset: 0 }}>
                      <SceneVisual scene={scene} alt={`After ${sceneDateLabel}`} />
                    </div>
                    {/* BEFORE (pinned scene) clipped layer */}
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        clipPath: `inset(0 ${100 - comparePct}% 0 0)`,
                      }}
                    >
                      <SceneVisual
                        scene={compareBefore}
                        alt={`Before ${compareBefore.datetime?.slice(0, 10) || ''}`}
                      />
                    </div>
                    {/* Vertical swipe divider + centered grab handle */}
                    <div
                      style={{
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        left: `${comparePct}%`,
                        width: 2,
                        background: '#4ade80',
                        boxShadow: '0 0 12px rgba(74,222,128,0.9)',
                        pointerEvents: 'none',
                      }}
                    >
                      <div
                        style={{
                          position: 'absolute',
                          top: '50%',
                          left: '50%',
                          transform: 'translate(-50%, -50%)',
                          background: 'rgba(4,9,7,0.92)',
                          border: '1px solid rgba(74,222,128,0.85)',
                          color: '#86efac',
                          borderRadius: 999,
                          padding: '2px 7px',
                          fontSize: 11,
                          fontFamily: 'monospace',
                          fontWeight: 'bold',
                          boxShadow: '0 0 10px rgba(0,0,0,0.65)',
                        }}
                      >
                        ⇄
                      </div>
                    </div>
                    {/* Corner labels */}
                    <div
                      style={{
                        position: 'absolute',
                        top: 8,
                        left: 8,
                        background: 'rgba(0,0,0,0.78)',
                        border: '1px solid rgba(250,204,21,0.5)',
                        color: '#fde047',
                        fontSize: 10,
                        fontFamily: 'monospace',
                        padding: '2px 7px',
                        borderRadius: 4,
                      }}
                    >
                      PINNED: {compareBefore.datetime?.slice(0, 10) || 'PINNED'} ({compareBefore.platform || ''})
                    </div>
                    <div
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        background: 'rgba(0,0,0,0.78)',
                        border: '1px solid rgba(74,222,128,0.5)',
                        color: '#86efac',
                        fontSize: 10,
                        fontFamily: 'monospace',
                        padding: '2px 7px',
                        borderRadius: 4,
                      }}
                    >
                      COMPARE: {sceneDateLabel} ({scene.platform || ''})
                    </div>
                    {/* Accessible range slider overlay */}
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
                      }}
                    />
                  </div>
                ) : (
                  <div
                    style={{
                      width: 'min(560px, calc(100vh - 320px), 100%)',
                      aspectRatio: '1 / 1',
                      overflow: 'hidden',
                      border: '1px solid rgba(34,197,94,0.25)',
                      borderRadius: 6,
                    }}
                  >
                    <SceneVisual scene={scene} alt={`${scene.platform || 'Sentinel-2'} scene`} />
                  </div>
                )}
                {compareBefore && (
                  <div
                    style={{
                      marginTop: 6,
                      fontSize: 10,
                      fontFamily: 'monospace',
                      color: 'rgba(134,239,172,0.75)',
                    }}
                  >
                    Drag left/right across the image to swipe · pick any other date or archive above to compare
                  </div>
                )}
              </div>
            ) : (
              <div
                style={{
                  padding: '40px 16px',
                  fontSize: 12,
                  color: 'rgba(134,239,172,0.5)',
                  fontFamily: 'monospace',
                  textAlign: 'center',
                }}
              >
                Scene found — no preview available
              </div>
            )}

            {/* Action buttons */}
            {imgUrl && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                  padding: '8px 16px',
                  background: 'rgba(20,83,45,0.3)',
                  borderTop: '1px solid rgba(34,197,94,0.2)',
                }}
              >
                <button
                  type="button"
                  onClick={async () => {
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
                    } else if (imgUrl) {
                      window.open(imgUrl, '_blank', 'noopener,noreferrer');
                    }
                  }}
                  style={ACTION_BTN}
                >
                  ⬇ DOWNLOAD{scene.tile_grid ? ' MOSAIC' : ''}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const blob = await renderSceneToBlob(scene);
                      if (blob && typeof ClipboardItem !== 'undefined') {
                        await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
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
                  style={{
                    ...ACTION_BTN,
                    background: 'rgba(34,197,94,0.15)',
                    borderColor: 'rgba(34,197,94,0.4)',
                  }}
                >
                  {copiedNotice ? '✓ COPIED' : '📋 COPY'}
                </button>
                <a
                  href={imgUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    ...ACTION_BTN,
                    color: '#10b981',
                    background: 'rgba(16,185,129,0.15)',
                    borderColor: 'rgba(16,185,129,0.4)',
                  }}
                >
                  ↗ OPEN FULL RES
                </a>
              </div>
            )}
          </>
        ) : (
          <div
            style={{
              padding: '40px 16px',
              fontSize: 12,
              color: 'rgba(134,239,172,0.5)',
              fontFamily: 'monospace',
              textAlign: 'center',
            }}
          >
            No clear imagery found for this window — try another archive or set CLOUD to ANY.
          </div>
        )}
      </div>
    </div>
  );
}

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownUp, Camera, ChevronDown, ChevronRight, Gauge, Loader2, Navigation, X } from 'lucide-react';
import { buildCctvProxyUrl } from '@/lib/cctvProxy';
import { fetchRouteReport, ROUTE_REPORT_HAS_LIVE_TRAFFIC, ROUTE_REPORT_PRIVACY_NOTE } from '@/lib/routeReportClient';
import { formatDuration, routeBounds, setRouteReport, useRouteReport, type RouteCamera } from '@/lib/routeReport';

function cameraMediaUrl(cam: RouteCamera): string {
  const raw = cam.media_url || '';
  return buildCctvProxyUrl(raw) || raw;
}

function km(v: number): string {
  return v >= 10 ? `${Math.round(v)} km` : `${v.toFixed(1)} km`;
}

/**
 * Route & traffic: type a start and a destination, get old-school driving
 * directions plus the incidents and public traffic cameras along the way.
 * The route is drawn on the map until it is cleared.
 */
export default function RouteReportPanel({
  onFlyTo,
  onFitRoute,
}: {
  onFlyTo?: (lat: number, lng: number) => void;
  /** [west, south, east, north] */
  onFitRoute?: (bounds: [number, number, number, number]) => void;
}) {
  const report = useRouteReport();
  const [from, setFrom] = useState(report?.from.name ?? '');
  const [to, setTo] = useState(report?.to.name ?? '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showSteps, setShowSteps] = useState(false);
  const [openCam, setOpenCam] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(async () => {
    if (!from.trim() || !to.trim() || loading) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError('');
    setOpenCam(null);
    try {
      const next = await fetchRouteReport(from.trim(), to.trim(), ctrl.signal);
      setRouteReport(next);
      const b = routeBounds(next);
      if (onFitRoute && b) onFitRoute([b[0][0], b[0][1], b[1][0], b[1][1]]);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setError((err as Error)?.message || 'Could not build the report.');
    } finally {
      if (abortRef.current === ctrl) setLoading(false);
    }
  }, [from, to, loading, onFitRoute]);

  const clear = () => {
    abortRef.current?.abort();
    setRouteReport(null);
    setError('');
    setOpenCam(null);
  };

  const input =
    'w-full rounded-md border border-[var(--border-primary)] bg-black/40 px-2.5 py-1.5 text-[12px] font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-cyan-500/60 focus:outline-none';

  return (
    <div className="px-3 pb-3 pt-2 text-[12px] text-[var(--text-primary)]">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
        className="space-y-1.5"
      >
        <div className="flex items-center gap-1.5">
          <span className="w-4 text-center text-[10px] font-mono font-bold text-emerald-400">A</span>
          <input className={input} value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Start: place, address or lat,lon" maxLength={200} aria-label="Start" />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-4 text-center text-[10px] font-mono font-bold text-rose-400">B</span>
          <input className={input} value={to} onChange={(e) => setTo(e.target.value)} placeholder="Destination" maxLength={200} aria-label="Destination" />
        </div>
        <div className="flex items-center gap-1.5 pl-5">
          <button
            type="submit"
            disabled={loading || !from.trim() || !to.trim()}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/10 py-1.5 text-[11px] font-mono font-bold tracking-[0.12em] text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <Navigation size={13} />}
            {loading ? 'BUILDING REPORT' : 'GET ROUTE REPORT'}
          </button>
          <button
            type="button"
            title="Swap start and destination"
            aria-label="Swap start and destination"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
            className="grid h-8 w-8 place-items-center rounded-md border border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-cyan-300"
          >
            <ArrowDownUp size={13} />
          </button>
          {report && (
            <button
              type="button"
              title="Clear the route"
              aria-label="Clear the route"
              onClick={clear}
              className="grid h-8 w-8 place-items-center rounded-md border border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-rose-300"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </form>

      {!report && !error && <p className="mt-2 text-[10px] leading-snug text-[var(--text-muted)]">{ROUTE_REPORT_PRIVACY_NOTE}</p>}

      {error && <p className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">{error}</p>}

      {report && (
        <div className="mt-3 space-y-3">
          <div className="rounded-md border border-cyan-500/20 bg-cyan-500/[0.04] px-2.5 py-2">
            <div className="text-[10px] font-mono tracking-[0.14em] text-[var(--text-muted)]">
              {report.from.name} → {report.to.name}
            </div>
            <div className="mt-1 flex items-baseline gap-3 font-mono">
              <span className="text-[15px] font-bold text-cyan-200">{formatDuration(report.route.duration_min)}</span>
              <span className="text-[var(--text-secondary)]">
                {Math.round(report.route.distance_mi)} mi · {Math.round(report.route.distance_km)} km
              </span>
            </div>
            <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">Drive time without traffic.</div>
          </div>

          <section>
            <h4 className="flex items-center gap-1.5 text-[10px] font-mono font-bold tracking-[0.16em] text-amber-300">
              <Gauge size={12} /> LIVE TRAFFIC
            </h4>
            {report.traffic.available ? (
              <p className="mt-1 text-[11.5px]">
                {report.traffic.slow_points
                  ? `Slow or closed at ${report.traffic.slow_points} of ${report.traffic.samples?.length ?? 0} sampled points (marked on the map).`
                  : `Moving near normal speed at all ${report.traffic.samples?.length ?? 0} sampled points.`}{' '}
                <span className="text-[var(--text-muted)]">Source: {report.traffic.source}.</span>
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {ROUTE_REPORT_HAS_LIVE_TRAFFIC
                  ? report.traffic.note || 'Live speeds need your own TomTom key (TOMTOM_API_KEY).'
                  : 'Live speeds are only in the full app. Check the incidents and cameras below.'}
              </p>
            )}
          </section>

          <section>
            <h4 className="flex items-center gap-1.5 text-[10px] font-mono font-bold tracking-[0.16em] text-rose-300">
              <AlertTriangle size={12} /> INCIDENTS AND CLOSURES ({report.incidents.length})
            </h4>
            {report.incidents_note && <p className="mt-1 text-[11px] text-amber-200/80">{report.incidents_note}</p>}
            {report.incidents.length === 0 ? (
              !report.incidents_note && (
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">None reported near the route in the incident feeds.</p>
              )
            ) : (
              <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto styled-scrollbar pr-1">
                {report.incidents.map((inc, i) => (
                  <li key={inc.id ?? i}>
                    <button
                      type="button"
                      onClick={() => onFlyTo?.(inc.lat, inc.lon)}
                      className="w-full rounded px-1.5 py-1 text-left hover:bg-white/5"
                    >
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">km {Math.round(inc.along_km)}</span>{' '}
                      {inc.closure && <span className="font-mono text-[10px] font-bold text-rose-300">CLOSED </span>}
                      {inc.on_route && <span className="font-mono text-[10px] font-bold text-amber-300">ON ROUTE </span>}
                      {inc.road && <span className="font-semibold">{inc.road}: </span>}
                      <span>{(inc.description || inc.type || 'Incident').slice(0, 160)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h4 className="flex items-center gap-1.5 text-[10px] font-mono font-bold tracking-[0.16em] text-cyan-300">
              <Camera size={12} /> CAMERAS ALONG THE ROUTE ({report.cameras.picked.length} of {report.cameras.near_route})
            </h4>
            {report.cameras.picked.length === 0 ? (
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">No public cameras near this route.</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {report.cameras.picked.map((cam, i) => {
                  const open = openCam === i;
                  const url = cameraMediaUrl(cam);
                  return (
                    <li key={cam.id ?? i} className="rounded border border-[var(--border-primary)]">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenCam(open ? null : i);
                          onFlyTo?.(cam.lat, cam.lon);
                        }}
                        className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-white/5"
                      >
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-cyan-500/20 text-[10px] font-mono font-bold text-cyan-200">{i + 1}</span>
                        <span className="flex-1 truncate">{cam.name}</span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">{km(cam.along_km)}</span>
                        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </button>
                      {open && url && (
                        <div className="px-2 pb-2">
                          {cam.media_type === 'image' ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={url} alt={`Traffic camera: ${cam.name}`} referrerPolicy="no-referrer" loading="lazy" className="w-full rounded" />
                          ) : cam.media_type === 'video' && /\.mp4(\?|$)/i.test(cam.media_url || '') ? (
                            <video src={url} autoPlay muted loop playsInline preload="metadata" className="w-full rounded" aria-label={`Traffic camera clip: ${cam.name}`} />
                          ) : (
                            <a href={cam.media_url} target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline">
                              Open the live feed
                            </a>
                          )}
                          {cam.agency && <div className="mt-1 text-[10px] text-[var(--text-muted)]">Camera: {cam.agency}</div>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section>
            <button
              type="button"
              onClick={() => setShowSteps((v) => !v)}
              className="flex items-center gap-1.5 text-[10px] font-mono font-bold tracking-[0.16em] text-[var(--text-secondary)] hover:text-cyan-300"
            >
              {showSteps ? <ChevronDown size={12} /> : <ChevronRight size={12} />} TURN-BY-TURN ({report.route.steps.length})
            </button>
            {showSteps && (
              <ol className="mt-1 max-h-56 list-decimal space-y-1 overflow-y-auto styled-scrollbar pl-6 pr-1 text-[11.5px]">
                {report.route.steps.map((s, i) => (
                  <li key={i}>
                    {s.instruction}
                    {s.distance_km > 0 && <span className="text-[var(--text-muted)]"> · {km(s.distance_km)}</span>}
                  </li>
                ))}
              </ol>
            )}
          </section>

          {report.attribution && (
            <p className="text-[9.5px] leading-snug text-[var(--text-muted)]">{report.attribution.join(' · ')}</p>
          )}
        </div>
      )}
    </div>
  );
}

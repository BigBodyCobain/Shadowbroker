'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import { Gift, X } from 'lucide-react';
import { Layer, Source } from 'react-map-gl/maplibre';
import { useTranslation } from '@/i18n';
import { useDistanceUnit } from '@/lib/distanceUnit';
import { buildSantaTrip, santaAt, santaSeason, santaTrail, type SantaStop, type SantaTrip } from './santaRoute';
import { SANTA_CSS, SantaSleigh } from './SantaSleigh';

const HIDDEN_KEY = 'sb_santa_hidden';

function readHidden(year: number): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === String(year);
  } catch {
    return false;
  }
}

/** The same sizes the phone styles below use. */
const isSmall = (map: maplibregl.Map) =>
  map.getContainer().clientWidth <= 820 || map.getContainer().clientHeight <= 520;

/** Bigger as you zoom in, smaller on a phone. */
function sleighSize(map: maplibregl.Map): number {
  const [small, large] = isSmall(map) ? [210, 330] : [340, 540];
  const f = Math.min(1, Math.max(0, (map.getZoom() - 2) / 4));
  return Math.round(small + (large - small) * f);
}

/** Turn and tilt so he faces the way he is going on screen, never upside down. */
function pose(map: maplibregl.Map, lng: number, lat: number, heading: number): { flip: boolean; tilt: number } | null {
  const rad = Math.PI / 180;
  const from = map.project([lng, lat]);
  const to = map.project([
    lng + (Math.sin(heading * rad) * 0.05) / Math.max(0.05, Math.cos(lat * rad)),
    lat + Math.cos(heading * rad) * 0.05,
  ]);
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  if (!Number.isFinite(dx + dy) || Math.hypot(dx, dy) < 1e-6) return null;
  const climb = Math.atan2(-dy, Math.abs(dx)) / rad;
  // The team is already drawn climbing by about 7 degrees.
  return { flip: dx < 0, tilt: -Math.max(-32, Math.min(32, climb - 7)) };
}

const clock = (ms: number, locale: string) =>
  new Date(ms).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

/** A number with its unit the way each language writes it: "6h", "8,261 mph". */
const amount = (value: number, unit: string, locale: string) =>
  new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: unit.includes('per') ? 'short' : 'narrow',
  }).format(value);

export default function SantaLayer({ map, clicksPassThrough }: { map: maplibregl.Map; clicksPassThrough: boolean }) {
  const [trip] = useState<SantaTrip | null>(() => {
    const season = santaSeason(Date.now());
    return season && buildSantaTrip(season);
  });
  return trip ? <SantaFlight map={map} trip={trip} clicksPassThrough={clicksPassThrough} /> : null;
}

function SantaFlight({ map, trip, clicksPassThrough }: { map: maplibregl.Map; trip: SantaTrip; clicksPassThrough: boolean }) {
  const { t, locale } = useTranslation();
  const [unit] = useDistanceUnit();
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => readHidden(trip.year));
  const [holder] = useState(() => {
    const el = document.createElement('div');
    el.className = 'sb-santa-marker';
    return el;
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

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
      if (Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) < 6) setOpen(true);
    };
    holder.addEventListener('pointerdown', press);
    holder.addEventListener('click', click);
    return () => {
      holder.removeEventListener('pointerdown', press);
      holder.removeEventListener('click', click);
    };
  }, [holder]);

  // The sleigh itself: placed about 30 times a second, straight on the map marker.
  useEffect(() => {
    if (hidden) return;
    const first = santaAt(trip, Date.now());
    const marker = new maplibregl.Marker({ element: holder, anchor: 'center', opacityWhenCovered: '0', subpixelPositioning: true })
      .setLngLat([first.lng, first.lat])
      .addTo(map);
    const resize = () => holder.style.setProperty('--sb-santa-size', `${sleighSize(map)}px`);
    resize();
    map.on('zoom', resize);
    map.on('resize', resize);

    let frame = 0;
    let placed = 0;
    let turned = 0;
    const step = (time: number) => {
      frame = requestAnimationFrame(step);
      if (time - placed < 33) return;
      placed = time;
      const santa = santaAt(trip, Date.now());
      marker.setLngLat([santa.lng, santa.lat]);
      if (time - turned < 400 && turned) return;
      turned = time;
      const facing = pose(map, santa.lng, santa.lat, santa.heading);
      if (!facing) return;
      holder.style.setProperty('--sb-santa-pose', `scaleX(${facing.flip ? -1 : 1}) rotate(${facing.tilt.toFixed(1)}deg)`);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      map.off('zoom', resize);
      map.off('resize', resize);
      marker.remove();
    };
  }, [map, trip, holder, hidden]);

  const santa = santaAt(trip, now);
  // The line grows slowly on screen, so redrawing it every five seconds is plenty.
  const trailTick = Math.floor(now / 5000);
  const trail = useMemo(() => santaTrail(trip, trailTick * 5000), [trip, trailTick]);

  const find = useCallback(() => {
    const at = santaAt(trip, Date.now());
    map.flyTo({
      center: [at.lng, at.lat],
      zoom: Math.max(3.2, Math.min(map.getZoom(), 5)),
      // Clear of the open card: it hangs from the top, or on a phone stands at the bottom.
      offset: [0, isSmall(map) ? -110 : 100],
      duration: 2600,
    });
  }, [map, trip]);

  const setOff = (off: boolean) => {
    setHidden(off);
    try {
      if (off) localStorage.setItem(HIDDEN_KEY, String(trip.year));
      else localStorage.removeItem(HIDDEN_KEY);
    } catch {
      // Private windows may refuse storage; the choice then lasts until the page closes.
    }
  };

  const countries = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: 'region' });
    } catch {
      return null;
    }
  }, [locale]);
  const place = (stop: SantaStop) =>
    stop.country ? (countries?.of(stop.country) ?? stop.country) : t('santa.northPole');

  const until = (ms: number) => {
    const minutes = Math.max(0, Math.ceil((ms - now) / 60_000));
    const inMinutes = amount(minutes % 60, 'minute', locale);
    return minutes >= 60 ? `${amount(Math.floor(minutes / 60), 'hour', locale)}\u00a0${inMinutes}` : inMinutes;
  };
  const total = trip.stops[trip.stops.length - 1].places;
  // Several stops in one country read as a single visit.
  const stillThere = santa.phase === 'delivering' || santa.next?.country === santa.last.country;
  const status = {
    waiting: t('santa.waiting'),
    flying: t('santa.flying'),
    delivering: t('santa.delivering'),
    returning: t('santa.returning'),
  }[santa.phase];

  const speed =
    unit === 'mi'
      ? amount(Math.round(santa.speedKmh / 1.609344), 'mile-per-hour', locale)
      : amount(santa.speedKmh, 'kilometer-per-hour', locale);

  const onButton = () => {
    if (hidden) setOff(false);
    setOpen((was) => hidden || !was);
    if (hidden || !open) find();
  };

  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[10px] tracking-[0.12em] uppercase whitespace-nowrap text-[var(--text-muted)]">{label}</span>
      <span className="text-[12px] text-end text-white tabular-nums">{value}</span>
    </div>
  );

  return (
    <>
      <style>{SANTA_CSS}</style>
      {!hidden && (
        <Source id="santa-trail" type="geojson" data={trail}>
          <Layer
            id="santa-trail-path"
            type="line"
            filter={['==', ['get', 'kind'], 'path']}
            layout={{ 'line-cap': 'round' }}
            paint={{ 'line-color': '#ff5a5a', 'line-width': 1.4, 'line-opacity': 0.4 }}
          />
          <Layer
            id="santa-trail-glow"
            type="line"
            filter={['==', ['get', 'kind'], 'recent']}
            layout={{ 'line-cap': 'round' }}
            paint={{ 'line-color': '#ffd34d', 'line-width': 7, 'line-blur': 6, 'line-opacity': 0.55 }}
          />
          <Layer
            id="santa-trail-recent"
            type="line"
            filter={['==', ['get', 'kind'], 'recent']}
            layout={{ 'line-cap': 'round' }}
            paint={{ 'line-color': '#fff1b8', 'line-width': 2, 'line-dasharray': [0.2, 2.4], 'line-opacity': 0.95 }}
          />
        </Source>
      )}
      {!hidden &&
        createPortal(
          <div className="sb-santa-turn" data-through={clicksPassThrough}>
            <SantaSleigh label={t('santa.title')} />
          </div>,
          holder,
        )}
      {createPortal(
        <div className="sb-santa-panel hud-zone font-mono" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          <button type="button" className="sb-santa-button" data-off={hidden} aria-expanded={open && !hidden} onClick={onButton}>
            <Gift size={14} aria-hidden="true" />
            <span>
              {santa.phase === 'waiting' ? `${t('santa.takeoffIn')} ${until(trip.takeoff)}` : t('santa.title')}
            </span>
          </button>
          {open && !hidden && (
            <section className="sb-santa-card" aria-label={t('santa.title')}>
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[12px] tracking-[0.12em] uppercase text-[#ffd34d]">{status}</strong>
                <button type="button" className="sb-santa-close" aria-label={t('santa.close')} onClick={() => setOpen(false)}>
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
              {santa.phase === 'waiting'
                ? row(t('santa.takeoff'), clock(trip.takeoff, locale))
                : row(t(stillThere ? 'santa.now' : 'santa.lastStop'), place(santa.last))}
              {santa.nextCountry && row(t('santa.nextStop'), <><bdi>{place(santa.nextCountry)}</bdi> · <bdi>{until(santa.nextCountry.arrive)}</bdi></>)}
              {row(t('santa.presents'), santa.delivered.toLocaleString(locale))}
              {row(t('santa.places'), <bdi dir="ltr">{`${santa.done.toLocaleString(locale)} / ${total.toLocaleString(locale)}`}</bdi>)}
              {santa.speedKmh > 0 && row(t('santa.speed'), speed)}
              <div className="mt-1 flex gap-2">
                <button type="button" className="sb-santa-action" onClick={find}>
                  {t('santa.find')}
                </button>
                <button type="button" className="sb-santa-action is-quiet" onClick={() => { setOff(true); setOpen(false); }}>
                  {t('santa.hide')}
                </button>
              </div>
            </section>
          )}
        </div>,
        map.getContainer().parentElement ?? map.getContainer(),
      )}
    </>
  );
}

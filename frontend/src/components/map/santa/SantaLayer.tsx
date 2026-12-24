'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { Gift, X } from 'lucide-react';
import { Layer, Source } from 'react-map-gl/maplibre';
import { useTranslation } from '@/i18n';
import { useDistanceUnit } from '@/lib/distanceUnit';
import { flyToSanta, SantaMarker } from './SantaMarker';
import { loadSantaTrip, santaAt, santaTrail, type SantaStop, type SantaTrip } from './santaRoute';
import { santaSeason } from './santaCalendar';
import { SANTA_CSS } from './SantaSleigh';

const HIDDEN_KEY = 'sb_santa_hidden';

function readHidden(year: number): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === String(year);
  } catch {
    return false;
  }
}

function writeHidden(year: number, hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(HIDDEN_KEY, String(year));
    else localStorage.removeItem(HIDDEN_KEY);
  } catch {
    // Private windows may refuse storage; the choice then lasts until the page closes.
  }
}

const clock = (ms: number, locale: string) =>
  new Date(ms).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

/** A number with its unit the way each language writes it: "6h", "8,261 mph". */
function amount(value: number, unit: string, locale: string): string {
  // Persian has no short forms here, only Latin letters, so it gets the words.
  const unitDisplay = locale === 'fa' ? 'long' : unit.includes('per') ? 'short' : 'narrow';
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay }).format(value);
}

/** Re-renders on every `every` milliseconds and returns the time; stands still when null. */
function useNow(every: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (every === null) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, every);
    return () => window.clearInterval(timer);
  }, [every]);
  return now;
}

export default function SantaLayer({ map, clicksPassThrough }: { map: MapLibreMap; clicksPassThrough: boolean }) {
  const [trip, setTrip] = useState<SantaTrip | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    let stale = false;
    const season = santaSeason(Date.now());
    if (!season) return;
    loadSantaTrip(season).then(
      (built) => !stale && setTrip(built),
      (error) => console.warn('Santa could not plan his trip', error),
    );
    const home = window.setTimeout(() => setOver(true), season.home - Date.now());
    return () => {
      stale = true;
      window.clearTimeout(home);
    };
  }, []);
  if (!trip || over) return null;
  return <SantaFlight map={map} trip={trip} clicksPassThrough={clicksPassThrough} onFail={() => setOver(true)} />;
}

function SantaFlight({
  map,
  trip,
  clicksPassThrough,
  onFail,
}: {
  map: MapLibreMap;
  trip: SantaTrip;
  clicksPassThrough: boolean;
  onFail: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [away, setAway] = useState(false);
  const [hidden, setHidden] = useState(() => readHidden(trip.year));
  const button = useRef<HTMLButtonElement>(null);

  const show = (visible: boolean) => {
    setHidden(!visible);
    writeHidden(trip.year, !visible);
  };
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <>
      <style>{SANTA_CSS}</style>
      {!hidden && <Trail trip={trip} every={away ? 30_000 : 5000} />}
      {!hidden && (
        <SantaMarker
          map={map}
          trip={trip}
          label={t('santa.title')}
          clicksPassThrough={clicksPassThrough}
          onOpen={() => setOpen(true)}
          onAway={setAway}
          onFail={onFail}
        />
      )}
      {createPortal(
        <div className="sb-santa-panel hud-zone font-mono" onKeyDown={(e) => e.key === 'Escape' && open && close()}>
          <button
            ref={button}
            type="button"
            className="sb-santa-button"
            data-off={hidden}
            aria-expanded={open}
            aria-label={hidden ? t('santa.show') : undefined}
            title={hidden ? t('santa.show') : undefined}
            onClick={() => {
              if (hidden) show(true);
              if (!open) flyToSanta(map, trip);
              setOpen(!open);
            }}
          >
            <Gift size={14} aria-hidden="true" />
            {!hidden && <ButtonText trip={trip} />}
          </button>
          {open && (
            <Card
              trip={trip}
              onClose={close}
              onFind={() => flyToSanta(map, trip)}
              onHide={() => {
                show(false);
                close();
              }}
            />
          )}
        </div>,
        map.getContainer().parentElement ?? map.getContainer(),
      )}
    </>
  );
}

function Trail({ trip, every }: { trip: SantaTrip; every: number }) {
  const now = useNow(every);
  const trail = useMemo(() => santaTrail(trip, now), [trip, now]);
  return (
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
  );
}

function useUntil(now: number): (ms: number) => string {
  const { locale } = useTranslation();
  return (ms) => {
    const minutes = Math.max(0, Math.ceil((ms - now) / 60_000));
    const rest = amount(minutes % 60, 'minute', locale);
    return minutes >= 60 ? `${amount(Math.floor(minutes / 60), 'hour', locale)}\u00a0${rest}` : rest;
  };
}

/** A countdown until he leaves, then just his name. */
function ButtonText({ trip }: { trip: SantaTrip }) {
  const { t } = useTranslation();
  const [flying, setFlying] = useState(() => Date.now() >= trip.takeoff);
  const now = useNow(flying ? null : 1000);
  const until = useUntil(now);
  if (!flying && now >= trip.takeoff) setFlying(true);
  return <span>{flying ? t('santa.title') : `${t('santa.takeoffIn')} ${until(trip.takeoff)}`}</span>;
}

function Card({
  trip,
  onClose,
  onFind,
  onHide,
}: {
  trip: SantaTrip;
  onClose: () => void;
  onFind: () => void;
  onHide: () => void;
}) {
  const { t, locale } = useTranslation();
  const [unit] = useDistanceUnit();
  const now = useNow(1000);
  const until = useUntil(now);
  const santa = santaAt(trip, now);
  const total = trip.stops[trip.stops.length - 1].places;

  const countries = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: 'region' });
    } catch {
      return null;
    }
  }, [locale]);
  const place = (stop: SantaStop) => {
    if (!stop.country) return t('santa.northPole');
    // Edge calls it just "Korea", next to a "North Korea" on the same trip.
    if (stop.country === 'KR') return t('santa.southKorea');
    return countries?.of(stop.country) ?? stop.country;
  };

  // Several stops in one country read as a single visit.
  const stillThere = santa.phase === 'delivering' || santa.next?.country === santa.last.country;
  const speed =
    unit === 'mi'
      ? amount(Math.round(santa.speedKmh / 1.609344), 'mile-per-hour', locale)
      : amount(santa.speedKmh, 'kilometer-per-hour', locale);

  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[10px] tracking-[0.12em] uppercase whitespace-nowrap text-[var(--text-muted)]">{label}</span>
      <span className="text-[12px] text-end text-white tabular-nums">{value}</span>
    </div>
  );

  return (
    <section className="sb-santa-card" aria-label={t('santa.title')}>
      <div className="flex items-center justify-between gap-2">
        <strong className="text-[12px] tracking-[0.12em] uppercase text-[#ffd34d]">{t(`santa.${santa.phase}`)}</strong>
        <button type="button" className="sb-santa-close" aria-label={t('santa.close')} onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      {santa.phase === 'waiting'
        ? row(t('santa.takeoff'), clock(trip.takeoff, locale))
        : row(t(stillThere ? 'santa.now' : 'santa.lastStop'), place(santa.last))}
      {santa.nextCountry &&
        row(
          t('santa.nextStop'),
          <>
            <bdi>{place(santa.nextCountry)}</bdi> · <bdi>{until(santa.nextCountry.arrive)}</bdi>
          </>,
        )}
      {row(t('santa.presents'), santa.delivered.toLocaleString(locale))}
      {row(
        t('santa.places'),
        <bdi dir="ltr">{`${santa.done.toLocaleString(locale)} / ${total.toLocaleString(locale)}`}</bdi>,
      )}
      {santa.speedKmh > 0 && row(t('santa.speed'), speed)}
      <div className="mt-1 flex gap-2">
        <button type="button" className="sb-santa-action" onClick={onFind}>
          {t('santa.find')}
        </button>
        <button type="button" className="sb-santa-action is-quiet" onClick={onHide}>
          {t('santa.hide')}
        </button>
      </div>
    </section>
  );
}

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ExternalLink, Globe2, Pause, Play, Radio, Search, Tv, Volume2, VolumeX } from 'lucide-react';
import { FloatingWindow, useFloatingWindowWidth, type WindowRect } from '@/components/FloatingWindow';
import { CctvFullscreenModal } from '@/components/MaplibreViewer/CctvFullscreenModal';
import { useMediaSource } from '@/hooks/useMediaSource';
import {
  closeMediaWindow,
  focusMediaWindow,
  openLiveTvWindow,
  openRadioWindow,
  useMediaWindows,
  type MediaWindow,
  type RadioWindowData,
  type TvWindowData,
} from '@/lib/mediaWindows';
import {
  loadRadioCountries,
  loadRadioStations,
  loadTvGuide,
  localeCountry,
  recallRadio,
  recallTv,
  rememberRadio,
  rememberTv,
} from '@/lib/broadcastGuide';
import type { LiveTvChannel, LiveTvCountry, RadioStation } from '@/types/dashboard';

// Lime, not amber: amber/orange already means "alert" on this dashboard.
const TV_ACCENT = '#a3e635';
const RADIO_ACCENT = '#a78bfa';

function cascadeRect(slot: number, w: number, h: number, corner: 'center' | 'bottom-right' | 'map-left' = 'center'): WindowRect {
  if (typeof window === 'undefined') return { x: 80, y: 80, w, h };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const ww = Math.min(w, vw - 24);
  const hh = Math.min(h, vh - 24);
  const step = 28 * slot;
  if (corner === 'map-left') {
    // Lower left of the open map, clear of the layer panel and the bottom bar.
    const left = vw >= 1100 ? 384 : 12;
    return { x: left + step, y: Math.max(12, vh - hh - 200 - step), w: ww, h: hh };
  }
  if (corner === 'bottom-right') {
    return { x: Math.max(12, vw - ww - 24 - step), y: Math.max(12, vh - hh - 90 - step), w: ww, h: hh };
  }
  return { x: Math.max(12, (vw - ww) / 2 + step), y: Math.max(12, (vh - hh) / 2 + step), w: ww, h: hh };
}

// ─── Searchable dropdown ────────────────────────────────────────────────────

interface PickerOption {
  id: string;
  label: string;
  hint?: string;
}

/** Above every window (maximized ones sit at 99000). */
const PICKER_Z = 99500;
let pickerSeq = 0;

function useFilteredOptions(options: PickerOption[], query: string) {
  return useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint || '').toLowerCase().includes(q));
  }, [options, query]);
}

/**
 * A searchable dropdown. The list is drawn in a portal so a small window
 * never cuts it off, and it opens upward when there is more room above.
 */
function Picker({
  options,
  value,
  onChange,
  accent,
  placeholder,
  icon,
  className = 'flex-1',
  loading = false,
  label,
  buttonHint = true,
  buttonText,
  emptyLabel,
}: {
  options: PickerOption[];
  value: string | null;
  onChange: (id: string) => void;
  accent: string;
  placeholder: string;
  icon: React.ReactNode;
  className?: string;
  loading?: boolean;
  /** accessible name, e.g. "Country" */
  label: string;
  /** show the chosen option's hint on the closed button too */
  buttonHint?: boolean;
  /** short text for the closed button (e.g. a country code in a narrow window) */
  buttonText?: string;
  /** what the closed button says when nothing is chosen */
  emptyLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number } | null>(null);
  const [uid] = useState(() => `sb-picker-${++pickerSeq}`);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.id === value) ?? null;
  const filtered = useFilteredOptions(options, query);

  const measure = useCallback(() => {
    const r = buttonRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const width = Math.max(r.width, 260);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    if (below >= 220 || below >= above) setPlace({ left, width, top: r.bottom + 4, maxH: Math.min(360, below - 44) });
    else setPlace({ left, width, bottom: window.innerHeight - r.top + 4, maxH: Math.min(360, above - 44) });
  }, []);

  useEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.id === value)));
    measure();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!buttonRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Focus the search box once the list is actually on screen (it mounts after measuring).
  const placed = Boolean(place);
  useEffect(() => {
    if (open && placed) inputRef.current?.focus({ preventScroll: true });
  }, [open, placed]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (id: string) => {
    onChange(id);
    setOpen(false);
    buttonRef.current?.focus();
  };
  const disabled = loading || options.length === 0;

  return (
    <div className={`relative min-w-0 ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        title={current ? `${label}: ${current.label}` : label}
        aria-label={`${label}: ${current ? current.label : 'none chosen'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="w-full h-8 flex items-center gap-2 px-2.5 rounded-md bg-black/50 border text-left transition-colors hover:bg-black/70 disabled:opacity-60 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-1"
        style={{ borderColor: open ? accent : `${accent}55`, ['--tw-ring-color' as string]: accent }}
      >
        <span style={{ color: accent }} className="shrink-0">
          {icon}
        </span>
        <span className="min-w-0 truncate text-[12px] text-[var(--text-primary)]" style={{ flex: '1 1 auto' }}>
          {loading ? (
            <span className="text-slate-400">Loading {placeholder.toLowerCase()}…</span>
          ) : current ? (
            buttonText ?? current.label
          ) : (
            <span className="text-slate-400">{emptyLabel ?? `Choose ${placeholder.toLowerCase().replace(/s$/, '')}…`}</span>
          )}
        </span>
        {buttonHint && current?.hint && <span className="hidden sm:inline truncate text-[11px] font-mono text-slate-400" style={{ flex: '0 1000 auto', minWidth: 0 }}>{current.hint}</span>}
        <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} style={{ color: accent }} />
      </button>
      {open &&
        place &&
        createPortal(
          <div
            ref={popRef}
            className="fixed rounded-md border bg-[rgba(6,10,14,0.98)] shadow-2xl overflow-hidden"
            style={{ left: place.left, width: place.width, top: place.top, bottom: place.bottom, zIndex: PICKER_Z, borderColor: `${accent}66` }}
          >
            <div className="flex items-center gap-2 px-2.5 h-9 border-b" style={{ borderColor: `${accent}30` }}>
              <Search size={12} className="text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                value={query}
                role="combobox"
                aria-expanded
                aria-controls={`${uid}-list`}
                aria-activedescendant={filtered[active] ? `${uid}-opt-${active}` : undefined}
                aria-autocomplete="list"
                aria-label={`Search ${placeholder.toLowerCase()}`}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActive((a) => Math.min(filtered.length - 1, a + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActive((a) => Math.max(0, a - 1));
                  } else if (e.key === 'Enter' && filtered[active]) {
                    e.preventDefault();
                    choose(filtered[active].id);
                  } else if (e.key === 'Escape' || e.key === 'Tab') {
                    e.stopPropagation();
                    if (e.key === 'Escape') e.preventDefault();
                    setOpen(false);
                    buttonRef.current?.focus();
                  }
                }}
                placeholder={`Search ${options.length} ${placeholder.toLowerCase()}…`}
                className="flex-1 min-w-0 bg-transparent outline-none text-[12px] text-[var(--text-primary)] placeholder:text-slate-400"
              />
            </div>
            <div ref={listRef} id={`${uid}-list`} role="listbox" aria-label={label} className="overflow-y-auto py-1" style={{ maxHeight: Math.max(120, place.maxH) }}>
              {filtered.map((o, i) => {
                const selected = o.id === value;
                return (
                  <div
                    key={o.id}
                    id={`${uid}-opt-${i}`}
                    data-idx={i}
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(o.id)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12px] cursor-pointer transition-colors"
                    style={{
                      background: i === active ? `${accent}22` : undefined,
                      color: selected ? accent : 'var(--text-primary)',
                    }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: selected ? accent : 'transparent' }} />
                    <span className="flex-1 min-w-0 truncate">{o.label}</span>
                    {o.hint && <span className="shrink-0 text-[11px] font-mono text-slate-400">{o.hint}</span>}
                  </div>
                );
              })}
              {filtered.length === 0 && <div className="px-3 py-3 text-[11px] text-slate-400">Nothing matches “{query}”.</div>}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * The list shown in the window body while nothing is playing yet, so the
 * first pick needs no dropdown at all.
 */
function ChoiceList({
  heading,
  subheading,
  options,
  accent,
  onPick,
  noun,
  currentId,
}: {
  heading: string;
  subheading?: string;
  /** highlight the item that is playing */
  currentId?: string;
  options: PickerOption[];
  accent: string;
  onPick: (id: string) => void;
  noun: string;
}) {
  const [query, setQuery] = useState('');
  const filtered = useFilteredOptions(options, query);
  const listRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const checkMore = useCallback(() => {
    const el = listRef.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
  }, []);
  useEffect(() => {
    checkMore();
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(checkMore);
    ro.observe(el);
    return () => ro.disconnect();
  }, [checkMore, filtered.length]);
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-black/60">
      <div className="flex items-center gap-3 px-3 pt-3 pb-2">
        <div className="min-w-0">
          <div className="text-[12px] text-[var(--text-primary)] truncate">{heading}</div>
          {subheading && <div className="text-[11px] font-mono text-slate-400 truncate">{subheading}</div>}
        </div>
        <div className="ml-auto flex items-center gap-1.5 h-7 px-2 rounded border bg-black/40 w-[44%] min-w-[120px] max-w-[260px]" style={{ borderColor: `${accent}40` }}>
          <Search size={11} className="text-slate-400 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={`Filter ${noun}`}
            placeholder="Filter…"
            className="flex-1 min-w-0 bg-transparent outline-none text-[11px] text-[var(--text-primary)] placeholder:text-slate-400"
          />
        </div>
      </div>
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={listRef}
        onScroll={checkMore}
        role="list"
        aria-label={noun}
        className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 grid gap-1 content-start"
        style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}
      >
        {filtered.map((o) => (
          <div key={o.id} role="listitem">
            <button
              type="button"
              onClick={() => onPick(o.id)}
              aria-current={o.id === currentId ? 'true' : undefined}
              className="w-full flex items-center gap-2 min-h-8 py-1 px-2.5 rounded border bg-white/[0.03] text-left transition-colors hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-1"
              style={{ ['--tw-ring-color' as string]: accent, borderColor: o.id === currentId ? `${accent}88` : 'rgba(255,255,255,0.05)' }}
            >
              <Play size={9} className="shrink-0" style={{ color: accent }} fill="currentColor" />
              <span className="flex-1 min-w-0">
                <span className="block truncate text-[12px] text-[var(--text-primary)]" title={o.label}>
                  {o.label}
                </span>
                {o.hint && <span className="block truncate text-[11px] font-mono text-slate-400">{o.hint}</span>}
              </span>
            </button>
          </div>
        ))}
        {filtered.length === 0 && <div className="px-2 py-3 text-[11px] text-slate-400">Nothing matches “{query}”.</div>}
        {filtered.length > 0 && (
          <div className="col-span-full py-3 text-center text-[11px] font-mono text-slate-400">
            {filtered.length === options.length ? `All ${options.length} ${noun} shown` : `${filtered.length} of ${options.length} ${noun}`}
          </div>
        )}
      </div>
      {/* fade shows there is more below */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-0 right-0 bottom-0 h-10 transition-opacity"
        style={{ opacity: more ? 1 : 0, background: 'linear-gradient(to bottom, transparent, rgba(4,8,12,0.95))' }}
      />
      </div>
    </div>
  );
}

// ─── Live TV window ─────────────────────────────────────────────────────────

function WithWindowWidth({ children }: { children: (width: number) => React.ReactNode }) {
  return <>{children(useFloatingWindowWidth())}</>;
}

/** A feed that has not started after this long counts as failed. */
const STALL_MS = 10000;

function PressPlay({ accent, onPlay, what }: { accent: string; onPlay: () => void; what: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/50">
      <button
        onClick={onPlay}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-md border text-[12px] font-mono tracking-[0.15em] bg-black/70 hover:bg-black/90 focus-visible:outline-none focus-visible:ring-1"
        style={{ borderColor: accent, color: accent, ['--tw-ring-color' as string]: accent }}
      >
        <Play size={12} fill="currentColor" /> PLAY {what}
      </button>
    </div>
  );
}

function TvScreen({
  channel,
  accent,
  muted,
  onNext,
  onStatus,
}: {
  channel: LiveTvChannel;
  accent: string;
  muted: boolean;
  /** move on to the next channel in the list */
  onNext?: () => void;
  onStatus?: (s: 'loading' | 'playing' | 'failed') => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [streamIndex, setStreamIndex] = useState(0);
  const [status, setStatus] = useState<'loading' | 'playing' | 'failed'>('loading');
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    setStreamIndex(0);
    setStatus('loading');
    setBlocked(false);
  }, [channel.id]);

  const nextFeed = useCallback(() => {
    if (streamIndex + 1 < channel.streams.length) {
      setStreamIndex(streamIndex + 1);
      setStatus('loading');
    } else {
      setStatus('failed');
    }
  }, [streamIndex, channel.streams.length]);

  // A feed that hangs without an error moves on instead of spinning forever.
  useEffect(() => {
    if (status !== 'loading' || blocked) return;
    const t = window.setTimeout(nextFeed, STALL_MS);
    return () => window.clearTimeout(t);
  }, [status, blocked, nextFeed]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted, status]);

  useEffect(() => {
    onStatus?.(status);
  }, [onStatus, status]);
  const [buffering, setBuffering] = useState(false);

  // The LIVE badge fades after a few seconds so it doesn't sit on the broadcaster's own graphics.
  const [badgeVisible, setBadgeVisible] = useState(true);
  useEffect(() => {
    if (status !== 'playing') {
      setBadgeVisible(true);
      return;
    }
    const t = window.setTimeout(() => setBadgeVisible(false), 4000);
    return () => window.clearTimeout(t);
  }, [status, streamIndex]);

  const stream = channel.streams[streamIndex] ?? null;
  useMediaSource(videoRef, status === 'failed' ? null : stream?.url ?? null, true, nextFeed, () => setBlocked(true));

  return (
    <div className="group/tv relative flex-1 min-h-0 bg-black">
      {status !== 'failed' && (
        <video
          ref={videoRef}
          controls={status === 'playing'}
          autoPlay
          playsInline
          muted={muted}
          aria-label={`${channel.name} live`}
          onPlaying={() => {
            setBlocked(false);
            setStatus('playing');
            setBuffering(false);
          }}
          onWaiting={() => setBuffering(true)}
          className="absolute inset-0 w-full h-full object-contain bg-black"
        />
      )}
      {status === 'playing' && buffering && (
        <div
          className="absolute top-2 right-2 flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[11px] font-mono tracking-[0.15em] pointer-events-none"
          style={{ color: accent }}
          role="status"
        >
          <span className="w-3 h-3 rounded-full border-2 animate-spin" style={{ borderColor: `${accent}aa`, borderTopColor: 'transparent' }} />
          BUFFERING
        </div>
      )}
      {status === 'loading' && !blocked && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none" role="status">
          <div className="w-6 h-6 rounded-full border-2 animate-spin" style={{ borderColor: `${accent}aa`, borderTopColor: 'transparent' }} />
          <div className="text-[11px] font-mono tracking-[0.2em]" style={{ color: accent }}>
            TUNING {channel.name.toUpperCase()}
            {channel.streams.length > 1 ? ` · FEED ${streamIndex + 1}/${channel.streams.length}` : ''}
          </div>
        </div>
      )}
      {blocked && status !== 'failed' && (
        <PressPlay
          accent={accent}
          what="CHANNEL"
          onPlay={() => {
            setBlocked(false);
            videoRef.current?.play().catch(() => setBlocked(true));
          }}
        />
      )}
      {status === 'failed' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center" role="status">
          <Tv size={26} style={{ color: `${accent}99` }} />
          <div className="text-[12px] text-[var(--text-primary)]">{channel.name} won&apos;t play inside ShadowBroker right now.</div>
          <div className="text-[11px] text-slate-400 max-w-[320px]">
            The broadcaster may block outside players, limit it to their own country, or be off air. Try the next channel, pick another above, or visit the channel&apos;s site.
          </div>
          <div className="flex gap-2">
            {onNext && (
              <button
                type="button"
                onClick={onNext}
                className={ACTION_BTN}
                style={{ borderColor: `${accent}66`, color: accent, ['--tw-ring-color' as string]: accent }}
              >
                TRY NEXT CHANNEL
              </button>
            )}
            {channel.website && (
              <a
                href={channel.website}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-white/15 text-[11px] font-mono text-slate-400 hover:text-white"
              >
                CHANNEL SITE <ExternalLink size={10} />
              </a>
            )}
          </div>
        </div>
      )}
      {status === 'playing' && (
        <div
          className="absolute top-2 left-2 flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-black/60 pointer-events-none transition-opacity duration-700 group-hover/tv:opacity-100"
          style={{ opacity: badgeVisible ? 1 : 0 }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
          <span className="text-[11px] font-mono tracking-[0.2em] text-red-300">LIVE</span>
          {stream?.quality && <span className="text-[11px] font-mono text-white/70">{stream.quality}</span>}
        </div>
      )}
    </div>
  );
}

function MuteButton({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={onToggle}
      title={muted ? 'Unmute' : 'Mute'}
      aria-label={muted ? 'Unmute' : 'Mute'}
      aria-pressed={muted}
      className="h-[26px] w-[26px] flex items-center justify-center rounded text-white/70 hover:text-white hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
    >
      {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
    </button>
  );
}

function LiveDotTitle({ icon, text, live }: { icon: React.ReactNode; text: string; live: boolean }) {
  return (
    <span className="flex items-center gap-2 min-w-0 w-full">
      {live ? <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shrink-0" aria-hidden /> : <span className="shrink-0">{icon}</span>}
      <span className="truncate">{text.toUpperCase()}</span>
    </span>
  );
}

function useLoaded<T>(load: (() => Promise<T>) | null, deps: unknown[]): { value: T | null; error: boolean; retry: () => void } {
  const [state, setState] = useState<{ value: T | null; error: boolean }>({ value: null, error: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!load) {
      setState({ value: null, error: false });
      return;
    }
    let live = true;
    setState((s) => ({ value: s.value, error: false }));
    load().then(
      (value) => live && setState({ value, error: false }),
      () => live && setState({ value: null, error: true }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);
  return { ...state, retry: () => setAttempt((a) => a + 1) };
}

function EmptyState({ icon, title, hint, accent, action }: { icon: React.ReactNode; title: string; hint?: string; accent: string; action?: React.ReactNode }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2 px-6 text-center bg-black/60">
      <span style={{ color: `${accent}aa` }}>{icon}</span>
      <div className="text-[12px] text-[var(--text-primary)]">{title}</div>
      {hint && <div className="text-[11px] text-slate-400 max-w-[300px]">{hint}</div>}
      {action}
    </div>
  );
}

/** How many channels in a row the window passes over by itself when they do not play. */
const MAX_AUTO_SKIPS = 8;

function TvWindow({ win, target }: { win: MediaWindow; target: TvWindowData }) {
  const guide = useLoaded(loadTvGuide, []);
  const countries = useMemo<LiveTvCountry[]>(() => {
    const list = guide.value ?? [];
    if (target.seed && !list.some((c) => c.country === target.seed!.country)) return [target.seed, ...list];
    return list;
  }, [guide.value, target.seed]);

  const pickStart = () => {
    if (target.countryCode) return { cc: target.countryCode, ch: target.channelId ?? null, auto: true };
    const last = recallTv();
    return { cc: last.countryCode || localeCountry(), ch: last.channelId ?? null, auto: false };
  };
  const [countryCode, setCountryCode] = useState<string>(() => pickStart().cc);
  const [playing, setPlaying] = useState<{ cc: string; id: string } | null>(() => {
    const s = pickStart();
    return s.ch ? { cc: s.cc, id: s.ch } : null;
  });
  const [autoFirst, setAutoFirst] = useState<boolean>(() => pickStart().auto);
  // A channel the window chose by itself (a country was picked, not a channel) and that does
  // not play is passed over for the next one. One the user chose is not: it says why instead.
  const skipsLeft = useRef(autoFirst ? MAX_AUTO_SKIPS : 0);
  useEffect(() => {
    const s = pickStart();
    setCountryCode(s.cc);
    if (s.ch || s.auto) setPlaying(s.ch ? { cc: s.cc, id: s.ch } : null);
    setAutoFirst(s.auto);
    skipsLeft.current = s.auto ? MAX_AUTO_SKIPS : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.nonce]);

  const country = countries.find((c) => c.country === countryCode) ?? null;
  // Clicked a country on the map: start its first channel. Opened from the panel: wait for a pick.
  useEffect(() => {
    if (country && autoFirst && !playing && country.channels[0]) setPlaying({ cc: country.country, id: country.channels[0].id });
  }, [country, autoFirst, playing]);
  const playingCountry = playing ? (countries.find((c) => c.country === playing.cc) ?? null) : null;
  const channel = playingCountry?.channels.find((c) => c.id === playing?.id) ?? null;
  const pickChannel = (id: string) => {
    skipsLeft.current = 0;
    setPlaying({ cc: countryCode, id });
  };
  useEffect(() => {
    if (playingCountry && channel) rememberTv(playingCountry.country, channel.id);
    else if (country) rememberTv(country.country, null);
  }, [country, playingCountry, channel]);
  const [tvStatus, setTvStatus] = useState<'loading' | 'playing' | 'failed'>('loading');

  const nextChannel =
    playingCountry && channel && playingCountry.channels.length > 1
      ? () => {
          const list = playingCountry.channels;
          const i = list.findIndex((c) => c.id === channel.id);
          setPlaying({ cc: playingCountry.country, id: list[(i + 1) % list.length].id });
        }
      : undefined;
  const nextRef = useRef(nextChannel);
  nextRef.current = nextChannel;
  const onTvStatus = useCallback((s: 'loading' | 'playing' | 'failed') => {
    setTvStatus(s);
    if (s === 'playing') skipsLeft.current = 0;
    else if (s === 'failed' && skipsLeft.current > 0 && nextRef.current) {
      skipsLeft.current -= 1;
      nextRef.current();
    }
  }, []);
  /** Choosing a country while something is on tunes to that country; from the list, it shows its channels. */
  const pickCountry = (cc: string) => {
    setCountryCode(cc);
    if (playing && playing.cc !== cc) {
      setPlaying(null);
      setAutoFirst(true);
      skipsLeft.current = MAX_AUTO_SKIPS;
    } else setAutoFirst(false);
  };

  const countryOptions = useMemo<PickerOption[]>(
    () =>
      [...countries]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => ({
          id: c.country,
          label: c.name,
          hint: c.channels.some((ch) => ch.works !== false) ? `${c.channel_count} ch` : 'may not play',
        })),
    [countries],
  );
  const channelOptions = useMemo<PickerOption[]>(
    () =>
      (country?.channels ?? []).map((c) => ({
        id: c.id,
        label: c.name,
        hint:
          [
            c.network && c.network.toLowerCase() !== c.name.toLowerCase() ? c.network : null,
            c.streams[0]?.quality,
            c.streams.every((s) => s.geo_blocked) ? 'geo-locked' : c.works === false ? 'may not play' : null,
          ]
            .filter(Boolean)
            .join(' · ') || 'Live stream',
      })),
    [country],
  );
  const loading = !guide.value && !guide.error && countries.length === 0;

  const [muted, setMuted] = useState(false);
  const label = ['Live TV', (playingCountry ?? country)?.name, channel?.name].filter(Boolean).join(', ');

  return (
    <FloatingWindow
      label={label}
      title={
        <span className="flex items-center gap-2 min-w-0 w-full">
          <Tv size={12} className="shrink-0" />
          <span className="truncate min-w-0">
            LIVE TV
            {channel
              ? ` · ${channel.name.toUpperCase()}${playingCountry && playingCountry.country !== countryCode ? ` · ${playingCountry.country}` : ''}`
              : country
                ? ` · ${country.name.toUpperCase()}`
                : ''}
          </span>
        </span>
      }
      minimizedTitle={<LiveDotTitle icon={<Tv size={12} />} text={channel?.name ?? 'Live TV'} live={Boolean(channel) && tvStatus === 'playing'} />}
      headerExtra={channel ? <MuteButton muted={muted} onToggle={() => setMuted((m) => !m)} /> : undefined}
      accent={TV_ACCENT}
      avoidPoint={target.anchor}
      revealKey={target.nonce}
      aspect={{ ratio: 16 / 9, chrome: (w) => (w < 440 ? 84 : 109) }}
      storageKey="sb-window-tv"
      initialRect={cascadeRect(win.slot, 680, Math.round(680 / (16 / 9)) + 109)}
      minWidth={320}
      minHeight={240}
      zIndex={win.z}
      onFocus={() => focusMediaWindow(win.id)}
      onClose={() => closeMediaWindow(win.id)}
    >
      <WithWindowWidth>
        {(width) => {
          const compact = width < 440;
          return (
            <>
              <div className="flex items-center gap-2 px-2 py-2 border-b bg-black/40" style={{ borderColor: `${TV_ACCENT}33` }}>
                <Picker
                  label="Country"
                  buttonHint={false}
                  className={compact ? 'w-[44%] shrink-0' : 'w-[38%] shrink-0'}
                  options={countryOptions}
                  value={country?.country ?? null}
                  onChange={pickCountry}
                  accent={TV_ACCENT}
                  placeholder="Countries"
                  icon={<Globe2 size={13} />}
                  loading={loading}
                />
                {channel ? (
                <Picker
                  key={country?.country ?? 'none'}
                  label="Channel"
                  buttonHint={width >= 560}
                  emptyLabel={
                    country && playingCountry && country.country !== playingCountry.country
                      ? `Pick a ${country.name} channel`
                      : undefined
                  }
                  options={channelOptions}
                  value={playing && playing.cc === countryCode ? playing.id : null}
                  onChange={pickChannel}
                  accent={TV_ACCENT}
                  placeholder="Channels"
                  icon={<Tv size={13} />}
                  loading={loading}
                />
                ) : (
                  <span className="flex-1 min-w-0 truncate text-[11px] font-mono text-slate-400">
                    {loading ? 'Loading channels…' : country ? 'Pick a channel below' : 'Pick a country'}
                  </span>
                )}
              </div>
              {guide.error && countries.length === 0 ? (
                <EmptyState
                  icon={<Tv size={26} />}
                  accent={TV_ACCENT}
                  title="Couldn't load the channel list."
                  hint="The free iptv-org directory didn't answer. Check the connection and try again."
                  action={
                    <button onClick={guide.retry} className={`mt-1 ${ACTION_BTN}`} style={{ borderColor: `${TV_ACCENT}66`, color: TV_ACCENT, ['--tw-ring-color' as string]: TV_ACCENT }}>
                      TRY AGAIN
                    </button>
                  }
                />
              ) : loading ? (
                <EmptyState icon={<Tv size={26} className="animate-pulse" />} accent={TV_ACCENT} title="Loading news channels…" />
              ) : channel ? (
                <TvScreen
                  key={channel.id}
                  channel={channel}
                  accent={TV_ACCENT}
                  muted={muted}
                  onStatus={onTvStatus}
                  onNext={nextChannel}
                />
              ) : !country ? (
                <ChoiceList
                  heading={`${countries.length} countries`}
                  options={countryOptions}
                  accent={TV_ACCENT}
                  noun="countries"
                  onPick={pickCountry}
                />
              ) : (
                <ChoiceList heading={`${country.channel_count} channels · ${country.name}`} subheading="Most carried first" options={channelOptions} accent={TV_ACCENT} noun="channels" onPick={pickChannel} />
              )}
              {!compact && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1 border-t text-[11px] font-mono text-slate-400" style={{ borderColor: `${TV_ACCENT}26` }}>
                  <span className="truncate">
                    {channel
                      ? [playingCountry?.name, channel.network, channel.streams[0]?.quality].filter(Boolean).join(' · ')
                      : 'News channels'}
                  </span>
                  <span className="shrink-0">List: iptv-org</span>
                </div>
              )}
            </>
          );
        }}
      </WithWindowWidth>
    </FloatingWindow>
  );
}

// ─── Radio window ───────────────────────────────────────────────────────────

/** Shared style for the small text buttons in empty and error states. */
const ACTION_BTN =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-mono transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1';

function formatElapsed(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Play/pause, volume and time on air, styled for the dashboard (the audio element stays hidden). */
function RadioControls({
  audioRef,
  stationKey,
  live,
  buffering = false,
  accent,
}: {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  stationKey: string;
  live: boolean;
  buffering?: boolean;
  accent: string;
}) {
  const [paused, setPaused] = useState(false);
  const [volume, setVolume] = useState(1);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    setPaused(false);
  }, [stationKey]);
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onPause = () => setPaused(true);
    const onPlay = () => setPaused(false);
    el.addEventListener('pause', onPause);
    el.addEventListener('play', onPlay);
    return () => {
      el.removeEventListener('pause', onPause);
      el.removeEventListener('play', onPlay);
    };
  }, [audioRef, stationKey]);
  useEffect(() => {
    if (!live || paused) return;
    const t = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(t);
  }, [live, paused]);
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [audioRef, volume, stationKey]);

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => undefined);
    else el.pause();
  };

  return (
    <div className="flex items-center gap-3 h-10 px-2 rounded-md border bg-black/40" style={{ borderColor: `${accent}40` }}>
      <button
        onClick={toggle}
        aria-label={paused ? 'Play' : 'Pause'}
        title={paused ? 'Play' : 'Pause'}
        className="h-7 w-7 shrink-0 flex items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/70"
        style={{ background: accent, color: '#0b0614' }}
      >
        {paused ? <Play size={12} fill="currentColor" /> : <Pause size={12} fill="currentColor" />}
      </button>
      <span className="text-[11px] font-mono tabular-nums tracking-[0.12em]" style={{ color: live && !paused ? accent : 'var(--text-secondary)' }}>
        {paused ? 'PAUSED' : live && buffering ? 'BUFFERING…' : live ? `ON AIR ${formatElapsed(elapsed)}` : 'TUNING…'}
      </span>
      <div className="ml-auto flex items-center gap-2 min-w-0">
        <Volume2 size={13} className="shrink-0 text-slate-400" aria-hidden />
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(e) => setVolume(Number(e.target.value))}
          aria-label="Volume"
          className="w-24 h-1 cursor-pointer"
          style={{ accentColor: accent }}
        />
      </div>
    </div>
  );
}

function RadioWindow({ win, target }: { win: MediaWindow; target: RadioWindowData }) {
  const countriesQ = useLoaded(loadRadioCountries, []);
  const pickStart = () => {
    if (target.station) return { cc: target.station.country || target.countryCode || localeCountry(), id: target.station.id };
    if (target.countryCode) return { cc: target.countryCode, id: null };
    const last = recallRadio();
    return { cc: last.countryCode || localeCountry(), id: last.stationId ?? null };
  };
  const [countryCode, setCountryCode] = useState<string>(() => pickStart().cc);
  // stationId is the requested pick; current is what is on air. Browsing another
  // country's list leaves the station that is playing alone.
  const [stationId, setStationId] = useState<string | null>(() => pickStart().id);
  const [current, setCurrent] = useState<RadioStation | null>(() => target.station ?? null);
  useEffect(() => {
    const s = pickStart();
    setCountryCode(s.cc);
    setStationId(s.id);
    if (target.station) setCurrent(target.station);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.nonce]);

  const stationsQ = useLoaded(countryCode ? () => loadRadioStations(countryCode) : null, [countryCode]);
  const stations = useMemo<RadioStation[]>(() => {
    const list = stationsQ.value ?? [];
    const seed = target.station;
    if (seed && seed.country === countryCode && !list.some((s) => s.id === seed.id)) return [seed, ...list];
    return list;
  }, [stationsQ.value, target.station, countryCode]);
  useEffect(() => {
    if (!stationId) return;
    const s = stations.find((x) => x.id === stationId);
    if (s) setCurrent((c) => (c?.id === s.id ? c : s));
  }, [stationId, stations]);
  useEffect(() => {
    if (current) rememberRadio(current.country || countryCode, current.id);
    else if (countryCode) rememberRadio(countryCode, null);
  }, [countryCode, current]);

  const audioRef = useRef<HTMLAudioElement>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'failed'>('loading');
  const [blocked, setBlocked] = useState(false);
  const [muted, setMuted] = useState(false);
  const [buffering, setBuffering] = useState(false);
  useEffect(() => {
    setStatus('loading');
    setBlocked(false);
    setBuffering(false);
  }, [current?.id]);
  // A station that never starts counts as not answering.
  useEffect(() => {
    if (!current || status !== 'loading' || blocked) return;
    const t = window.setTimeout(() => setStatus('failed'), STALL_MS);
    return () => window.clearTimeout(t);
  }, [current, status, blocked]);
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted, current?.id]);
  useMediaSource(
    audioRef,
    current?.url ?? null,
    Boolean(current?.hls),
    () => setStatus('failed'),
    () => setBlocked(true),
  );

  const countryOptions = useMemo<PickerOption[]>(
    () => (countriesQ.value ?? []).map((c) => ({ id: c.code, label: c.name, hint: c.count.toLocaleString() })),
    [countriesQ.value],
  );
  const countryName = countriesQ.value?.find((c) => c.code === countryCode)?.name ?? countryCode;
  const stationOptions = useMemo<PickerOption[]>(
    () =>
      stations.map((s) => ({
        id: s.id,
        label: s.name,
        hint: [s.state, s.bitrate ? `${s.bitrate}k` : null].filter(Boolean).join(' · ') || s.codec || 'Live stream',
      })),
    [stations],
  );
  const stationsLoading = !stationsQ.value && !stationsQ.error;
  const nameOf = (code?: string | null) => (code ? (countriesQ.value?.find((c) => c.code === code)?.name ?? code) : '');
  const where = current ? [current.state, nameOf(current.country) || countryName].filter(Boolean).join(', ') : '';

  return (
    <FloatingWindow
      label={['Radio', current?.name, current ? nameOf(current.country) || countryName : countryName].filter(Boolean).join(', ')}
      title={
        <span className="flex items-center gap-2 min-w-0 w-full">
          <Radio size={12} className="shrink-0" />
          <span className="truncate min-w-0">
            RADIO
            {current
              ? ` · ${current.name.toUpperCase()}${current.country && current.country !== countryCode ? ` · ${current.country}` : ''}`
              : ` · ${countryName.toUpperCase()}`}
          </span>
        </span>
      }
      minimizedTitle={<LiveDotTitle icon={<Radio size={12} />} text={current?.name ?? 'Radio'} live={status === 'playing' && Boolean(current)} />}
      headerExtra={current ? <MuteButton muted={muted} onToggle={() => setMuted((m) => !m)} /> : undefined}
      accent={RADIO_ACCENT}
      avoidPoint={target.anchor}
      revealKey={target.nonce}
      storageKey="sb-window-radio"
      initialRect={cascadeRect(win.slot, 460, 520, 'map-left')}
      minWidth={300}
      minHeight={300}
      zIndex={win.z}
      onFocus={() => focusMediaWindow(win.id)}
      onClose={() => closeMediaWindow(win.id)}
    >
      <WithWindowWidth>
        {(width) => {
          const compact = width < 440;
          return (
            <>
      <div className="flex items-center gap-2 px-2 py-2 border-b border-violet-500/20 bg-black/40">
        <Picker
          label="Country"
          buttonHint={false}
          className={compact ? 'w-[44%] shrink-0' : 'w-[38%] shrink-0'}
          options={countryOptions}
          value={countryCode}
          onChange={(cc) => {
            setCountryCode(cc);
          }}
          accent={RADIO_ACCENT}
          placeholder="Countries"
          icon={<Globe2 size={13} />}
          loading={!countriesQ.value && !countriesQ.error}
        />
        {current ? (
          <Picker
            key={countryCode}
            label="Station"
            buttonHint={width >= 560}
            emptyLabel={current.country && current.country !== countryCode ? `Pick a ${countryName} station` : undefined}
            options={stationOptions}
            value={stations.some((s) => s.id === current.id) ? current.id : null}
            onChange={setStationId}
            accent={RADIO_ACCENT}
            placeholder="Stations"
            icon={<Radio size={13} />}
            loading={stationsLoading}
          />
        ) : (
          <span className="flex-1 min-w-0 truncate text-[11px] font-mono text-slate-400">
            {stationsLoading ? 'Loading stations…' : 'Pick a station below'}
          </span>
        )}
      </div>
      {!current ? (
        stationsQ.error ? (
          <EmptyState
            icon={<Radio size={24} />}
            accent={RADIO_ACCENT}
            title="Couldn't load stations."
            hint="The Radio Browser directory didn't answer."
            action={
              <button onClick={stationsQ.retry} className={`mt-1 ${ACTION_BTN}`} style={{ borderColor: `${RADIO_ACCENT}66`, color: RADIO_ACCENT, ['--tw-ring-color' as string]: RADIO_ACCENT }}>
                TRY AGAIN
              </button>
            }
          />
        ) : stationsLoading ? (
          <EmptyState icon={<Radio size={24} className="animate-pulse" />} accent={RADIO_ACCENT} title={`Loading stations in ${countryName}…`} />
        ) : stations.length === 0 ? (
          <EmptyState icon={<Radio size={24} />} accent={RADIO_ACCENT} title={`No https stations listed for ${countryName}.`} hint="Pick another country." />
        ) : (
          <ChoiceList heading={`${stations.length} stations · ${countryName}`} subheading="Most played first" options={stationOptions} accent={RADIO_ACCENT} noun="stations" onPick={setStationId} />
        )
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
        <div className="relative shrink-0 flex flex-col gap-3 px-3 pt-4 pb-3 border-b border-violet-500/15">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-12 h-12 shrink-0 rounded-md border border-violet-500/40 bg-violet-950/40 flex items-center justify-center overflow-hidden">
              <Volume2 size={20} className="text-violet-300 absolute" />
              {current.favicon && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={current.favicon}
                  src={current.favicon}
                  alt=""
                  className="relative w-full h-full object-contain bg-violet-950"
                  referrerPolicy="no-referrer"
                  onError={(e) => (e.currentTarget.style.display = 'none')}
                />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[13px] text-white truncate">{current.name}</div>
              <div className="text-[11px] text-slate-400 truncate">{where || 'Unknown location'}</div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-mono">
                {status === 'playing' ? null : status === 'failed' ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="text-amber-300">Station not answering.</span>
                    <button
                      onClick={() => {
                        const i = stations.findIndex((s) => s.id === current.id);
                        const next = stations[(i + 1) % stations.length];
                        if (next) setStationId(next.id);
                      }}
                      className={`${ACTION_BTN} border-violet-400/50 text-violet-200 focus-visible:ring-violet-300`}
                    >
                      TRY NEXT STATION
                    </button>
                  </span>
                ) : blocked ? (
                  <span className="text-violet-300 tracking-[0.2em]">PRESS PLAY</span>
                ) : (
                  <span className="text-violet-300 tracking-[0.2em]">TUNING…</span>
                )}
                {(current.codec || current.bitrate) && (
                  <span className="text-slate-400">{status === 'playing' ? '' : '· '}{[current.codec, current.bitrate ? `${current.bitrate} kbps` : null].filter(Boolean).join(' ')}</span>
                )}
              </div>
            </div>
          </div>
          <audio
            key={current.id}
            ref={audioRef}
            autoPlay
            muted={muted}
            className="hidden"
            onWaiting={() => setBuffering(true)}
            onPlaying={() => {
              setBlocked(false);
              setStatus('playing');
              setBuffering(false);
            }}
          />
          <RadioControls audioRef={audioRef} stationKey={current.id} live={status === 'playing'} buffering={buffering} accent={RADIO_ACCENT} />
          {current.tags && current.tags.length > 0 && (
            <div className="truncate text-[11px] font-mono text-violet-200/80" title={current.tags.join(', ')}>
              {current.tags.join(' · ')}
            </div>
          )}
          {blocked && status !== 'failed' && (
            <PressPlay
              accent={RADIO_ACCENT}
              what="STATION"
              onPlay={() => {
                setBlocked(false);
                audioRef.current?.play().catch(() => setBlocked(true));
              }}
            />
          )}
        </div>
        <ChoiceList
          heading={`More stations · ${countryName}`}
          options={stationOptions}
          accent={RADIO_ACCENT}
          noun="stations"
          onPick={setStationId}
          currentId={current.id}
        />
        </div>
      )}
      {!compact && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1 border-t border-violet-500/15 text-[11px] font-mono text-slate-400">
          <span>List: Radio Browser</span>
          {current?.homepage && (
            <a href={current.homepage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-violet-300">
              Station site <ExternalLink size={9} />
            </a>
          )}
        </div>
      )}
            </>
          );
        }}
      </WithWindowWidth>
    </FloatingWindow>
  );
}

// ─── Host ───────────────────────────────────────────────────────────────────

/** Renders every open TV / radio / CCTV window. Mount once. */
export function MediaWindows() {
  const windows = useMediaWindows();
  return (
    <>
      {windows.map((win) => {
        if (win.kind === 'tv') {
          return <TvWindow key={win.id} win={win} target={win.data} />;
        }
        if (win.kind === 'radio') {
          return <RadioWindow key={win.id} win={win} target={win.data} />;
        }
        return (
          <CctvFullscreenModal
            key={win.id}
            {...win.data}
            slot={win.slot + 1}
            zIndex={win.z}
            onFocus={() => focusMediaWindow(win.id)}
            onClose={() => closeMediaWindow(win.id)}
          />
        );
      })}
    </>
  );
}

export { openLiveTvWindow, openRadioWindow };

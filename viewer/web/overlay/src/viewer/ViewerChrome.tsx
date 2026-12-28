'use client';

import React, { useEffect, useState } from 'react';
import { Eye, Info, X, Target, AlertTriangle, Minus, Wrench, MessagesSquare, ChevronRight, Navigation } from 'lucide-react';
import { VIEWER_LINKS, VIEWER_REPO_URL, type ViewerLinkId } from './config';
import { feedAgeMs, feedIsStale, useFeedStatus } from './feedStatus';
import { SkillButton } from './SkillModal';

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function ageLabel(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** Top-right card: says what this page is, and how fresh the data is. */
export function ViewerHeaderCard({ onAbout, onSkill }: { onAbout: () => void; onSkill?: () => void }) {
  const status = useFeedStatus();
  const now = useNow(1000);
  const age = feedAgeMs(status, now);
  const stale = feedIsStale(status, now);

  return (
    <div className="sb-panel flex-shrink-0 px-3.5 py-3 pointer-events-auto">
      <div className="flex items-center gap-2">
        <Eye size={15} className="text-cyan-400 shrink-0" aria-hidden="true" />
        <span className="sb-title text-cyan-300">PUBLIC VIEWER</span>
        <span className="ml-auto text-[10px] font-mono tracking-[0.14em] text-[var(--text-muted)]">LOOK-ONLY</span>
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11px] font-mono tracking-wider">
        <span
          className={`feed-dot ${!status.loaded ? (status.reachable ? 'feed-dot-stale' : 'feed-dot-offline') : stale ? 'feed-dot-stale' : 'feed-dot-healthy'}`}
          aria-hidden="true"
        />
        <span className="text-[var(--text-muted)]" role="status">
          {!status.loaded
            ? status.reachable
              ? 'Loading map data…'
              : 'Data feed unreachable'
            : stale
              ? `Feed paused · last update ${ageLabel(age ?? 0)}`
              : `Live · updated ${ageLabel(age ?? 0)}`}
        </span>
        <button
          type="button"
          onClick={onAbout}
          className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-mono tracking-[0.14em] uppercase text-cyan-300/90 hover:text-cyan-100 hover:bg-cyan-500/10 transition-colors"
        >
          <Info size={11} aria-hidden="true" />
          About
        </button>
      </div>

      {/* This page is a preview, not the app: say so where everyone sees it. */}
      <button
        type="button"
        onClick={onAbout}
        className="mt-2.5 w-full flex items-center gap-2 rounded-md border border-amber-400/25 bg-amber-400/[0.06] px-2.5 py-1.5 text-left text-[11px] leading-snug text-amber-100/90 hover:border-amber-400/50 hover:bg-amber-400/10 transition-colors"
      >
        <span className="text-amber-400" aria-hidden="true">●</span>
        <span className="flex-1">Public preview. The full app on GitHub does much more.</span>
        <ChevronRight size={13} className="text-amber-300/80 shrink-0" aria-hidden="true" />
      </button>

      {/* Community links: one tile each, opening the project's page on that site. */}
      <nav aria-label="Community links" className="mt-3 grid grid-cols-3 gap-2">
        {VIEWER_LINKS.map((link) => {
          const look = LINK_LOOK[link.id];
          return (
            <a
              key={link.id}
              href={link.href}
              title={link.title}
              aria-label={link.title}
              target="_blank"
              rel="noopener noreferrer"
              className="sb-link-tile group relative flex flex-col items-center gap-1.5 rounded-lg border px-1 pt-2.5 pb-2 transition-all duration-200 hover:-translate-y-0.5"
              style={{ '--tile': look.color } as React.CSSProperties}
            >
              <span className="sb-link-tile-icon grid place-items-center w-8 h-8 rounded-full transition-transform duration-200 group-hover:scale-110">
                {look.icon}
              </span>
              <span className="text-[9.5px] font-mono font-bold tracking-[0.14em] uppercase text-[var(--text-primary)] group-hover:text-white">
                {link.label}
              </span>
            </a>
          );
        })}
      </nav>
      {onSkill && <SkillButton onOpen={onSkill} />}
      <style>{`
        .sb-link-tile {
          border-color: color-mix(in srgb, var(--tile) 26%, transparent);
          background: linear-gradient(180deg, color-mix(in srgb, var(--tile) 12%, transparent), color-mix(in srgb, var(--tile) 3%, transparent));
        }
        .sb-link-tile:hover, .sb-link-tile:focus-visible {
          border-color: color-mix(in srgb, var(--tile) 70%, transparent);
          box-shadow: 0 0 0 1px color-mix(in srgb, var(--tile) 25%, transparent), 0 6px 18px -8px var(--tile);
          outline: none;
        }
        .sb-link-tile-icon {
          color: var(--tile);
          background: color-mix(in srgb, var(--tile) 16%, transparent);
        }
        @media (prefers-reduced-motion: reduce) {
          .sb-link-tile, .sb-link-tile-icon { transition: none; transform: none !important; }
        }
      `}</style>
    </div>
  );
}

function BrandIcon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

const DISCORD_PATH =
  'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z';
const GITHUB_PATH =
  'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12';

/** Each tile's accent colour and icon. */
const LINK_LOOK: Record<ViewerLinkId, { color: string; icon: React.ReactNode }> = {
  discord: { color: '#7b88ff', icon: <BrandIcon path={DISCORD_PATH} /> },
  github: { color: '#dbe7f7', icon: <BrandIcon path={GITHUB_PATH} /> },
  discussions: { color: '#45d8ff', icon: <MessagesSquare size={16} aria-hidden="true" /> },
};

/** Top-center banner shown when the published data stopped updating. */
export function StaleBanner() {
  const status = useFeedStatus();
  const now = useNow(5000);
  if (!status.loaded) {
    if (status.reachable) return null;
    return (
      <div role="status" className="sb-offline-toast absolute top-5 left-1/2 -translate-x-1/2 z-[9000] flex items-center gap-2 px-4 py-2">
        <span className="sb-alert-dot text-[#ff3b5c] shrink-0" aria-hidden="true" />
        <span className="sb-prose text-[12.5px] text-[#ffc2cd]">The data feed can&apos;t be reached right now. Retrying…</span>
      </div>
    );
  }
  if (!feedIsStale(status, now)) return null;
  const age = feedAgeMs(status, now) ?? 0;
  return (
    <div role="status" className="sb-offline-toast absolute top-5 left-1/2 -translate-x-1/2 z-[9000] flex items-center gap-2 px-4 py-2">
      <span className="sb-alert-dot text-[#ffb020] shrink-0" aria-hidden="true" />
      <span className="flex items-baseline gap-x-3 gap-y-0.5 flex-wrap">
        <span className="font-[family-name:var(--font-display)] text-[13px] font-bold tracking-[0.14em] text-[#ffb020] whitespace-nowrap">
          FEED PAUSED
        </span>
        <span className="sb-prose text-[12.5px] text-[#ffe2ad]">
          Positions shown are from {ageLabel(age)}, not live.
        </span>
      </span>
    </div>
  );
}

type ViewerToolId = 'scm' | 'cyber' | 'route';
const VIEWER_TOOLS: { id: ViewerToolId; name: string; Icon: typeof Target; tint: string }[] = [
  { id: 'scm', name: 'SUPPLY CHAIN', Icon: Target, tint: 'text-cyan-400' },
  { id: 'cyber', name: 'CYBER THREATS', Icon: AlertTriangle, tint: 'text-amber-400' },
  { id: 'route', name: 'ROUTE & TRAFFIC', Icon: Navigation, tint: 'text-emerald-400' },
];

/** The viewer's tools: two reference lists and the route report. The owner tools (Shodan, Recon, AI) are not in the viewer. */
export function ViewerToolsPanel({ panels }: { panels: Record<ViewerToolId, React.ReactNode> }) {
  const [active, setActive] = useState<ViewerToolId | null>(null);
  const current = VIEWER_TOOLS.find((tool) => tool.id === active);
  return (
    <div className="sb-panel sb-tools pointer-events-auto shrink-0 overflow-hidden">
      <div
        className={`flex items-center gap-2 px-3 py-2 bg-[rgba(var(--sb-accent-rgb),0.035)] ${active ? 'border-b border-[var(--border-primary)]' : ''}`}
      >
        <Wrench size={15} className="text-cyan-400 shrink-0" />
        <span className="sb-title text-cyan-300">TOOLS</span>
        <div role="tablist" aria-label="Viewer tools" className="ml-auto flex items-center gap-1">
          {VIEWER_TOOLS.map(({ id, name, Icon, tint }) => {
            const on = active === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={name}
                title={name}
                onClick={() => setActive((prev) => (prev === id ? null : id))}
                className={`grid place-items-center w-8 h-8 rounded-lg border transition-colors ${
                  on
                    ? 'border-[rgba(var(--sb-accent-rgb),0.55)] bg-[rgba(var(--sb-accent-rgb),0.14)]'
                    : 'border-transparent hover:border-[var(--border-primary)] hover:bg-white/5'
                }`}
              >
                <Icon size={15} className={`${tint} ${on ? '' : 'opacity-80'}`} />
              </button>
            );
          })}
        </div>
      </div>
      {current && (
        <div className="flex items-center justify-between px-3 pt-2.5">
          <span className="text-[11px] font-mono font-bold tracking-[0.16em] text-[var(--text-secondary)]">
            {current.name}
          </span>
          <button
            type="button"
            onClick={() => setActive(null)}
            aria-label={`Close ${current.name.toLowerCase()}`}
            title="Close"
            className="text-cyan-400 hover:text-cyan-200 p-0.5 rounded-md transition-colors"
          >
            <Minus size={15} />
          </button>
        </div>
      )}
      {VIEWER_TOOLS.map(({ id }) => (
        <div key={id} className={active === id ? '' : 'hidden'}>
          {panels[id]}
        </div>
      ))}
    </div>
  );
}

const SOURCES: { name: string; what: string; href: string }[] = [
  { name: 'adsb.lol', what: 'Aircraft positions (ODbL)', href: 'https://adsb.lol' },
  { name: 'OpenSky Network', what: 'Aircraft positions', href: 'https://opensky-network.org' },
  { name: 'Data: AvioADSB (CC BY-NC 4.0)', what: 'Oceanic & remote ADS-C aircraft positions (non-commercial)', href: 'https://avioadsb.org' },
  { name: 'adsb.fi', what: 'Remote Africa, Eurasia & oceanic-island ADS-B gap-fill', href: 'https://adsb.fi' },
  { name: 'Airframes.io', what: 'Optional SATCOM/HFDL/ACARS datalink enrichment', href: 'https://airframes.io' },
  { name: 'FAA SWIM SCDS (TFMS)', what: 'Oceanic & en-route flight tracks (non-operational)', href: 'https://portal.swim.faa.gov' },
  { name: 'AISStream', what: 'Ship positions', href: 'https://aisstream.io' },
  { name: 'CelesTrak', what: 'Satellite orbits', href: 'https://celestrak.org' },
  { name: 'USGS', what: 'Earthquakes', href: 'https://earthquake.usgs.gov' },
  { name: 'NASA FIRMS / GIBS', what: 'Fires and satellite imagery', href: 'https://earthdata.nasa.gov' },
  { name: 'GDELT Project', what: 'Global incidents', href: 'https://www.gdeltproject.org' },
  { name: 'Meshtastic map (Liam Cottle)', what: 'Public mesh node positions', href: 'https://meshtastic.liamcottle.net' },
  { name: 'APRS-IS', what: 'Amateur radio station positions (a few regions, listen-only)', href: 'https://www.aprs-is.net' },
  { name: 'NASA OPERA / Alaska Satellite Facility', what: 'Satellite radar: surface-water and land-change products, Sentinel-1 passes', href: 'https://www.jpl.nasa.gov/go/opera' },
  { name: 'KiwiSDR / OpenMHZ', what: 'Receiver and scanner locations; you listen on their sites', href: 'http://kiwisdr.com' },
  { name: 'Public traffic agencies', what: 'Road cameras, loaded from each agency directly', href: 'https://github.com/BigBodyCobain/Shadowbroker' },
  { name: 'OpenFreeMap / OpenMapTiles / OpenStreetMap', what: 'Basemap', href: 'https://openfreemap.org' },
  { name: 'Esri World Imagery', what: 'Satellite basemap', href: 'https://www.esri.com' },
  {
    name: 'Sentinel-2, Landsat (1982–present) & NAIP via Microsoft Planetary Computer',
    what: 'Right-click 44-year satellite Time Machine (Copernicus Sentinel-2, USGS/NASA Landsat, USDA NAIP)',
    href: 'https://planetarycomputer.microsoft.com/dataset/sentinel-2-l2a',
  },
  {
    name: 'Esri World Imagery Wayback (2014–present)',
    what: 'Right-click historical sub-meter satellite snapshots',
    href: 'https://livingatlas.arcgis.com/wayback/',
  },
  {
    name: 'Photon (komoot / OpenStreetMap)',
    what: 'Address, city, and country search in the LOCATE and search bars',
    href: 'https://photon.komoot.io',
  },
  { name: 'Wikipedia', what: 'Summaries (CC BY-SA)', href: 'https://www.wikipedia.org' },
];

/** What the public map has, next to what only the full app has. Keep both short. */
const ON_THIS_MAP: string[] = [
  'A copy of the public layers, refreshed every few minutes',
  'Pan, zoom, filter and switch layers',
  'Right-click any spot for the 44-year Satellite Time Machine (Sentinel-2, Landsat back to 1982, Wayback HD, NAIP)',
  'Search addresses, countries, cities, coordinates, and live assets in either search bar',
  'Two reference lists: supply chain and cyber threats',
];
const ONLY_IN_FULL_APP: string[] = [
  'Live data straight from the sources, with your own areas and regions',
  'Every layer, including Shodan, Telegram OSINT, Sentinel Hub and AI intel pins',
  'Recon toolkit, AI analysis, and country dossiers on right-click',
  'Tune KiwiSDR receivers and scanners inside the app',
  'Mesh radio chat, the InfoNet testnet, and AI agents that can act on the map',
  'Your own API keys, data sources and settings',
];

/** What this page is, what it cannot do, and where the data comes from. */
export function AboutModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[9500] flex items-start sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="About the public viewer"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Header and button stay put; only the middle scrolls. On a phone it fills the screen from the top. */}
      <div className="sb-panel sb-about w-full max-w-[640px] flex flex-col pointer-events-auto">
        <div className="flex items-center gap-3 px-5 pt-4 pb-3 border-b border-[var(--border-primary)]">
          <h2 className="sb-title text-cyan-300 text-[15px]">SHADOWBROKER LIVE MAP</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="ml-auto grid place-items-center w-10 h-10 -mr-2 text-cyan-400 hover:text-cyan-200 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="sb-about-body flex-1 min-h-0 overflow-y-auto styled-scrollbar px-5 py-4">
          <ul className="space-y-2.5 text-[14px] leading-snug text-[var(--text-primary)]">
            <li className="flex gap-2.5">
              <span className="text-emerald-400" aria-hidden="true">●</span>
              <span>A live public map of aircraft, ships, satellites and world events.</span>
            </li>
            <li className="flex gap-2.5">
              <span className="text-emerald-400" aria-hidden="true">●</span>
              <span>Look-only. Nothing here can send, post or change anything.</span>
            </li>
            <li className="flex gap-2.5">
              <span className="text-amber-400" aria-hidden="true">●</span>
              <span>Positions come from public broadcasts and can be late or wrong. Not for navigation or safety.</span>
            </li>
          </ul>

          {/* The map is a preview of the app, not a copy of it. */}
          <section aria-label="This map and the full app" className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-cyan-400/20 bg-cyan-400/[0.04] px-3.5 py-3">
              <h3 className="text-[11px] font-mono font-bold tracking-[0.16em] text-cyan-300">ON THIS MAP</h3>
              <ul className="mt-2 space-y-1.5 text-[12.5px] leading-snug text-[var(--text-primary)]">
                {ON_THIS_MAP.map((item) => (
                  <li key={item} className="flex gap-2">
                    <span className="text-cyan-400" aria-hidden="true">·</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-amber-400/25 bg-amber-400/[0.05] px-3.5 py-3">
              <h3 className="text-[11px] font-mono font-bold tracking-[0.16em] text-amber-300">ONLY IN THE FULL APP</h3>
              <ul className="mt-2 space-y-1.5 text-[12.5px] leading-snug text-[var(--text-primary)]">
                {ONLY_IN_FULL_APP.map((item) => (
                  <li key={item} className="flex gap-2">
                    <span className="text-amber-400" aria-hidden="true">·</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <a
                href={VIEWER_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-mono font-bold tracking-wider text-amber-200 hover:text-white"
              >
                Get the full app on GitHub (free, runs on your computer)
                <ChevronRight size={13} aria-hidden="true" />
              </a>
            </div>
          </section>

          <details className="mt-4 text-[13px] text-[var(--text-primary)]">
            <summary className="cursor-pointer select-none text-[11px] font-mono font-bold tracking-[0.16em] uppercase text-cyan-300">
              More about this map and its sources
            </summary>
            <div className="sb-prose mt-3 space-y-3 leading-relaxed">
              <p>
                The data is a copy that refreshes every few minutes. You can pan, zoom, filter and switch layers; those
                choices stay in your browser.
              </p>
              <p>
                On a computer, right-click anywhere on the map to open the 44-year Satellite Time Machine (Sentinel-2,
                Landsat back to 1982, Esri Wayback HD, and US NAIP aerials), or search addresses and countries directly
                in the search and LOCATE bars. Your browser queries those open archives directly.
              </p>
              <p>
                This page has no connection to the machine that gathers the data: it only downloads finished data
                files.
              </p>
            </div>
            <h3 className="mt-4 text-[11px] font-mono font-bold tracking-[0.16em] text-[var(--text-secondary)]">
              DATA SOURCES
            </h3>
            <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[12px]">
              {SOURCES.map((s) => (
                <li key={s.name} className="flex flex-col">
                  <a href={s.href} target="_blank" rel="noopener noreferrer" className="text-cyan-300 hover:text-cyan-100">
                    {s.name}
                  </a>
                  <span className="text-[var(--text-muted)]">{s.what}</span>
                </li>
              ))}
            </ul>
          </details>
        </div>

        <div className="px-5 pt-3 pb-4 border-t border-[var(--border-primary)]">
          <button type="button" onClick={onClose} className="sb-about-go w-full rounded-xl py-3.5 text-[14px] font-mono font-bold tracking-[0.12em] uppercase">
            Got it, show me the map
          </button>
        </div>
      </div>
      <style>{`
        .sb-about { max-height: 86vh; max-height: 86dvh; }
        .sb-about-go { color: #00210f; background: linear-gradient(135deg, #9dffd6, #2cf5a0 55%, #10b877); box-shadow: 0 10px 34px -14px rgba(44, 245, 160, 0.9); }
        .sb-about-go:hover, .sb-about-go:focus-visible { filter: brightness(1.08); outline: none; }
        @media (max-width: 639px) {
          .sb-about { max-height: 100vh; max-height: 100dvh; border-radius: 0 0 16px 16px; padding-top: env(safe-area-inset-top, 0px); }
        }
      `}</style>
    </div>
  );
}

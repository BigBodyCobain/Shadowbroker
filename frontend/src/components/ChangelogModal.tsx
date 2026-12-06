'use client';

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from '@/lib/motion';
import {
  X,
  Network,
  KeyRound,
  Shield,
  Bug,
  Heart,
  Radar,
  Layers,
  Palette,
  Mic,
  Camera,
  Globe,
} from 'lucide-react';

const CURRENT_VERSION = '0.9.86';
const STORAGE_KEY = `shadowbroker_changelog_v${CURRENT_VERSION}`;
const RELEASE_TITLE = 'Infonet Comms Live + New Look + Voice Agent + 32K Cameras';

const HEADLINE_FEATURES = [
  {
    icon: <Network size={20} className="text-cyan-400" />,
    accent: 'cyan' as const,
    title: 'Infonet: Private Comms That Work',
    subtitle:
      'Gates and end-to-end encrypted DMs now work between any two nodes, fresh installs included, over Tor by default and with no admin login (#758, #760, #761, #762).',
    details: [
      'Communication: DMs and gate posts deliver in both directions between nodes that only reach each other over Tor, even when neither knows the other. Secure mail sessions survive a restart on either side, and gate invites bring other nodes into a room (#621).',
      'Privacy: message content is end-to-end encrypted on every route. Tor hides your IP address by default. Opt-in Maximum Privacy sends only over Reticulum inside Tor, which makes senders harder to match to recipients (#758). Compare SAS words to verify a contact.',
      'Honest limits: this is still unaudited testnet code. Gate id, timing and sender tags stay visible, anyone holding a gate key reads that room, and it does not protect against a global network observer or a compromised computer.',
    ],
    callToAction: 'TERMINAL → ACTIVATE WORMHOLE',
  },
  {
    icon: <Palette size={20} className="text-purple-400" />,
    accent: 'purple' as const,
    title: 'New Look, Matched to shadowbroker.dev',
    subtitle:
      'The dashboard now shares the website’s look: deep-navy glass panels, new type, cyan accents and the new logo (#690, #711).',
    details: [
      'VIEW → Display adds EO, FLIR, NVG and CRT sensor modes that re-tint the interface and grade the map, plus basemap, map tone and HUD colour options.',
      'Shodan, Recon, Supply Chain, Cyber Threats and AI Intel share one tabbed TOOLS card, so Data Layers gets the full column.',
      'Map callouts stay clear of the side rails and banners, labels declutter, and the HUD scales properly at 1440p and 4K.',
    ],
    callToAction: 'VIEW → DISPLAY',
  },
  {
    icon: <Mic size={20} className="text-cyan-400" />,
    accent: 'cyan' as const,
    title: 'Voice Agent + Mission Workspace',
    subtitle:
      'Talk to the AI agent with push-to-talk, and keep longer tasks in a saved mission workspace (#690).',
    details: [
      'Realtime speech with a Gemini Live provider, a model picker and spending budgets.',
      'Saved missions keep their objective, use specialist roles, and ask before acting.',
      'The agent can fly the map, zoom to what it finds and switch layers (#485, #488, #493). OpenClaw is now called “AI Agent” in the app (#618).',
    ],
    callToAction: 'HOLD V → VOICE CONSOLE',
  },
];

const NEW_FEATURES = [
  {
    icon: <Camera size={18} className="text-cyan-400" />,
    title: '~32,000 More CCTV Cameras',
    desc: 'Keyless public road-camera feeds across the US, Canada, Europe and Asia-Pacific (#710, #730).',
  },
  {
    icon: <Shield size={18} className="text-green-400" />,
    title: 'Threat Intel Sources',
    desc: 'Malware C2 adds ViriBack and C2IntelFeeds (#730); sanctions now index US lists beyond the SDN (#734).',
  },
  {
    icon: <Radar size={18} className="text-amber-400" />,
    title: 'Radar Watch Areas + APRS Regions',
    desc: 'The Radar layer works on a fresh install with built-in watch areas; APRS can listen to extra regions (#742, #743).',
  },
  {
    icon: <Globe size={18} className="text-purple-400" />,
    title: 'Offline IP Geolocation',
    desc: 'Recon locates IPs from a local DB-IP Lite database, so lookups are never sent to anyone (#753).',
  },
  {
    icon: <Radar size={18} className="text-cyan-400" />,
    title: 'Route & Traffic Report',
    desc: 'Directions with the incidents, closures and cameras along the way, plus a keyless traffic-incidents layer (#774).',
  },
  {
    icon: <Layers size={18} className="text-cyan-400" />,
    title: 'Home Dashboard Widget',
    desc: '/api/summary gives start pages like Homepage the threat level and headline counts (#665).',
  },
  {
    icon: <KeyRound size={18} className="text-green-400" />,
    title: 'Security & Signed Updates',
    desc: 'Endpoint and local-request hardening (#515, #737), and ZIP installs now verify signed releases (#764).',
  },
];

const BUG_FIXES = [
  'v0.9.86: the desktop app starts again (it stopped with “the bundled local backend failed to launch”). Reticulum checks the bundled privacy-core instead of blocking startup.',
  'Wormhole stuck at “not ready” after a slow first Tor start (#763).',
  'Keyless default map restored; CCTV and correlation overlays render again (#592, #615).',
  'Clicking a ship opens the right vessel; stale aircraft no longer fly across the map (#616, #619).',
  'Right-click dossier shows recent Sentinel-2 scenes (#617).',
  'Empty cyber-threats layer and false AIS outage notices (#683).',
  'APRS-IS load bounded, with fallback to another server (#534, #743).',
  'Map data filters apply to carriers, aircraft and yacht labels (#558–#562).',
  'Liveuamap enrichment and layer restart sync restored (#518, #529).',
];

type ChangelogContributor = {
  name: string;
  desc: string;
  pr?: string;
};

const CONTRIBUTORS: ChangelogContributor[] = [
  {
    name: 'Sylvester Kaczmarek',
    desc: 'Infonet, agent and store hardening',
    pr: '#491, #492, #506–#514',
  },
  {
    name: 'C3B2W23',
    desc: 'Map filter fixes and CARTO basemap key',
    pr: '#558–#562',
  },
  {
    name: 'Ethan Morchy',
    desc: 'Agent map control: fly-to, locate zoom, layer overrides',
    pr: '#485, #488, #493',
  },
  {
    name: 'esmaeelE',
    desc: 'stop.sh, markets ticker offline state, OSM fixes',
    pr: '#693, #708, #709',
  },
  {
    name: 'Beau Boorman',
    desc: 'Layer pin guard, failure logging, AIS stream reconcile',
    pr: '#666',
  },
  {
    name: 'Matthew Busel',
    desc: 'US sanctions lists beyond the SDN',
    pr: '#734',
  },
  {
    name: 'Clint Bodungen',
    desc: 'Fleet key lookups off the event loop',
    pr: '#582',
  },
  {
    name: 'Piero Maddaleni',
    desc: 'Amtraker API terms compliance',
    pr: '#591',
  },
  {
    name: 'kriptoburak',
    desc: 'Opt-in Xquik news search source',
  },
];

/** A brand-new install has nothing to catch up on; skip this version's notes. */
export function markChangelogSeen() {
  try {
    localStorage.setItem(STORAGE_KEY, 'true');
  } catch {
    /* storage unavailable: the modal just shows once more */
  }
}

export function useChangelog() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const seen = localStorage.getItem(STORAGE_KEY);
    if (!seen) setShow(true);
  }, []);
  return { showChangelog: show, setShowChangelog: setShow };
}

interface ChangelogModalProps {
  onClose: () => void;
}

const ChangelogModal = React.memo(function ChangelogModal({ onClose }: ChangelogModalProps) {
  const handleDismiss = () => {
    localStorage.setItem(STORAGE_KEY, 'true');
    onClose();
  };

  // Escape closes it like the other dialogs
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') handleDismiss(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AnimatePresence>
      <motion.div
        key="changelog-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[10000]"
        onClick={handleDismiss}
      />
      <motion.div
        key="changelog-modal"
        initial={{ opacity: 0, scale: 0.9, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 20 }}
        transition={{ type: 'spring', damping: 25, stiffness: 300 }}
        className="fixed inset-0 z-[10001] flex items-center justify-center pointer-events-none"
      >
        <div
          className="w-[700px] max-h-[90vh] sb-panel sb-modal pointer-events-auto flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="p-5 pb-3 border-b border-[var(--border-primary)]/80">
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-3">
                  <div className="px-2.5 py-1 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-xs font-mono font-bold text-cyan-400 tracking-widest">
                    v{CURRENT_VERSION}
                  </div>
                  <h2 className="sb-modal-title">
                    WHAT&apos;S NEW
                  </h2>
                </div>
                <p className="text-[11px] text-cyan-500/70 font-mono tracking-widest mt-1">
                  {RELEASE_TITLE.toUpperCase()}
                </p>
              </div>
              <button
                onClick={handleDismiss}
                aria-label="Close"
                className="w-8 h-8 rounded-lg border border-[var(--border-primary)] hover:border-red-500/50 flex items-center justify-center text-[var(--text-muted)] hover:text-red-400 transition-all hover:bg-red-950/20"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto styled-scrollbar sb-scroll-fade p-5 space-y-5">
            {HEADLINE_FEATURES.map((h, idx) => {
              const isPurple = h.accent === 'purple';
              const cardClass = isPurple
                ? 'rounded-xl border border-purple-500/30 bg-purple-950/20 p-4 space-y-3'
                : 'rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-4 space-y-3';
              const iconWrapClass = isPurple
                ? 'w-9 h-9 rounded-lg border border-purple-500/40 bg-purple-500/10 flex items-center justify-center flex-shrink-0'
                : 'w-9 h-9 rounded-lg border border-cyan-500/40 bg-cyan-500/10 flex items-center justify-center flex-shrink-0';
              const titleClass = isPurple
                ? 'font-[family-name:var(--font-display)] text-[16px] text-purple-200 font-semibold tracking-[0.02em]'
                : 'font-[family-name:var(--font-display)] text-[16px] text-cyan-200 font-semibold tracking-[0.02em]';
              const subtitleClass = isPurple
                ? 'sb-prose text-[12.5px] text-purple-300/80 mt-0.5'
                : 'sb-prose text-[12.5px] text-cyan-300/80 mt-0.5';
              const ctaClass = isPurple
                ? 'text-[11px] font-mono text-purple-400 tracking-[0.25em] font-bold'
                : 'text-[11px] font-mono text-cyan-400 tracking-[0.25em] font-bold';

              return (
                <div key={idx} className={cardClass}>
                  <div className="flex items-center gap-3">
                    <div className={iconWrapClass}>{h.icon}</div>
                    <div>
                      <div className={titleClass}>{h.title}</div>
                      <div className={subtitleClass}>{h.subtitle}</div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {h.details.map((para, i) => (
                      <p
                        key={i}
                        className="sb-prose text-[13px] !leading-relaxed text-[#c3d2e6]"
                      >
                        {para}
                      </p>
                    ))}
                  </div>

                  <div className="text-center pt-1">
                    <span className={ctaClass}>{h.callToAction}</span>
                  </div>
                </div>
              );
            })}

            {/* How each install type reaches this release */}
            <div className="rounded-xl border border-green-500/30 bg-green-950/15 p-3 flex items-start gap-3">
              <KeyRound size={18} className="text-green-400 mt-0.5 flex-shrink-0" />
              <div className="space-y-1">
                <div className="text-xs font-mono text-green-300 font-bold tracking-wide uppercase">
                  Signed updates for every install
                </div>
                <div className="sb-prose text-[13px] !leading-relaxed text-green-100/85">
                  Desktop installs on v0.9.83 or later update in one click, verified by the signed
                  Tauri updater. ZIP installs now check a signed release file before updating, so
                  future updates are verified the same way. Docker installs update with
                  `docker compose pull` and `docker compose up -d`.
                </div>
              </div>
            </div>

            {/* Other New Features */}
            <div>
              <div className="text-xs font-mono tracking-[0.2em] text-cyan-400 font-bold mb-3 flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                NEW CAPABILITIES
              </div>
              <div className="space-y-2">
                {NEW_FEATURES.map((f) => (
                  <div
                    key={f.title}
                    className="flex items-start gap-3 p-3 rounded-xl border border-[var(--border-primary)]/50 bg-[var(--bg-primary)]/30 hover:border-[var(--border-secondary)] transition-colors"
                  >
                    <div className="mt-0.5 flex-shrink-0">{f.icon}</div>
                    <div>
                      <div className="text-[13px] font-mono text-[var(--text-primary)] font-bold">
                        {f.title}
                      </div>
                      <div className="sb-prose text-[13px] !leading-relaxed text-[var(--text-muted)] mt-0.5">
                        {f.desc}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Bug Fixes */}
            <div>
              <div className="text-xs font-mono tracking-[0.2em] text-green-400 font-bold mb-3 flex items-center gap-2">
                <Bug size={14} className="text-green-400" />
                FIXES &amp; IMPROVEMENTS
              </div>
              <div className="space-y-1.5">
                {BUG_FIXES.map((fix, i) => (
                  <div key={i} className="flex items-start gap-2 px-3 py-1.5">
                    <span className="text-green-500 text-xs mt-0.5 flex-shrink-0">+</span>
                    <span className="sb-prose text-[13px] !leading-relaxed text-[#c3d2e6]">
                      {fix}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Contributors */}
            <div>
              <div className="text-xs font-mono tracking-[0.2em] text-pink-400 font-bold mb-3 flex items-center gap-2">
                <Heart size={14} className="text-pink-400" />
                CREDITS &amp; CONTRIBUTORS
              </div>
              <div className="space-y-1.5">
                {CONTRIBUTORS.map((c, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 px-3 py-2 rounded-lg border border-pink-500/20 bg-pink-500/5"
                  >
                    <span className="text-pink-400 text-[12px] leading-[19.5px] flex-shrink-0" aria-hidden="true">&hearts;</span>
                    <div>
                      <span className="text-[13px] font-mono text-pink-300 font-bold">
                        {c.name}
                      </span>
                      <span className="text-xs font-mono text-[var(--text-muted)]">
                        {' '}
                        &mdash; {c.desc}
                      </span>
                      {c.pr && (
                        <span className="text-[11px] font-mono text-[var(--text-muted)]">
                          {' '}
                          (PR {c.pr})
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-[var(--border-primary)]/80 flex items-center justify-center">
            <button
              onClick={handleDismiss}
              className="sb-btn-primary px-8 py-2.5 rounded-lg text-xs font-mono font-bold tracking-[0.2em] transition-all"
            >
              ACKNOWLEDGED
            </button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
});

export default ChangelogModal;

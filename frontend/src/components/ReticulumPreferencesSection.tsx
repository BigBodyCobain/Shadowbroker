'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  fetchReticulumPreferences,
  updateReticulumPreferences,
  type ReticulumPreferences,
} from '@/mesh/wormholeClient';

const toggleClass = (on: boolean) =>
  `px-2 py-1 border text-[13px] font-mono tracking-widest transition-colors ${
    on
      ? 'border-green-500/40 text-green-400 bg-green-950/20'
      : 'border-[var(--border-primary)] text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
  }`;

/** Reticulum settings: maximum privacy mode and the Tor-down fallback. */
export default function ReticulumPreferencesSection() {
  const [prefs, setPrefs] = useState<ReticulumPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetchReticulumPreferences()
      .then((data) => alive && setPrefs(data))
      .catch(() => alive && setError('Reticulum settings are unavailable.'));
    return () => {
      alive = false;
    };
  }, []);

  const save = useCallback(async (patch: Partial<ReticulumPreferences>) => {
    setBusy(true);
    setError('');
    try {
      setPrefs(await updateReticulumPreferences(patch));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }, []);

  if (!prefs) {
    return error ? (
      <div className="text-[13px] font-mono text-[var(--text-muted)]">{error}</div>
    ) : null;
  }

  const alwaysFallback = prefs.rns_direct_fallback === 'always';
  return (
    <div className="flex flex-col gap-2" data-testid="reticulum-preferences">
      <div className="flex items-center justify-between gap-2 border border-green-900/20 bg-black/20 px-2 py-2">
        <div>
          <div className="text-[13px] font-mono text-[var(--text-secondary)] tracking-widest">
            MAXIMUM PRIVACY (SLOW)
          </div>
          <div className="mt-1 text-[13px] font-mono text-[var(--text-muted)] leading-relaxed">
            DMs and gate posts travel only through Reticulum inside Tor, so even the node
            that relays them cannot tell they are yours. Delivery can take minutes, and
            nothing sends while Tor or the Reticulum hub is down.
          </div>
          {!prefs.reticulum_enabled && (
            <div className="mt-1 text-[13px] font-mono text-yellow-300 leading-relaxed">
              Reticulum is not running on this node, so messages would wait.
            </div>
          )}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void save({ max_privacy: !prefs.max_privacy })}
          className={toggleClass(prefs.max_privacy)}
          aria-pressed={prefs.max_privacy}
        >
          {prefs.max_privacy ? 'ON' : 'OFF'}
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 border border-green-900/20 bg-black/20 px-2 py-2">
        <div>
          <div className="text-[13px] font-mono text-[var(--text-secondary)] tracking-widest">
            WHEN TOR IS DOWN
          </div>
          <div className="mt-1 text-[13px] font-mono text-[var(--text-muted)] leading-relaxed">
            {alwaysFallback
              ? 'Sends over Reticulum without asking. The hub sees your IP address while Tor is down.'
              : 'Asks before sending over Reticulum without Tor.'}
          </div>
        </div>
        <button
          type="button"
          disabled={busy || !alwaysFallback}
          onClick={() => void save({ rns_direct_fallback: 'ask' })}
          className={toggleClass(!alwaysFallback)}
        >
          {alwaysFallback ? 'ASK AGAIN' : 'ASK'}
        </button>
      </div>
      {error && <div className="text-[13px] font-mono text-red-300">{error}</div>}
    </div>
  );
}

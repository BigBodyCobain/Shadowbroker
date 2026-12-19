'use client';

import { fetchList, radioCountriesUrl, radioStationsUrl, tvGuideUrl } from '@/lib/broadcastSource';
import type { LiveTvCountry, RadioStation } from '@/types/dashboard';

export interface RadioCountry {
  code: string;
  name: string;
  count: number;
}

const cache = new Map<string, Promise<unknown>>();

function load<T>(key: string, url: string, pick: (body: Record<string, unknown>) => T): Promise<T> {
  const hit = cache.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const p = fetchList(url)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return pick((await res.json()) as Record<string, unknown>);
    })
    .catch((err) => {
      cache.delete(key); // let the next open try again
      throw err;
    });
  cache.set(key, p);
  return p;
}

/** News channels for every country (iptv-org), cached for the session. */
export function loadTvGuide(): Promise<LiveTvCountry[]> {
  return load('tv', tvGuideUrl(), (b) => (b.countries as LiveTvCountry[]) || []);
}

/** Countries that have radio stations, with counts. */
export function loadRadioCountries(): Promise<RadioCountry[]> {
  return load('radio-countries', radioCountriesUrl(), (b) => (b.countries as RadioCountry[]) || []);
}

/** The most listened-to stations in one country. */
export function loadRadioStations(code: string): Promise<RadioStation[]> {
  const cc = code.toUpperCase();
  return load(`radio-${cc}`, radioStationsUrl(cc), (b) => (b.stations as RadioStation[]) || []);
}

const LAST_TV = 'sb-last-tv';
const LAST_RADIO = 'sb-last-radio';

export function rememberTv(countryCode: string, channelId: string | null) {
  try {
    localStorage.setItem(LAST_TV, JSON.stringify({ countryCode, channelId }));
  } catch {
    /* storage full or blocked */
  }
}

export function recallTv(): { countryCode?: string; channelId?: string | null } {
  try {
    return JSON.parse(localStorage.getItem(LAST_TV) || '{}');
  } catch {
    return {};
  }
}

export function rememberRadio(countryCode: string, stationId: string | null) {
  try {
    localStorage.setItem(LAST_RADIO, JSON.stringify({ countryCode, stationId }));
  } catch {
    /* storage full or blocked */
  }
}

export function recallRadio(): { countryCode?: string; stationId?: string | null } {
  try {
    return JSON.parse(localStorage.getItem(LAST_RADIO) || '{}');
  } catch {
    return {};
  }
}

/** The browser's own country guess (en-US -> US), used before anything is remembered. */
export function localeCountry(): string {
  try {
    const parts = (navigator.language || '').split('-');
    const cc = (parts[1] || '').toUpperCase();
    return /^[A-Z]{2}$/.test(cc) ? cc : 'US';
  } catch {
    return 'US';
  }
}

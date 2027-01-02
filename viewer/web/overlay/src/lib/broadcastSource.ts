import { VIEWER_BASE_PATH, VIEWER_DATA_BASE } from '@/viewer/config';
import type { RadioStation } from '@/types/dashboard';

/**
 * Where the public viewer gets its TV and radio lists: files published on the data site once
 * per collector run (tools/broadcast.py there), never an app route.
 */
const hour = () => Math.floor(Date.now() / 3_600_000);

export const tvGuideUrl = () => `${VIEWER_DATA_BASE}/broadcast/tv.json?v=${hour()}`;
export const radioCountriesUrl = () => `${VIEWER_DATA_BASE}/broadcast/radio/countries.json?v=${hour()}`;
export const radioStationsUrl = (countryCode: string) =>
  `${VIEWER_DATA_BASE}/broadcast/radio/${encodeURIComponent(countryCode)}.json?v=${hour()}`;

/**
 * Fetches a list; if the data site does not have it (a run in which the source was down), the
 * copy that was put beside the viewer when it was built (see build.mjs), older but usable.
 */
export async function fetchList(url: string): Promise<Response> {
  try {
    const res = await fetch(url);
    if (res.ok) return res;
  } catch {
    /* the copy below */
  }
  return fetch(url.replace(VIEWER_DATA_BASE, VIEWER_BASE_PATH));
}

/** The stations shown as dots on the map. */
export async function loadRadioMap(): Promise<RadioStation[]> {
  const res = await fetchList(`${VIEWER_DATA_BASE}/broadcast/radio/map.json?v=${hour()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { stations?: RadioStation[] }).stations ?? [];
}

import { API_BASE } from '@/lib/api';

/** Where the TV and radio lists come from: this install's own backend. */
export const tvGuideUrl = () => `${API_BASE}/api/broadcast/tv`;
export const radioCountriesUrl = () => `${API_BASE}/api/broadcast/radio/countries`;
export const radioStationsUrl = (countryCode: string) =>
  `${API_BASE}/api/broadcast/radio?country=${encodeURIComponent(countryCode)}`;

export const fetchList = (url: string): Promise<Response> => fetch(url);

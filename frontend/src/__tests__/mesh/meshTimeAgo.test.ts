import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { timeAgo, toEpochSeconds } from '@/components/MeshChat/utils';

const NOW_MS = Date.UTC(2026, 0, 15, 12, 0, 0);
const NOW_S = NOW_MS / 1000;

describe('mesh timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads ISO strings from the backend as a real age, not a huge negative number', () => {
    expect(timeAgo(new Date(NOW_MS - 12_000).toISOString())).toBe('12s');
    expect(timeAgo(new Date(NOW_MS - 3 * 60_000).toISOString())).toBe('3m');
    expect(timeAgo(new Date(NOW_MS - 2 * 3_600_000).toISOString())).toBe('2h');
    expect(timeAgo(new Date(NOW_MS - 26 * 3_600_000).toISOString())).toBe('1d');
  });

  it('reads numbers in seconds, and in milliseconds when too large to be seconds', () => {
    expect(timeAgo(NOW_S - 90)).toBe('1m');
    expect(timeAgo(NOW_MS - 90_000)).toBe('1m');
  });

  it('shows a dash for a missing or unparseable timestamp', () => {
    expect(timeAgo('')).toBe('—');
    expect(timeAgo('not a date')).toBe('—');
    expect(timeAgo(undefined)).toBe('—');
    expect(timeAgo(Number.NaN)).toBe('—');
  });

  it('shows a timestamp slightly in the future as 0s', () => {
    expect(timeAgo(NOW_S + 5)).toBe('0s');
  });

  it('converts to epoch seconds', () => {
    expect(toEpochSeconds('1970-01-01T00:01:00Z')).toBe(60);
    expect(toEpochSeconds(60)).toBe(60);
    expect(toEpochSeconds(null)).toBeNull();
  });
});

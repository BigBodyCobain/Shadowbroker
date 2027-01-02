import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, daysBetween, todayUtc } from '@/lib/isoDay';

const TZ = process.env.TZ;

describe.each(['America/Los_Angeles', 'UTC', 'Europe/Berlin', 'Pacific/Auckland'])('isoDay in %s', (zone) => {
  afterEach(() => {
    vi.useRealTimers();
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });

  it('moves a day forward and back', () => {
    process.env.TZ = zone;
    expect(addDays('2026-12-01', 1)).toBe('2026-12-02');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-30', -2)).toBe('2026-03-28');
  });

  it('puts the date slider back where it was dragged, at any time of day', () => {
    process.env.TZ = zone;
    for (const hour of ['01', '12', '23']) {
      vi.useFakeTimers({ now: new Date(`2026-12-25T${hour}:30:00Z`) });
      for (const daysAgo of [0, 1, 29]) {
        expect(daysBetween(addDays(todayUtc(), -daysAgo), todayUtc())).toBe(daysAgo);
      }
    }
  });
});

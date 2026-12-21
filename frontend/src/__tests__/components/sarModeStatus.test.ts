import { describe, expect, it, vi } from 'vitest';
import { fetchSarModeBActive, isModeBActive } from '@/components/sarModeStatus';

function respond(body: unknown, ok = true): typeof fetch {
  return vi.fn().mockResolvedValue({ ok, json: async () => body }) as unknown as typeof fetch;
}

describe('isModeBActive', () => {
  it('prefers fully_configured over enabled', () => {
    expect(isModeBActive({ products: { fully_configured: true, enabled: false } })).toBe(true);
    expect(isModeBActive({ products: { fully_configured: false, enabled: true } })).toBe(false);
  });

  it('falls back to enabled when fully_configured is absent', () => {
    expect(isModeBActive({ products: { enabled: true } })).toBe(true);
  });

  it('is false for missing or malformed bodies', () => {
    expect(isModeBActive(null)).toBe(false);
    expect(isModeBActive({})).toBe(false);
  });
});

describe('fetchSarModeBActive', () => {
  it('reads the live status from the backend', async () => {
    const fetchImpl = respond({ products: { fully_configured: true } });
    await expect(fetchSarModeBActive('http://api', fetchImpl)).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith('http://api/api/sar/status', { credentials: 'include' });
  });

  it('returns null when the request fails or is refused', async () => {
    await expect(fetchSarModeBActive('', respond({}, false))).resolves.toBeNull();
    const failing = vi.fn().mockRejectedValue(new Error('down')) as unknown as typeof fetch;
    await expect(fetchSarModeBActive('', failing)).resolves.toBeNull();
  });
});

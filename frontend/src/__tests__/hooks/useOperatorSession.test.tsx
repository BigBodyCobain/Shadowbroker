import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/nativeProtectedSettings', () => ({
  isNativeProtectedSettingsReady: () => false,
}));

function sessionResponse(hasSession: boolean) {
  return { ok: true, json: async () => ({ ok: true, hasSession }) };
}

describe('operator session gating', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is false while the session is unknown or absent', async () => {
    fetchMock.mockResolvedValue(sessionResponse(false));
    const { useOperatorSession } = await import('@/hooks/useOperatorSession');
    const { result } = renderHook(() => useOperatorSession());
    expect(result.current).toBe(false);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(false);
  });

  it('turns true when the server reports a session', async () => {
    fetchMock.mockResolvedValue(sessionResponse(true));
    const { useOperatorSession } = await import('@/hooks/useOperatorSession');
    const { result } = renderHook(() => useOperatorSession());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('follows login and logout without another status request', async () => {
    fetchMock.mockResolvedValueOnce(sessionResponse(false));
    const { useOperatorSession } = await import('@/hooks/useOperatorSession');
    const { primeAdminSession, clearAdminSession } = await import('@/lib/adminSession');
    const { result } = renderHook(() => useOperatorSession());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    await act(async () => {
      await primeAdminSession('secret');
    });
    expect(result.current).toBe(true);

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    await act(async () => {
      await clearAdminSession();
    });
    expect(result.current).toBe(false);
  });

  it('does not request the sentinel tile without an operator session', async () => {
    fetchMock.mockResolvedValue(sessionResponse(false));
    const { fetchSentinelTile } = await import('@/lib/sentinelHub');
    await expect(fetchSentinelTile(3, 1, 2, 'TRUE_COLOR', '2026-12-16')).resolves.toBeNull();
    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls.every((url) => url.endsWith('/api/admin/session'))).toBe(true);
  });
});

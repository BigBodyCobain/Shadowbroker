import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAP_REBUILD_RELEASE_MS,
  useRebuildGuardedClick,
} from '@/components/map/hooks/useRebuildGuardedClick';
import type { SelectedEntity } from '@/types/dashboard';

const flight = { type: 'flight', id: 'abc123' } as SelectedEntity;

describe('clearing the selection while the map is rebuilt for a projection switch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes a clearing click straight through when no switch is happening', () => {
    const onClick = vi.fn();
    const { result } = renderHook(() => useRebuildGuardedClick(false, onClick));
    act(() => result.current(null));
    expect(onClick).toHaveBeenCalledWith(null);
  });

  it('ignores clearing clicks right after a switch and lets selections through', () => {
    const onClick = vi.fn();
    const { result, rerender } = renderHook(
      ({ globe }) => useRebuildGuardedClick(globe, onClick),
      { initialProps: { globe: false } },
    );
    rerender({ globe: true });
    act(() => result.current(null));
    expect(onClick).not.toHaveBeenCalled();
    act(() => result.current(flight));
    expect(onClick).toHaveBeenCalledWith(flight);
  });

  it('accepts clearing clicks again after a short time without any map event', () => {
    const onClick = vi.fn();
    const { result, rerender } = renderHook(
      ({ globe }) => useRebuildGuardedClick(globe, onClick),
      { initialProps: { globe: false } },
    );
    rerender({ globe: true });
    act(() => {
      vi.advanceTimersByTime(MAP_REBUILD_RELEASE_MS);
    });
    act(() => result.current(null));
    expect(onClick).toHaveBeenCalledWith(null);
  });
});

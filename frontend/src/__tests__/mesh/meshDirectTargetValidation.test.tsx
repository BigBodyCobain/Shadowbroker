import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MeshDirectTargetChip } from '@/components/MeshChat/MeshDirectTargetChip';
import { useMeshChatController } from '@/components/MeshChat/useMeshChatController';
import { normalizeMeshDirectAddress, resolveMeshDestination } from '@/components/MeshChat/utils';

afterEach(cleanup);

describe('normalizeMeshDirectAddress', () => {
  it('accepts a node id with or without the bang and lowercases it', () => {
    expect(normalizeMeshDirectAddress('!ABCD1234')).toBe('!abcd1234');
    expect(normalizeMeshDirectAddress(' abcd1234 ')).toBe('!abcd1234');
  });

  it('rejects anything that is not eight hex digits', () => {
    expect(normalizeMeshDirectAddress('')).toBe('');
    expect(normalizeMeshDirectAddress('msh/US/2/e/LongFast')).toBe('');
    expect(normalizeMeshDirectAddress('!abcd123')).toBe('');
    expect(normalizeMeshDirectAddress('!abcd12345')).toBe('');
    expect(normalizeMeshDirectAddress('!ghijklmn')).toBe('');
  });
});

describe('resolveMeshDestination', () => {
  it('broadcasts only when no direct target is set', () => {
    expect(resolveMeshDestination('')).toEqual({ ok: true, destination: 'broadcast' });
    expect(resolveMeshDestination('   ')).toEqual({ ok: true, destination: 'broadcast' });
  });

  it('sends a valid direct target to its normalized node id', () => {
    expect(resolveMeshDestination('ABCD1234')).toEqual({ ok: true, destination: '!abcd1234' });
  });

  it('refuses an invalid direct target instead of falling back to broadcast', () => {
    expect(resolveMeshDestination('LongFast')).toEqual({ ok: false });
    expect(resolveMeshDestination('!abcd123')).toEqual({ ok: false });
  });
});

describe('replying to a sender without a valid node id', () => {
  it('does not set a direct target and reports an error', () => {
    const { result } = renderHook(() => useMeshChatController({}));
    act(() => {
      result.current.handleReplyToMeshAddress('LongFast');
    });
    expect(result.current.meshDirectTarget).toBe('');
    expect(result.current.sendError).toMatch(/valid node address/);
  });

  it('sets a normalized direct target for a valid node id', () => {
    const { result } = renderHook(() => useMeshChatController({}));
    act(() => {
      result.current.handleReplyToMeshAddress('!ABCD1234');
    });
    expect(result.current.meshDirectTarget).toBe('!abcd1234');
  });
});

describe('direct target chip', () => {
  it('clears only from the close button', () => {
    const onClear = vi.fn();
    render(<MeshDirectTargetChip target="!abcd1234" onClear={onClear} />);
    fireEvent.click(screen.getByText(/DIRECT TO !ABCD1234/));
    expect(onClear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Return to channel broadcast/ }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

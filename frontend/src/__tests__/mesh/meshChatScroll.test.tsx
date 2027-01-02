import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useStickToBottom } from '@/components/MeshChat/useStickToBottom';

function mountScroller(scrollHeight: number) {
  const container = document.createElement('div');
  container.style.overflowY = 'auto';
  const end = document.createElement('div');
  container.appendChild(end);
  document.body.appendChild(container);
  Object.defineProperty(container, 'clientHeight', { value: 100, configurable: true });
  Object.defineProperty(container, 'scrollHeight', { value: scrollHeight, configurable: true, writable: true });
  return { container, end: { current: end } };
}

function scrollTo(container: HTMLElement, top: number) {
  container.scrollTop = top;
  container.dispatchEvent(new Event('scroll'));
}

describe('chat follows new messages only while at the bottom', () => {
  it('stays put when the reader scrolled up and new messages arrive', () => {
    const { container, end } = mountScroller(1000);
    const { rerender } = renderHook(
      ({ view, token }) => useStickToBottom(end, view, token),
      { initialProps: { view: 'mesh|channel|true', token: 1 } },
    );
    expect(container.scrollTop).toBe(1000);
    act(() => scrollTo(container, 100));
    rerender({ view: 'mesh|channel|true', token: 2 });
    expect(container.scrollTop).toBe(100);
  });

  it('follows new messages while the reader is at the bottom', () => {
    const { container, end } = mountScroller(1000);
    const { rerender } = renderHook(
      ({ token }) => useStickToBottom(end, 'mesh|channel|true', token),
      { initialProps: { token: 1 } },
    );
    act(() => scrollTo(container, 900));
    (container as unknown as { scrollHeight: number }).scrollHeight = 1200;
    rerender({ token: 2 });
    expect(container.scrollTop).toBe(1200);
  });

  it('opens at the bottom after collapsing and reopening, and listens again', () => {
    const first = mountScroller(1000);
    const endRef = { current: first.end.current as HTMLElement | null };
    const { rerender } = renderHook(
      ({ view, token }) => useStickToBottom(endRef, view, token),
      { initialProps: { view: 'mesh|channel|true', token: 1 } },
    );
    act(() => scrollTo(first.container, 100));
    endRef.current = null;
    rerender({ view: 'mesh|channel|false', token: 1 });
    const second = mountScroller(1000);
    endRef.current = second.end.current;
    rerender({ view: 'mesh|channel|true', token: 1 });
    expect(second.container.scrollTop).toBe(1000);

    act(() => scrollTo(second.container, 100));
    (second.container as unknown as { scrollHeight: number }).scrollHeight = 1100;
    rerender({ view: 'mesh|channel|true', token: 2 });
    expect(second.container.scrollTop).toBe(100);
  });
});

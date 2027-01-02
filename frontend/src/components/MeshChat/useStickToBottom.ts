import { useCallback, useEffect, useRef, type RefObject } from 'react';

const BOTTOM_TOLERANCE_PX = 40;

export function useStickToBottom(
  endRef: RefObject<HTMLElement | null>,
  viewKey: string,
  contentToken: unknown,
) {
  const stickToBottomRef = useRef(true);

  const findScroller = useCallback(() => {
    let container = endRef.current?.parentElement ?? null;
    while (container) {
      const overflow = getComputedStyle(container).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return container;
      container = container.parentElement;
    }
    return null;
  }, [endRef]);

  useEffect(() => {
    const container = findScroller();
    if (!container) return;
    const onScroll = () => {
      stickToBottomRef.current =
        container.scrollHeight - container.scrollTop - container.clientHeight < BOTTOM_TOLERANCE_PX;
    };
    container.addEventListener('scroll', onScroll);
    return () => container.removeEventListener('scroll', onScroll);
  }, [findScroller, viewKey]);

  useEffect(() => {
    stickToBottomRef.current = true;
  }, [viewKey]);

  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const container = findScroller();
    if (container) container.scrollTop = container.scrollHeight;
  }, [findScroller, viewKey, contentToken]);
}

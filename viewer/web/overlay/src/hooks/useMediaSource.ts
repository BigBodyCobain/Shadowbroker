'use client';

import { useEffect, useRef } from 'react';
import { VIEWER_BASE_PATH } from '@/viewer/config';

/**
 * The public viewer's version of the app's hook: same arguments, same behaviour.
 *
 * Radio plays straight in the page's <audio> element. TV (HLS) has to fetch from the
 * broadcaster's servers, which the page's security policy forbids; it plays in
 * tv-player.html instead, a sandboxed frame laid over the <video> element that cannot reach
 * this page, its storage or the chat sign-in. The two talk by messages only, and the frame's
 * state is passed on as the <video> element's own events, so the player window does not know
 * the difference.
 */
export function useMediaSource(
  ref: React.RefObject<HTMLMediaElement | null>,
  url: string | null,
  isHls: boolean,
  onFail: () => void,
  /** autoplay was refused: the user has to press play */
  onBlocked?: () => void,
) {
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const blockedRef = useRef(onBlocked);
  blockedRef.current = onBlocked;

  useEffect(() => {
    const el = ref.current;
    if (!el || !url) return;
    let cancelled = false;

    if (!isHls && !/\.m3u8($|\?)/i.test(url)) {
      const onError = () => {
        if (!cancelled) failRef.current();
      };
      el.addEventListener('error', onError);
      el.src = url;
      el.play().catch((err: unknown) => {
        if (!cancelled && (err as { name?: string })?.name === 'NotAllowedError') blockedRef.current?.();
      });
      return () => {
        cancelled = true;
        el.removeEventListener('error', onError);
        el.removeAttribute('src');
        el.load();
      };
    }
    if (el.tagName !== 'VIDEO') {
      // Radio over HLS is left out of the published lists; nothing here can play it.
      failRef.current();
      return;
    }

    const frame = document.createElement('iframe');
    // No allow-same-origin: the frame gets an origin of its own, with nothing in it.
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.allow = 'autoplay; fullscreen; picture-in-picture';
    frame.referrerPolicy = 'no-referrer';
    frame.title = el.getAttribute('aria-label') || 'Live TV';
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#000';
    frame.src = `${VIEWER_BASE_PATH}/tv-player.html`;
    const send = (message: Record<string, unknown>) => frame.contentWindow?.postMessage(message, '*');
    const onMessage = (e: MessageEvent) => {
      if (cancelled || e.source !== frame.contentWindow) return;
      const what = (e.data as { tv?: unknown } | null)?.tv;
      if (what === 'ready') send({ tv: 'load', url, muted: el.muted });
      else if (what === 'playing' || what === 'waiting') el.dispatchEvent(new Event(what));
      else if (what === 'blocked') blockedRef.current?.();
      else if (what === 'failed') failRef.current();
    };
    const onVolume = () => send({ tv: 'mute', muted: el.muted });
    window.addEventListener('message', onMessage);
    el.addEventListener('volumechange', onVolume);
    // The window's PLAY button calls play() on the element.
    el.play = () => {
      send({ tv: 'play' });
      return Promise.resolve();
    };
    // The camera window's pause button calls pause() on the element.
    el.pause = () => send({ tv: 'pause' });
    el.insertAdjacentElement('afterend', frame);
    return () => {
      cancelled = true;
      window.removeEventListener('message', onMessage);
      el.removeEventListener('volumechange', onVolume);
      // Back to the element's own methods.
      delete (el as { play?: unknown }).play;
      delete (el as { pause?: unknown }).pause;
      frame.remove();
    };
  }, [ref, url, isHls]);
}

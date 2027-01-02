'use client';

import { useCallback, useImperativeHandle, useRef, forwardRef } from 'react';
import { useMediaSource } from '@/hooks/useMediaSource';

/**
 * Public viewer stand-in for the app's camera stream player: same props and handle.
 *
 * The app plays camera streams with hls.js in the page, through its own server. The viewer
 * has no server, and its page may not fetch from a camera's host, so the stream plays in
 * tv-player.html, the sandboxed frame the TV window uses (see hooks/useMediaSource.ts).
 * The bridge only publishes streams whose servers let any site read them.
 */
export interface HlsVideoHandle {
  play(): void;
  pause(): void;
  get paused(): boolean;
}

const HlsVideo = forwardRef<
  HlsVideoHandle,
  { url: string; className?: string; onError?: () => void; onLoaded?: () => void }
>(({ url, className, onError, onLoaded }, ref) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  // The <video> element itself never plays (the frame does), so keep the state here.
  const pausedRef = useRef(false);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const fail = useCallback(() => errorRef.current?.(), []);

  useMediaSource(videoRef, url || null, true, fail);

  useImperativeHandle(ref, () => ({
    play: () => {
      pausedRef.current = false;
      void videoRef.current?.play();
    },
    pause: () => {
      pausedRef.current = true;
      videoRef.current?.pause();
    },
    get paused() {
      return pausedRef.current;
    },
  }));

  return (
    <div className="relative w-full h-full">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        aria-label="Camera stream"
        onPlaying={() => onLoaded?.()}
        className={className}
      />
    </div>
  );
});

HlsVideo.displayName = 'HlsVideo';
export default HlsVideo;

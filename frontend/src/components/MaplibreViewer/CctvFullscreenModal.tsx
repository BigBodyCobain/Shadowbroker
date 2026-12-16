'use client';

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { AlertTriangle, Play, Pause, PictureInPicture2 } from 'lucide-react';
import { FloatingWindow } from '@/components/FloatingWindow';
import { nextWindowZ } from '@/lib/mediaWindows';
import HlsVideo, { type HlsVideoHandle } from '@/components/HlsVideo';

export interface CctvFullscreenModalProps {
  url: string;
  rawUrl?: string;
  mediaType: string;
  isVideo: boolean;
  cameraName: string;
  sourceAgency: string;
  cameraId: string;
  onClose: () => void;
  /** Stacking order when managed by the media window store. */
  zIndex?: number;
  onFocus?: () => void;
  /** Cascade position for extra windows (0 = first). */
  slot?: number;
  /** Shown on the camera you just clicked: keep it open as its own window. */
  onKeepOpen?: () => void;
}

export function CctvFullscreenModal({
  url,
  rawUrl = '',
  mediaType,
  isVideo,
  cameraName,
  sourceAgency,
  cameraId,
  onClose,
  zIndex,
  onFocus,
  slot = 0,
  onKeepOpen,
}: CctvFullscreenModalProps) {
  const [ownZ, setOwnZ] = useState(() => zIndex ?? nextWindowZ());
  const effectiveZ = zIndex ?? ownZ;
  const handleFocus = useCallback(() => {
    if (onFocus) onFocus();
    else setOwnZ(nextWindowZ());
  }, [onFocus]);
  const [paused, setPaused] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [sourceIndex, setSourceIndex] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsVideoHandle>(null);
  const sources = useMemo(() => {
    const seen = new Set<string>();
    return [url, rawUrl]
      .map((candidate) => String(candidate || '').trim())
      .filter((candidate) => {
        if (!candidate || seen.has(candidate)) return false;
        seen.add(candidate);
        return true;
      });
  }, [rawUrl, url]);
  const activeUrl = sources[sourceIndex] || '';

  useEffect(() => {
    setSourceIndex(0);
    setMediaError(false);
    setMediaLoaded(false);
    setPaused(false);
  }, [rawUrl, url]);

  useEffect(() => {
    setMediaLoaded(false);
  }, [activeUrl]);

  const handleMediaFailure = useCallback(() => {
    setSourceIndex((idx) => {
      const next = idx + 1;
      if (next < sources.length) {
        setMediaError(false);
        return next;
      }
      setMediaError(true);
      return idx;
    });
  }, [sources.length]);

  const handleMediaReady = useCallback(() => {
    setMediaLoaded(true);
  }, []);

  useEffect(() => {
    if (sourceIndex !== 0 || sources.length < 2 || mediaLoaded || mediaError) return;
    const timeoutMs = mediaType === 'hls' ? 3200 : 1800;
    const timer = window.setTimeout(() => {
      setSourceIndex((idx) => {
        if (idx !== 0 || mediaLoaded) return idx;
        return 1;
      });
    }, timeoutMs);
    return () => window.clearTimeout(timer);
  }, [mediaError, mediaLoaded, mediaType, sourceIndex, sources.length]);

  const togglePlay = useCallback(() => {
    if (mediaType === 'hls') {
      if (hlsRef.current?.paused) hlsRef.current.play();
      else hlsRef.current?.pause();
      setPaused(!hlsRef.current?.paused);
    } else if (videoRef.current) {
      if (videoRef.current.paused) videoRef.current.play();
      else videoRef.current.pause();
      setPaused(videoRef.current.paused);
    }
  }, [mediaType]);

  const initialRect = (() => {
    if (typeof window === 'undefined') return { x: 80, y: 80, w: 760, h: 520 };
    const w = Math.min(760, window.innerWidth - 40);
    const h = Math.min(540, window.innerHeight - 80);
    return {
      x: Math.max(20, (window.innerWidth - w) / 2 + slot * 32),
      y: Math.max(20, (window.innerHeight - h) / 2 + slot * 32),
      w,
      h,
    };
  })();

  return (
    <FloatingWindow
      title={
        <span className="inline-flex items-center gap-2">
          <AlertTriangle size={11} style={{ color: '#ef4444' }} /> OPTIC INTERCEPT · {cameraName}
        </span>
      }
      accent="#22d3ee"
      storageKey={`sb-window-cctv-${slot}`}
      initialRect={initialRect}
      minWidth={300}
      minHeight={220}
      zIndex={effectiveZ}
      onFocus={handleFocus}
      onClose={onClose}
      headerExtra={
        onKeepOpen ? (
          <button
            title="Keep this camera open in its own window"
            onClick={onKeepOpen}
            className="h-5 px-1.5 flex items-center gap-1 rounded text-[9px] font-mono tracking-wider text-cyan-300 hover:bg-cyan-500/20 border border-cyan-500/30"
          >
            <PictureInPicture2 size={10} /> KEEP OPEN
          </button>
        ) : null
      }
    >
      {/* Metadata row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 16px',
          fontSize: 10,
          fontFamily: 'monospace',
          borderBottom: '1px solid rgba(8,51,68,0.5)',
        }}
      >
        <span style={{ color: '#22d3ee', letterSpacing: '0.15em' }}>
          {sourceAgency}
          {cameraId ? <span style={{ color: 'rgba(8,145,178,0.6)', marginLeft: 8 }}>ID {cameraId}</span> : null}
        </span>
        <span style={{ color: '#ef4444', letterSpacing: '0.1em', fontWeight: 'bold' }}>
          REC // {new Date().toLocaleTimeString('en-GB', { hour12: false })}
        </span>
        <span
          style={{
            color: 'rgba(8,145,178,0.7)',
            letterSpacing: '0.1em',
            background: 'rgba(8,145,178,0.1)',
            border: '1px solid rgba(8,145,178,0.2)',
            borderRadius: 4,
            padding: '2px 8px',
          }}
        >
          {mediaType.toUpperCase()}
        </span>
      </div>

      {/* Media area */}
      <div
        style={{
          flex: 1,
          position: 'relative',
          background: '#000',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        {activeUrl ? (
          <>
            {mediaType === 'video' && !mediaError && (
              <video
                key={activeUrl}
                ref={videoRef}
                src={activeUrl}
                autoPlay
                loop
                muted
                playsInline
                onError={handleMediaFailure}
                onCanPlay={handleMediaReady}
                onLoadedData={handleMediaReady}
                onPlaying={handleMediaReady}
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: 'contain',
                  filter: 'contrast(1.25) saturate(0.5)',
                }}
              />
            )}
            {mediaType === 'hls' && !mediaError && (
              <HlsVideo
                key={activeUrl}
                ref={hlsRef}
                url={activeUrl}
                onError={handleMediaFailure}
                onLoaded={handleMediaReady}
                className="w-full h-full object-contain"
              />
            )}
            {mediaType === 'mjpeg' && (
              <img
                key={activeUrl}
                src={activeUrl}
                alt="MJPEG Feed"
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: 'contain',
                  filter: 'contrast(1.25) saturate(0.5)',
                }}
                onError={handleMediaFailure}
                onLoad={handleMediaReady}
              />
            )}
            {(mediaType === 'image' || mediaType === 'satellite') && (
              <img
                key={activeUrl}
                src={activeUrl}
                alt="CCTV Feed"
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: 'contain',
                  filter: 'contrast(1.25) saturate(0.5)',
                }}
                onError={handleMediaFailure}
                onLoad={handleMediaReady}
              />
            )}

            {/* Media error fallback */}
            {mediaError && (
              <div style={{ fontSize: 11, color: 'rgba(239,68,68,0.7)', fontFamily: 'monospace', letterSpacing: '0.15em', textAlign: 'center', padding: 40 }}>
                FEED UNAVAILABLE<br />
                <span style={{ fontSize: 9, color: 'rgba(148,163,184,0.5)' }}>proxy and direct source both failed</span>
              </div>
            )}

            {/* REC overlay */}
            <div
              style={{
                position: 'absolute',
                top: 12,
                left: 14,
                fontSize: 9,
                color: '#22d3ee',
                background: 'rgba(0,0,0,0.6)',
                padding: '2px 6px',
                fontFamily: 'monospace',
                letterSpacing: '0.1em',
                borderRadius: 2,
              }}
            >
              REC // 00:00:00:00
            </div>

            {/* Play/Pause overlay for video streams */}
            {isVideo && (
              <button
                onClick={togglePlay}
                style={{
                  position: 'absolute',
                  bottom: 14,
                  right: 14,
                  width: 40,
                  height: 40,
                  borderRadius: '50%',
                  background: 'rgba(0,0,0,0.7)',
                  border: '1px solid rgba(8,145,178,0.5)',
                  color: '#22d3ee',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                }}
                onMouseEnter={(e) => {
                  (e.target as HTMLElement).style.background = 'rgba(8,51,68,0.8)';
                }}
                onMouseLeave={(e) => {
                  (e.target as HTMLElement).style.background = 'rgba(0,0,0,0.7)';
                }}
              >
                {paused ? <Play size={18} /> : <Pause size={18} />}
              </button>
            )}
          </>
        ) : (
          <div
            style={{
              fontSize: 12,
              color: 'rgba(8,145,178,0.4)',
              fontFamily: 'monospace',
              letterSpacing: '0.2em',
            }}
          >
            NO SIGNAL
          </div>
        )}
      </div>

      {/* Location bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px',
          background: 'rgba(8,51,68,0.3)',
          borderTop: '1px solid rgba(8,145,178,0.2)',
        }}
      >
        <span
          style={{
            fontSize: 10,
            color: '#22d3ee',
            fontFamily: 'monospace',
            letterSpacing: '0.15em',
            fontWeight: 'bold',
          }}
        >
          {cameraName}
        </span>
        <div style={{ display: 'flex', gap: 10 }}>
          {activeUrl && (
            <>
              <a
                href={rawUrl || activeUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  background: 'rgba(8,145,178,0.2)',
                  border: '1px solid rgba(8,145,178,0.5)',
                  borderRadius: 6,
                  color: '#22d3ee',
                  fontSize: 10,
                  fontFamily: 'monospace',
                  padding: '5px 14px',
                  cursor: 'pointer',
                  textDecoration: 'none',
                  letterSpacing: '0.15em',
                  fontWeight: 'bold',
                }}
              >
                OPEN SOURCE ↗
              </a>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(rawUrl || activeUrl);
                  } catch { /* ignore */ }
                }}
                style={{
                  background: 'rgba(8,145,178,0.15)',
                  border: '1px solid rgba(8,145,178,0.4)',
                  borderRadius: 6,
                  color: '#22d3ee',
                  fontSize: 10,
                  fontFamily: 'monospace',
                  padding: '5px 14px',
                  cursor: 'pointer',
                  letterSpacing: '0.15em',
                  fontWeight: 'bold',
                }}
              >
                COPY URL
              </button>
            </>
          )}
        </div>
      </div>

    </FloatingWindow>
  );
}

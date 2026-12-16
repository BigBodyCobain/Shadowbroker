'use client';

import { useSyncExternalStore } from 'react';
import type { LiveTvCountry, RadioStation } from '@/types/dashboard';

export interface CctvWindowData {
  url: string;
  rawUrl: string;
  mediaType: string;
  isVideo: boolean;
  cameraName: string;
  sourceAgency: string;
  cameraId: string;
}

/** What a TV window should show. nonce changes on every open so the window re-targets. */
export interface TvWindowData {
  countryCode?: string;
  channelId?: string;
  /** Country from the map, shown at once while the full guide loads. */
  seed?: LiveTvCountry;
  /** Screen point of the clicked map marker; a newly opened window keeps clear of it. */
  anchor?: { x: number; y: number };
  nonce: number;
}

export interface RadioWindowData {
  countryCode?: string;
  station?: RadioStation;
  anchor?: { x: number; y: number };
  nonce: number;
}

export type MediaWindow =
  | { id: string; kind: 'tv'; title: string; z: number; slot: number; data: TvWindowData }
  | { id: string; kind: 'radio'; title: string; z: number; slot: number; data: RadioWindowData }
  | { id: string; kind: 'cctv'; title: string; z: number; slot: number; data: CctvWindowData };

type NewWindow = MediaWindow extends infer W ? (W extends MediaWindow ? Omit<W, 'z' | 'slot'> : never) : never;

/** Oldest window closes when a new one would go past this. */
export const MAX_MEDIA_WINDOWS = 9;
const BASE_Z = 9100;

let windows: MediaWindow[] = [];
let topZ = BASE_Z;
const listeners = new Set<() => void>();

function emit() {
  windows = [...windows];
  for (const l of listeners) l();
}

export function nextWindowZ(): number {
  topZ += 1;
  return topZ;
}

export function openMediaWindow(win: NewWindow): void {
  const existing = windows.find((w) => w.id === win.id);
  if (existing) {
    Object.assign(existing, win, { z: nextWindowZ() });
    emit();
    return;
  }
  if (windows.length >= MAX_MEDIA_WINDOWS) windows.shift();
  const usedSlots = new Set(windows.filter((w) => w.kind === win.kind).map((w) => w.slot));
  let slot = 0;
  while (usedSlots.has(slot)) slot += 1;
  windows.push({ ...win, z: nextWindowZ(), slot } as MediaWindow);
  emit();
}

export function closeMediaWindow(id: string): void {
  const before = windows.length;
  windows = windows.filter((w) => w.id !== id);
  if (windows.length !== before) emit();
}

export function focusMediaWindow(id: string): void {
  const win = windows.find((w) => w.id === id);
  if (!win || win.z === topZ) return;
  win.z = nextWindowZ();
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: MediaWindow[] = [];

export function useMediaWindows(): MediaWindow[] {
  return useSyncExternalStore(subscribe, () => windows, () => EMPTY);
}

let openNonce = 0;

/** Open (or re-target and bring forward) the live TV window. No argument: the picker, on the last country watched. */
export function openLiveTvWindow(
  target: { countryCode?: string; channelId?: string; seed?: LiveTvCountry; anchor?: { x: number; y: number } } = {},
): void {
  openNonce += 1;
  openMediaWindow({ id: 'tv', kind: 'tv', title: 'Live TV', data: { ...target, nonce: openNonce } });
}

/** Open (or re-target and bring forward) the radio window. No argument: the picker, on the last country listened to. */
export function openRadioWindow(
  target: { countryCode?: string; station?: RadioStation; anchor?: { x: number; y: number } } = {},
): void {
  openNonce += 1;
  openMediaWindow({ id: 'radio', kind: 'radio', title: 'Radio', data: { ...target, nonce: openNonce } });
}

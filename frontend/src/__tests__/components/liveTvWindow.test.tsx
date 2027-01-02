import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveTvCountry } from '@/types/dashboard';

const media = vi.hoisted(() => ({ url: null as string | null, fail: () => {} }));
vi.mock('@/hooks/useMediaSource', () => ({
  useMediaSource: (_ref: unknown, url: string | null, _hls: boolean, onFail: () => void) => {
    media.url = url;
    media.fail = onFail;
  },
}));

const channel = (id: string) => ({ id, name: id, streams: [{ url: `https://tv.example/${id}.m3u8`, quality: '720p' }] });
const country = (code: string, name: string, ids: string[]): LiveTvCountry => ({
  id: `tv-${code}`,
  country: code,
  name,
  lat: 0,
  lng: 0,
  channel_count: ids.length,
  channels: ids.map(channel),
});
vi.mock('@/lib/broadcastGuide', async (original) => ({
  ...(await original<typeof import('@/lib/broadcastGuide')>()),
  loadTvGuide: () =>
    Promise.resolve([country('US', 'United States', ['us-one', 'us-two']), country('DE', 'Germany', ['de-dead', 'de-live', 'de-other'])]),
}));

import { MediaWindows, openLiveTvWindow } from '@/components/MediaWindows';
import { closeMediaWindow } from '@/lib/mediaWindows';

const pick = async (button: RegExp, option: RegExp) => {
  await act(async () => fireEvent.click(screen.getAllByRole('button', { name: button })[0]));
  await act(async () => fireEvent.click(screen.getAllByRole('option', { name: option })[0]));
};

describe('live TV window', () => {
  beforeEach(async () => {
    localStorage.clear();
    Element.prototype.scrollIntoView = () => {}; // jsdom has none
    media.url = null;
    render(<MediaWindows />);
    await act(async () => openLiveTvWindow({ countryCode: 'US', channelId: 'us-one' }));
  });
  afterEach(() => {
    act(() => closeMediaWindow('tv'));
    cleanup();
  });

  it('picking another country while a channel is on tunes to that country', async () => {
    expect(media.url).toBe('https://tv.example/us-one.m3u8');
    await pick(/country/i, /Germany/);
    expect(media.url).toBe('https://tv.example/de-dead.m3u8');
    // ...and passes over a channel that does not play.
    await act(async () => media.fail());
    expect(media.url).toBe('https://tv.example/de-live.m3u8');
  });

  it('stays on a channel the user chose, even if it does not play', async () => {
    await pick(/channel/i, /us-two/);
    expect(media.url).toBe('https://tv.example/us-two.m3u8');
    await act(async () => media.fail());
    expect(media.url).toBeNull();
    expect(screen.getByText(/won.t play inside ShadowBroker/)).toBeTruthy();
  });
});

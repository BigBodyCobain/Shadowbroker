/**
 * Issues #781 and #782: form controls inside a MapLibre Marker, and the pin
 * layer picker.
 */
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useMarkerFormControls } from '@/components/map/useMarkerFormControls';

vi.mock('@/lib/aiIntelClient', () => ({
  fetchLayers: vi.fn(async () => ({
    ok: true,
    count: 3,
    layers: [
      { id: 'watch', name: 'Watch list', feed_url: '' },
      { id: 'sites', name: 'Saved sites', feed_url: '' },
      { id: 'feed1', name: 'Quake feed', feed_url: 'https://example.invalid/feed' },
    ],
  })),
}));

import { PinLayerSelect } from '@/components/map/PinLayerSelect';

afterEach(cleanup);

function Popup() {
  const ref = useMarkerFormControls();
  return (
    <div ref={ref}>
      <select aria-label="Category">
        <option>a</option>
      </select>
      <textarea aria-label="Notes" />
      <span>label text</span>
    </div>
  );
}

/** Mounts the popup inside an element that behaves like MapLibre's Marker:
 *  a native mousedown listener that cancels the default action. */
function renderInMarker() {
  const marker = document.createElement('div');
  marker.addEventListener('mousedown', (e) => e.preventDefault());
  document.body.appendChild(marker);
  render(<Popup />, { container: marker });
  return marker;
}

function mouseDown(el: Element): MouseEvent {
  const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  el.dispatchEvent(ev);
  return ev;
}

describe('useMarkerFormControls', () => {
  it('lets a select and a textarea keep their default mousedown action', () => {
    renderInMarker();
    expect(mouseDown(screen.getByLabelText('Category')).defaultPrevented).toBe(false);
    expect(mouseDown(screen.getByLabelText('Notes')).defaultPrevented).toBe(false);
  });

  it('leaves the marker behaviour alone for clicks that are not on a form control', () => {
    renderInMarker();
    expect(mouseDown(screen.getByText('label text')).defaultPrevented).toBe(true);
  });
});

describe('PinLayerSelect', () => {
  it('offers ungrouped and every layer except feed layers', async () => {
    render(<PinLayerSelect value="" onChange={() => {}} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Watch list' })).toBeTruthy());
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual(['Ungrouped', 'Watch list', 'Saved sites']);
  });

  it('still shows the feed layer a pin is already in, disabled', async () => {
    render(<PinLayerSelect value="feed1" onChange={() => {}} />);
    const feed = await screen.findByRole('option', { name: 'Quake feed (feed)' });
    expect((feed as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByLabelText('Layer') as HTMLSelectElement).value).toBe('feed1');
  });
});

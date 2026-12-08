'use client';

import React, { useEffect, useState } from 'react';
import { fetchLayers } from '@/lib/aiIntelClient';
import type { AIIntelLayer } from '@/types/aiIntel';

interface Props {
  /** Selected layer id; "" means ungrouped. */
  value: string;
  onChange: (layerId: string) => void;
  className?: string;
}

/**
 * Picks the pin layer a pin belongs to. Layers filled from a feed are left
 * out: each feed refresh replaces all of that layer's pins, so the backend
 * refuses to move a pin into one. A pin already in a feed layer still shows
 * it, disabled, so the current value stays visible.
 */
export function PinLayerSelect({ value, onChange, className }: Props) {
  const [layers, setLayers] = useState<AIIntelLayer[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchLayers()
      .then((res) => {
        if (!cancelled) setLayers(res.layers || []);
      })
      .catch(() => {
        if (!cancelled) setLayers([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const choices = (layers || []).filter((l) => !l.feed_url || l.id === value);
  const valueKnown = !value || choices.some((l) => l.id === value);

  return (
    <select
      aria-label="Layer"
      title="Pin layer"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      <option value="" className="bg-[#0a0a14]">
        Ungrouped
      </option>
      {choices.map((l) => (
        <option key={l.id} value={l.id} disabled={!!l.feed_url} className="bg-[#0a0a14]">
          {l.name}
          {l.feed_url ? ' (feed)' : ''}
        </option>
      ))}
      {!valueKnown && (
        <option value={value} className="bg-[#0a0a14]">
          {layers === null ? 'Loading…' : 'Unknown layer'}
        </option>
      )}
    </select>
  );
}

export default PinLayerSelect;

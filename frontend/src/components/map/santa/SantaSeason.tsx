'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { santaSeason } from './santaRoute';

const SantaLayer = dynamic(() => import('./SantaLayer'), { ssr: false });

/**
 * Turns Santa on every Christmas Eve and off again when he is home. The check runs once a
 * minute, so a map left open for days starts showing him without a reload. The rest of the
 * year nothing else is loaded.
 */
export function SantaSeason({ map, clicksPassThrough }: { map: MapLibreMap | null; clicksPassThrough: boolean }) {
  const [year, setYear] = useState<number | null>(null);
  useEffect(() => {
    const check = () => setYear(santaSeason(Date.now())?.year ?? null);
    check();
    const timer = window.setInterval(check, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return map && year ? <SantaLayer key={year} map={map} clicksPassThrough={clicksPassThrough} /> : null;
}

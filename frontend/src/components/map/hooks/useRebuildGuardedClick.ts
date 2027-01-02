import { useCallback, useEffect, useRef } from 'react';
import type { SelectedEntity } from '@/types/dashboard';

export const MAP_REBUILD_RELEASE_MS = 300;

export function useRebuildGuardedClick(
  isGlobe: boolean,
  onEntityClick: (entity: SelectedEntity | null) => void,
  releaseMs = MAP_REBUILD_RELEASE_MS,
) {
  const previousRef = useRef(isGlobe);
  const rebuildingRef = useRef(false);
  if (previousRef.current !== isGlobe) {
    previousRef.current = isGlobe;
    rebuildingRef.current = true;
  }

  useEffect(() => {
    if (!rebuildingRef.current) return;
    const timer = setTimeout(() => {
      rebuildingRef.current = false;
    }, releaseMs);
    return () => clearTimeout(timer);
  }, [isGlobe, releaseMs]);

  return useCallback(
    (entity: SelectedEntity | null) => {
      if (entity === null && rebuildingRef.current) return;
      onEntityClick(entity);
    },
    [onEntityClick],
  );
}

import { useCallback, useSyncExternalStore } from 'react';

export type DistanceUnit = 'mi' | 'km';

export const DISTANCE_UNIT_STORAGE_KEY = 'sb_distance_unit';

const DEFAULT_UNIT: DistanceUnit = 'mi';
let memoryUnit: DistanceUnit = DEFAULT_UNIT;
const listeners = new Set<() => void>();

export function readDistanceUnit(): DistanceUnit {
  try {
    const raw = window.localStorage.getItem(DISTANCE_UNIT_STORAGE_KEY);
    if (raw === 'km' || raw === 'mi') return raw;
  } catch {
    return memoryUnit;
  }
  return memoryUnit;
}

export function writeDistanceUnit(unit: DistanceUnit): void {
  memoryUnit = unit;
  try {
    window.localStorage.setItem(DISTANCE_UNIT_STORAGE_KEY, unit);
  } catch {
    return;
  } finally {
    listeners.forEach((listener) => listener());
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === DISTANCE_UNIT_STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useDistanceUnit(): [DistanceUnit, () => void] {
  const unit = useSyncExternalStore(subscribe, readDistanceUnit, () => DEFAULT_UNIT);
  const toggle = useCallback(() => {
    writeDistanceUnit(readDistanceUnit() === 'mi' ? 'km' : 'mi');
  }, []);
  return [unit, toggle];
}

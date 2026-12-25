import type { DataDrivenPropertyValueSpecification } from 'maplibre-gl';

export const UNSELECTED_TRACK_OPACITY = 0.25;

type SelectionRef = { type: string; id: unknown } | null | undefined;

export function selectionOpacity(
  selected: SelectionRef,
): DataDrivenPropertyValueSpecification<number> {
  if (!selected) return 1;
  return [
    'case',
    [
      'all',
      ['==', ['get', 'type'], selected.type],
      ['==', ['to-string', ['get', 'id']], String(selected.id)],
    ],
    1,
    UNSELECTED_TRACK_OPACITY,
  ];
}

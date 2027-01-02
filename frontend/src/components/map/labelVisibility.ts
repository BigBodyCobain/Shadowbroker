export type LabelBox = { left: number; right: number; top: number; bottom: number };

export type LabelGroup = { kind: string; rects: LabelBox[] };

export const CLUSTER_BLOCKED_KINDS: ReadonlySet<string> = new Set(['yacht', 'uav', 'quake']);

function overlaps(a: LabelBox, b: LabelBox, pad: number): boolean {
  return (
    a.left - pad < b.right && a.right + pad > b.left && a.top - pad < b.bottom && a.bottom + pad > b.top
  );
}

export function planLabelVisibility(input: {
  fixed: readonly LabelBox[];
  webglClusters: readonly LabelBox[];
  groups: readonly LabelGroup[];
  pad: number;
  clusterBlocked?: ReadonlySet<string>;
}): Map<string, boolean[]> {
  const blocked = input.clusterBlocked ?? CLUSTER_BLOCKED_KINDS;
  const placed: LabelBox[] = [...input.fixed];
  const result = new Map<string, boolean[]>();
  for (const group of input.groups) {
    const avoidClusters = blocked.has(group.kind);
    const visible = group.rects.map((rect) => {
      if (rect.right - rect.left === 0) return true;
      const hit =
        placed.some((box) => overlaps(rect, box, input.pad)) ||
        (avoidClusters && input.webglClusters.some((box) => overlaps(rect, box, input.pad)));
      if (hit) return false;
      placed.push(rect);
      return true;
    });
    result.set(group.kind, visible);
  }
  return result;
}

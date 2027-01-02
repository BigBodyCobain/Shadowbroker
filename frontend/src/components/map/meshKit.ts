/**
 * Small building blocks for the globe's 3D models (altitudeObjectsLayer, satelliteMeshes).
 *
 * Local frame: x = right, y = forward (nose / heading), z = up (away from Earth).
 * Each vertex: position (3), normal (3), tint (1). Tints: see TINT.
 */
export type Vec3 = [number, number, number];

/** What a vertex is made of; the model shader picks its colour from this. */
export const TINT = {
  /** The object's own colour. */
  body: 0,
  /** Solar cells on a wing along x: the shader turns them about x towards the camera. */
  wing: 1,
  /** The `glow` colour on a wing: turns with its cells. */
  wingRim: 0.4,
  /** Solar cells fixed to the body. */
  cells: 1.3,
  /** Rotor blades (aircraft only). */
  rotor: 2,
  silver: 3,
  gold: 4,
  dark: 5,
  /** The object's own colour, bright even in Earth's shadow. */
  glow: 6,
  /** A lighter shade of `glow`. */
  glowLight: 7,
} as const;

export type MeshBuilder = number[];

export function tri(out: MeshBuilder, a: Vec3, b: Vec3, c: Vec3, tint: number) {
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  for (const p of [a, b, c]) out.push(p[0], p[1], p[2], n[0] / len, n[1] / len, n[2] / len, tint);
}

/** Convex polygon (counter-clockwise seen from +z) extruded between z0 and z1. */
export function slab(out: MeshBuilder, polyIn: [number, number][], z0: number, z1: number, tint: number) {
  // Accept either winding: make it counter-clockwise so every face points outwards.
  let area = 0;
  for (let i = 0; i < polyIn.length; i++) {
    const [x0, y0] = polyIn[i];
    const [x1, y1] = polyIn[(i + 1) % polyIn.length];
    area += x0 * y1 - x1 * y0;
  }
  const poly = area < 0 ? [...polyIn].reverse() : polyIn;
  const top = poly.map(([x, y]) => [x, y, z1] as Vec3);
  const bot = poly.map(([x, y]) => [x, y, z0] as Vec3);
  for (let i = 1; i + 1 < poly.length; i++) {
    tri(out, top[0], top[i], top[i + 1], tint);
    tri(out, bot[0], bot[i + 1], bot[i], tint);
  }
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    tri(out, bot[i], bot[j], top[j], tint);
    tri(out, bot[i], top[j], top[i], tint);
  }
}

/** Polygon in the y/z plane (counter-clockwise seen from +x) extruded between x0 and x1. */
export function fin(out: MeshBuilder, poly: [number, number][], x0: number, x1: number, tint: number) {
  const tmp: MeshBuilder = [];
  // Build in a swapped frame (y→x, z→y, x→z), then rotate back: keeps one extrusion routine.
  slab(tmp, poly, x0, x1, tint);
  for (let i = 0; i < tmp.length; i += 7) {
    const [px, py, pz, nx, ny, nz, t] = tmp.slice(i, i + 7);
    out.push(pz, px, py, nz, nx, ny, t);
  }
}

export function box(out: MeshBuilder, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tint: number) {
  slab(out, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, tint);
}

/**
 * A rounded body along the y axis: elliptical cross-sections [y, half width, bottom z, top z]
 * from nose to tail, joined into a closed shell (ends capped).
 */
export function loft(out: MeshBuilder, stations: [number, number, number, number][], tint: number, segs = 10) {
  const rings = stations.map(([y, hw, zb, zt]) => {
    const zc = (zb + zt) / 2;
    const hz = (zt - zb) / 2;
    return Array.from({ length: segs }, (_, i) => {
      const a = (i / segs) * Math.PI * 2;
      return [Math.cos(a) * hw, y, zc + Math.sin(a) * hz] as Vec3;
    });
  });
  for (let r = 0; r + 1 < rings.length; r++) {
    const a = rings[r];
    const b = rings[r + 1];
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      // Outward winding with y decreasing from ring r to r + 1 (nose to tail).
      tri(out, a[i], b[j], b[i], tint);
      tri(out, a[i], a[j], b[j], tint);
    }
  }
  const capAt = (ring: Vec3[], flip: boolean) => {
    const c: Vec3 = [0, ring[0][1], ring.reduce((t, p) => t + p[2], 0) / ring.length];
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      if (flip) tri(out, c, ring[j], ring[i], tint);
      else tri(out, c, ring[i], ring[j], tint);
    }
  };
  capAt(rings[0], true);
  capAt(rings[rings.length - 1], false);
}

/** A thin blade in the x/y plane, centred on (cx, cy), at angle a, from -L to +L. */
export function bladeXY(cx: number, cy: number, a: number, L: number, w: number): [number, number][] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [cx - L * c - w * s, cy - L * s + w * c],
    [cx + L * c - w * s, cy + L * s + w * c],
    [cx + L * c + w * s, cy + L * s - w * c],
    [cx - L * c + w * s, cy - L * s - w * c],
  ];
}

/**
 * A surface of revolution: `profile` is [radius, height] from bottom to top, turned about
 * `axis` through `origin`. Round (smooth) around the axis.
 */
export function revolve(
  out: MeshBuilder,
  profile: [number, number][],
  origin: Vec3,
  axis: Vec3,
  tint: number,
  segs = 16,
) {
  const L = Math.hypot(...axis);
  const d: Vec3 = [axis[0] / L, axis[1] / L, axis[2] / L];
  const ref: Vec3 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const u0 = cross(ref, d);
  const ul = Math.hypot(...u0);
  const u: Vec3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
  const v = cross(d, u);
  const put = (a: number, r: number, h: number, nr: number, nh: number) => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const e = (k: number) => c * u[k] + s * v[k];
    out.push(
      origin[0] + r * e(0) + h * d[0], origin[1] + r * e(1) + h * d[1], origin[2] + r * e(2) + h * d[2],
      nr * e(0) + nh * d[0], nr * e(1) + nh * d[1], nr * e(2) + nh * d[2],
      tint,
    );
  };
  for (let p = 0; p + 1 < profile.length; p++) {
    const [r0, h0] = profile[p];
    const [r1, h1] = profile[p + 1];
    const len = Math.hypot(h1 - h0, r1 - r0) || 1;
    const nr = (h1 - h0) / len;
    const nh = (r0 - r1) / len;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const b = ((i + 1) / segs) * Math.PI * 2;
      if (r0 > 0) {
        put(a, r0, h0, nr, nh);
        put(b, r0, h0, nr, nh);
        put(b, r1, h1, nr, nh);
      }
      if (r1 > 0) {
        put(a, r0, h0, nr, nh);
        put(b, r1, h1, nr, nh);
        put(a, r1, h1, nr, nh);
      }
    }
  }
}

/** A closed cylinder (or cone) from h0 to h1 along `axis`. */
export function tube(out: MeshBuilder, origin: Vec3, axis: Vec3, h0: number, h1: number, r0: number, r1: number, tint: number, segs = 16) {
  revolve(out, [[0, h0], [r0, h0], [r1, h1], [0, h1]], origin, axis, tint, segs);
}

/** A sphere. */
export function ball(out: MeshBuilder, c: Vec3, r: number, tint: number, segs = 20) {
  const rows = Math.round(segs / 2);
  const profile = Array.from({ length: rows + 1 }, (_, i) => {
    const a = -Math.PI / 2 + (i / rows) * Math.PI;
    return [i === 0 || i === rows ? 0 : Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  });
  const at = out.length;
  revolve(out, profile, c, [0, 0, 1], tint, segs);
  for (let i = at; i < out.length; i += 7) {
    // Smooth all over: the normal of a sphere is its radius.
    for (let k = 0; k < 3; k++) out[i + 3 + k] = (out[i + k] - c[k]) / r;
  }
}

/** A ball covered in square solar cells, like Telstar: rows of tiles just above a ball of the frame's tint. */
export function tiledBall(out: MeshBuilder, r: number, frame: number, tile: (row: number, i: number) => number, around = 10) {
  // The frame sits low enough that a flat tile's middle never sinks into it.
  ball(out, [0, 0, 0], r * 0.925, frame, 22);
  const R = r;
  const rad = Math.PI / 180;
  const on = (lat: number, lng: number, k: number): Vec3 => [Math.cos(lat) * Math.cos(lng) * k, Math.cos(lat) * Math.sin(lng) * k, Math.sin(lat) * k];
  const rows = [[-82, -54, 0.5], [-51.5, -29, 0.8], [-26.5, -2, 1], [2, 26.5, 1], [29, 51.5, 0.8], [54, 82, 0.5]];
  rows.forEach(([a, b, share], row) => {
    const n = Math.max(5, Math.round(around * share));
    const w = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const l0 = (i + 0.04) * w;
      const l1 = (i + 0.96) * w;
      // Each corner keeps the sphere's own normal, so the ball shades round.
      const c: [number, number][] = [[a * rad, l0], [a * rad, l1], [b * rad, l1], [b * rad, l0]];
      for (const j of [0, 1, 2, 0, 2, 3]) out.push(...on(c[j][0], c[j][1], R), ...on(c[j][0], c[j][1], 1), tile(row, i));
    }
  });
}

/** A bowl antenna opening along `axis`, its back at `origin`, with a feed on a mast. */
export function dish(out: MeshBuilder, origin: Vec3, axis: Vec3, R: number, depth: number, front: number, back: number) {
  const steps = 4;
  const bowl = Array.from({ length: steps + 1 }, (_, i) => [(i / steps) * R, (i / steps) ** 2 * depth] as [number, number]);
  // Outside, then the inside a hair above it (each lit from its own side).
  revolve(out, bowl, origin, axis, back, 20);
  revolve(out, [...bowl].reverse().map(([r, h]) => [r * 0.985, h + 0.02] as [number, number]), origin, axis, front, 20);
  tube(out, origin, axis, 0.02, depth + R * 0.45, 0.018, 0.018, TINT.silver, 5);
  tube(out, origin, axis, depth + R * 0.4, depth + R * 0.55, 0.05, 0.03, TINT.gold, 8);
}

/** A straight rod between two points. */
export function rod(out: MeshBuilder, a: Vec3, b: Vec3, r: number, tint: number) {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  tube(out, a, d, 0, Math.hypot(...d), r, r, tint, 6);
}

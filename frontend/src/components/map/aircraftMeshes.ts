/**
 * The globe's aircraft models: one shape per family of aircraft, to real proportions.
 * aircraftTypes.ts picks the shape from the type code.
 *
 * Frame as in meshKit: x right, y forward (nose), z up. Every model is about 1.24 units along
 * its longer side (nose to tail, or wing tip to wing tip).
 */
import { ball, bladeXY, box, fin, loft, revolve, rod, slab, tube, TINT, type MeshBuilder, type Vec3 } from '@/components/map/meshKit';
import type { AircraftMesh } from '@/components/map/aircraftTypes';

const { body, dark, rotor } = TINT;
/** The aircraft's own colour, lightened (engines, gear, struts). */
const light = TINT.silver;
const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const UP: Vec3 = [0, 0, 1];

type Surface = {
  /** Leading edge at the root (y), and how far out the root is. */
  y: number;
  from?: number;
  root: number;
  span: number;
  sweep: number;
  tip: number;
  z?: number;
  /** Half thickness. */
  t?: number;
  /** Rise per unit of span. */
  dih?: number;
};
type Section = [y: number, halfWidth: number, bottom: number, top: number];

/**
 * Draws an aircraft from its parts, at one of three levels of detail: `full` close up, `lite`
 * at middle zooms (rounder parts with fewer sides, no small fittings), and `bold` zoomed out,
 * where each is a few pixels: flat, broader parts, and no small ones.
 */
export type Detail = 'full' | 'lite' | 'bold';
class Airframe {
  m: MeshBuilder = [];
  readonly bold: boolean;
  readonly lite: boolean;
  constructor(detail: Detail = 'full') {
    this.bold = detail === 'bold';
    this.lite = detail === 'lite';
  }

  /** How many sides a round part gets. */
  private sides(n: number) {
    return this.lite ? Math.max(5, Math.round(n * 0.6)) : n;
  }

  /** Fuselage, as cross-sections from nose to tail. */
  hull(sections: Section[], segs = 10) {
    if (!this.bold) return loft(this.m, sections, body, this.sides(segs));
    const right = sections.map(([y, hw]) => [hw * 1.35, y] as [number, number]);
    const left = [...right].reverse().map(([x, y]) => [-x, y] as [number, number]);
    slab(this.m, [...right, ...left], -0.02, 0.05, body);
  }

  /** A round fuselage from `nose` to `tail`, half width `hw`. */
  tubeHull(nose: number, tail: number, hw: number, o: { taper?: number; height?: number; blunt?: number } = {}) {
    const h = hw * (o.height ?? 1.05);
    const L = nose - tail;
    const taper = o.taper ?? 0.34;
    const blunt = o.blunt ?? 1;
    this.hull([
      [nose, hw * 0.12, -h * 0.25, -h * 0.02],
      [nose - hw * 0.55 * blunt, hw * 0.6, -h * 0.75, h * 0.45],
      [nose - hw * 1.8 * blunt, hw, -h, h],
      [tail + L * taper, hw, -h, h],
      [tail + L * taper * 0.4, hw * 0.62, -h * 0.28, h * 0.97],
      [tail, hw * 0.16, h * 0.42, h * 0.8],
    ]);
  }

  /** A pair of wings (or tailplanes). */
  wings(w: Surface) {
    const z = w.z ?? 0;
    const from = w.from ?? 0;
    const k = this.bold ? 1.4 : 1;
    const t = this.bold ? 0.02 : (w.t ?? 0.013);
    for (const s of [-1, 1]) {
      const at = this.m.length;
      slab(this.m, [[s * from, w.y], [s * w.span, w.y - w.sweep], [s * w.span, w.y - w.sweep - w.tip * k], [s * from, w.y - w.root * k]], z - t, z + t, body);
      if (w.dih && !this.bold) {
        for (let i = at; i < this.m.length; i += 7) this.m[i + 2] += w.dih * (Math.abs(this.m[i]) - from);
      }
    }
  }

  /** An upright surface: leading edge at (y, z), up by h. With x, one each side; `lean` tilts them outwards. */
  tail(o: { x?: number; y: number; z: number; root: number; h: number; sweep: number; tip: number; lean?: number }) {
    if (this.bold) return;
    for (const s of o.x ? [-1, 1] : [1]) {
      const at = this.m.length;
      fin(this.m, [[o.y, o.z], [o.y - o.sweep, o.z + o.h], [o.y - o.sweep - o.tip, o.z + o.h], [o.y - o.root, o.z]], -0.011, 0.011, body);
      for (let i = at; i < this.m.length; i += 7) this.m[i] += s * ((o.x ?? 0) + (o.lean ?? 0) * (this.m[i + 2] - o.z));
    }
  }

  /** Jet engines at ±x (one if x is 0): intake at y, `len` long, radius r. */
  jets(x: number, y: number, z: number, r: number, len: number) {
    if (this.bold) return;
    for (const s of x ? [-1, 1] : [1]) {
      const at: Vec3 = [s * x, 0, z];
      revolve(this.m, [[r * 0.5, y - len], [r, y - len * 0.6], [r, y]], at, Y, light, this.sides(10));
      if (this.lite) continue;
      revolve(this.m, [[0, y - len + 0.004], [r * 0.5, y - len]], at, Y, dark, 8);
      revolve(this.m, [[r, y], [0, y - 0.004]], at, Y, dark, 10);
    }
  }

  /** Propeller engines at ±x: spinner at y, nacelle `len` long (0: none), blades of length R. */
  props(x: number, y: number, z: number, r: number, len: number, R: number) {
    for (const s of x ? [-1, 1] : [1]) {
      const cx = s * x;
      if (this.bold) {
        if (x) slab(this.m, [[cx - r * 1.3, y], [cx + r * 1.3, y], [cx + r, y - len], [cx - r, y - len]], -0.01, 0.055, body);
        continue;
      }
      if (len > 0) revolve(this.m, [[0, y - len], [r * 0.7, y - len], [r, y - len * 0.6], [r, y - 0.02]], [cx, 0, z], Y, body, this.sides(8));
      if (!this.lite) tube(this.m, [cx, 0, z], Y, y - 0.02, y + 0.03, r * 0.9, r * 0.15, light, 8);
      box(this.m, cx - R, cx + R, y - 0.004, y + 0.006, z - 0.014, z + 0.014, rotor);
      box(this.m, cx - 0.014, cx + 0.014, y - 0.004, y + 0.006, z - R, z + R, rotor);
    }
  }

  /** A flat raised patch: cockpit glass, panels, fairings. */
  patch(poly: [number, number][], z0: number, z1: number, tint: number = dark) {
    if (!this.bold) slab(this.m, poly, z0, z1, tint);
  }

  /** A bubble canopy from y0 (front) to y1. */
  canopy(y0: number, y1: number, hw: number, z: number, h: number) {
    if (this.bold) return;
    const L = y0 - y1;
    loft(this.m, [[y0, hw * 0.2, z - 0.01, z + h * 0.15], [y0 - L * 0.35, hw, z - 0.01, z + h], [y0 - L * 0.65, hw * 0.9, z - 0.01, z + h * 0.9], [y1, hw * 0.3, z - 0.01, z + h * 0.15]], dark, this.sides(8));
  }

  strut(a: Vec3, b: Vec3, r = 0.009, tint: number = light) {
    if (!this.bold && !this.lite) rod(this.m, a, b, r, tint);
  }

  pod(origin: Vec3, axis: Vec3, h0: number, h1: number, r0: number, r1: number, tint: number = light, segs = 10) {
    if (!this.bold) tube(this.m, origin, axis, h0, h1, r0, r1, tint, this.sides(segs));
  }

  /** Main rotor (kept in the silhouette, with wider blades). */
  rotor(x: number, y: number, z: number, R: number, blades: number, turn = Math.PI / 4) {
    const w = this.bold ? 0.042 : 0.028;
    for (let i = 0; i < blades; i++) {
      const a = turn + (i / blades) * Math.PI * 2;
      slab(this.m, bladeXY(x + (Math.cos(a) * R) / 2, y + (Math.sin(a) * R) / 2, a, R / 2, w), z, z + 0.014, rotor);
    }
    this.pod([x, y, 0], UP, z - 0.08, z + 0.025, 0.032, 0.032, light, 8);
  }

  tailRotor(x: number, y: number, z: number, R: number) {
    if (this.bold) return;
    for (const a of [Math.PI / 4, -Math.PI / 4]) fin(this.m, bladeXY(y, z, a, R, 0.013), x, x + 0.01, rotor);
  }

  skids(y0: number, y1: number, x: number, z: number) {
    for (const s of [-1, 1]) {
      this.strut([s * x, y0, z], [s * x, y1, z], 0.013);
      for (const y of [y0 - 0.1, y1 + 0.08]) this.strut([s * x * 0.5, y, z + 0.13], [s * x, y, z], 0.011);
    }
  }

  wheels(x: number, y: number, z: number, r: number, strutX: number) {
    if (this.lite) return;
    for (const s of [-1, 1]) {
      this.strut([s * strutX, y, z + 0.09], [s * x, y, z], 0.012);
      this.pod([s * x, y, z], X, -0.013, 0.013, r, r, dark, 8);
    }
  }

  /** Cockpit windows on a round nose whose tip is at y. */
  windscreen(y: number, hw: number, h = 1) {
    this.patch([[-hw * 0.62, y - hw * 1.05], [-hw * 0.4, y - hw * 0.55], [hw * 0.4, y - hw * 0.55], [hw * 0.62, y - hw * 1.05], [hw * 0.45, y - hw * 1.35], [-hw * 0.45, y - hw * 1.35]], hw * 0.2, hw * 1.0 * h);
  }
}

// ─── Shared assemblies ──────────────────────────────────────────────────────

/** The swept tail group of a jet airliner. */
function jetTail(a: Airframe, tail: number, hw: number, k = 1) {
  a.wings({ y: tail + 0.2 * k, from: hw * 0.4, root: 0.12 * k, span: 0.2 * k, sweep: 0.1 * k, tip: 0.05 * k, z: hw * 0.45 });
  a.tail({ y: tail + 0.26 * k, z: hw * 0.8, root: 0.19 * k, h: 0.19 * k, sweep: 0.17 * k, tip: 0.08 * k });
}

/** A T-tail: the tailplane on top of the fin. */
function tTail(a: Airframe, y: number, z: number, o: { root: number; h: number; sweep: number; span: number; chord: number; swept?: number }) {
  a.tail({ y, z, root: o.root, h: o.h, sweep: o.sweep, tip: o.chord * 1.1 });
  a.wings({ y: y - o.sweep + 0.01, root: o.chord, span: o.span, sweep: o.swept ?? 0.02, tip: o.chord * 0.6, z: z + o.h });
}

function winglets(a: Airframe, x: number, y: number, z: number, h: number, chord: number) {
  if (a.lite) return;
  a.tail({ x, y, z, root: chord, h, sweep: chord * 0.7, tip: chord * 0.5, lean: 0.25 });
}

function airliner(a: Airframe, o: { hw: number; wing: Surface; jets: [x: number, y: number, r: number, len: number][]; tail?: number; tips?: number; height?: number }) {
  const { hw, wing } = o;
  const wz = -hw * 0.55;
  a.tubeHull(0.62, -0.62, hw, { height: o.height });
  a.windscreen(0.62, hw, o.height);
  a.wings({ z: wz, dih: 0.09, from: hw * 0.5, ...wing });
  // The wing's broad root, where the gear folds in.
  const back = wing.y - wing.root;
  a.patch([[-hw * 1.5, wing.y - wing.root * 0.35], [0, wing.y + 0.05], [hw * 1.5, wing.y - wing.root * 0.35], [hw * 1.5, back - 0.03], [-hw * 1.5, back - 0.03]], -hw * 0.8, -hw * 0.4, body);
  for (const [x, y, r, len] of o.jets) a.jets(x, y, wz - r * 0.9 + 0.09 * x, r, len);
  if (o.tips) winglets(a, wing.span - 0.005, wing.y - wing.sweep, wz + 0.09 * wing.span, o.tips, wing.tip);
  jetTail(a, -0.62, hw, o.tail);
}

/** A helicopter's rounded cabin. */
function cabin(a: Airframe, y0: number, y1: number, hw: number, zb: number, zt: number) {
  const L = y0 - y1;
  const mid = (zb + zt) / 2;
  a.hull([
    [y0, hw * 0.15, mid - 0.05, mid - 0.01],
    [y0 - L * 0.08, hw * 0.62, zb * 0.78, mid + 0.03],
    [y0 - L * 0.25, hw * 0.95, zb, zt * 0.78],
    [y0 - L * 0.48, hw, zb, zt],
    [y0 - L * 0.78, hw * 0.9, zb * 0.88, zt],
    [y1, hw * 0.45, zb * 0.2, zt * 0.8],
  ]);
}

/** A flat disc in the silhouette. */
function disc(a: Airframe, y: number, R: number, z0: number, z1: number) {
  const ring = Array.from({ length: 12 }, (_, i) => {
    const t = (i / 12) * Math.PI * 2;
    return [Math.cos(t) * R, y + Math.sin(t) * R] as [number, number];
  });
  slab(a.m, ring, z0, z1, body);
}

/** The rotating radar dish of an early-warning aircraft. */
function radome(a: Airframe, y: number, z: number, R: number) {
  if (a.bold) return disc(a, y, R, 0.06, 0.08);
  for (const s of [-1, 1]) a.strut([s * 0.035, y, 0.04], [s * 0.06, y, z], 0.013);
  revolve(a.m, [[0, z - 0.02], [R * 0.9, z - 0.012], [R, z], [R * 0.9, z + 0.018], [0, z + 0.032]], [0, y, 0], UP, light, 24);
  box(a.m, -R * 0.94, R * 0.94, y - 0.024, y + 0.024, z + 0.0, z + 0.036, dark);
}

/** Four engines on a slim older fuselage (707 family). */
function seven07(a: Airframe) {
  airliner(a, { hw: 0.052, wing: { y: 0.18, root: 0.24, span: 0.58, sweep: 0.36, tip: 0.07 }, jets: [[0.2, 0.15, 0.03, 0.14], [0.38, 0.01, 0.03, 0.14]], tail: 1.05 });
}

// ─── The fleet ──────────────────────────────────────────────────────────────

type Built = Exclude<AircraftMesh, 'heli'>;

const BUILD: Record<Built, (a: Airframe) => void> = {
  plane: (a) => airliner(a, { hw: 0.066, wing: { y: 0.19, root: 0.24, span: 0.6, sweep: 0.3, tip: 0.065 }, jets: [[0.2, 0.2, 0.038, 0.16]], tips: 0.06 }),
  wideTwin: (a) => airliner(a, { hw: 0.054, wing: { y: 0.2, root: 0.27, span: 0.645, sweep: 0.36, tip: 0.04 }, jets: [[0.2, 0.23, 0.05, 0.18]], tail: 1 }),
  wideQuad: (a) => airliner(a, { hw: 0.055, wing: { y: 0.2, root: 0.24, span: 0.6, sweep: 0.35, tip: 0.05 }, jets: [[0.19, 0.19, 0.03, 0.13], [0.39, 0.05, 0.03, 0.13]], tips: 0.06 }),
  jumbo(a) {
    airliner(a, { hw: 0.06, wing: { y: 0.22, root: 0.29, span: 0.57, sweep: 0.38, tip: 0.06 }, jets: [[0.2, 0.18, 0.033, 0.14], [0.37, 0.04, 0.033, 0.14]], tips: 0.06, tail: 1.08 });
    if (a.bold) return;
    // The upper deck and its own cockpit.
    loft(a.m, [[0.57, 0.015, 0.03, 0.05], [0.5, 0.045, 0.03, 0.1], [0.24, 0.045, 0.03, 0.102], [0.08, 0.02, 0.03, 0.062]], light, 10);
    a.patch([[-0.03, 0.53], [0.03, 0.53], [0.038, 0.49], [-0.038, 0.49]], 0.05, 0.104);
  },
  superJumbo(a) {
    airliner(a, { hw: 0.066, height: 1.35, wing: { y: 0.24, root: 0.35, span: 0.66, sweep: 0.4, tip: 0.06 }, jets: [[0.22, 0.18, 0.036, 0.15], [0.42, 0.03, 0.036, 0.15]], tail: 1.2, tips: 0.04 });
    if (a.bold) return;
    // Two rows of windows.
    if (a.lite) return;
    for (const s of [-1, 1]) {
      for (const [x, z] of [[0.062, 0.0], [0.05, 0.048]]) {
        for (let y = -0.2; y < 0.44; y += 0.08) box(a.m, s * x - 0.006, s * x + 0.006, y, y + 0.042, z, z + 0.013, dark);
      }
    }
  },
  triJet(a) {
    airliner(a, { hw: 0.06, wing: { y: 0.16, root: 0.27, span: 0.52, sweep: 0.33, tip: 0.06 }, jets: [[0.18, 0.17, 0.038, 0.16]], tips: 0.06 });
    a.jets(0, -0.34, 0.12, 0.038, 0.28);
  },
  rearJet(a) {
    a.tubeHull(0.62, -0.6, 0.05);
    a.windscreen(0.62, 0.05);
    a.wings({ y: 0.08, from: 0.02, root: 0.22, span: 0.46, sweep: 0.24, tip: 0.065, z: -0.03, dih: 0.07 });
    winglets(a, 0.455, -0.16, 0, 0.05, 0.065);
    a.jets(0.088, -0.22, 0.022, 0.034, 0.18);
    tTail(a, -0.38, 0.04, { root: 0.19, h: 0.17, sweep: 0.13, span: 0.18, chord: 0.085, swept: 0.06 });
  },
  turboTwin(a) {
    a.tubeHull(0.58, -0.6, 0.06, { taper: 0.4 });
    a.windscreen(0.58, 0.06);
    a.wings({ y: 0.16, root: 0.135, span: 0.62, sweep: 0.035, tip: 0.075, z: 0.068 });
    a.props(0.185, 0.25, 0.045, 0.034, 0.28, 0.1);
    a.patch([[-0.095, 0.1], [0.095, 0.1], [0.095, -0.1], [-0.095, -0.1]], -0.06, -0.02, body); // gear fairings
    tTail(a, -0.38, 0.05, { root: 0.2, h: 0.18, sweep: 0.1, span: 0.19, chord: 0.085 });
  },
  kingAir(a) {
    a.tubeHull(0.52, -0.54, 0.062, { taper: 0.42, blunt: 1.6 });
    a.windscreen(0.46, 0.062);
    a.wings({ y: 0.13, root: 0.15, span: 0.62, sweep: 0.05, tip: 0.07, z: -0.04, dih: 0.08 });
    a.props(0.19, 0.27, -0.015, 0.036, 0.3, 0.105);
    tTail(a, -0.33, 0.05, { root: 0.19, h: 0.17, sweep: 0.12, span: 0.2, chord: 0.085 });
  },
  turboSingle(a) {
    a.hull([[0.46, 0.028, -0.04, 0.02], [0.36, 0.045, -0.06, 0.04], [0.22, 0.066, -0.07, 0.075], [-0.12, 0.066, -0.065, 0.078], [-0.36, 0.035, -0.02, 0.06], [-0.54, 0.012, 0.02, 0.045]]);
    a.windscreen(0.28, 0.066, 1.2);
    a.wings({ y: 0.12, root: 0.15, span: 0.62, sweep: 0.05, tip: 0.07, z: -0.045, dih: 0.09 });
    winglets(a, 0.615, 0.07, 0.005, 0.045, 0.07);
    a.props(0, 0.47, -0.01, 0.034, 0, 0.12);
    tTail(a, -0.34, 0.045, { root: 0.18, h: 0.17, sweep: 0.12, span: 0.19, chord: 0.08 });
  },
  caravan(a) {
    a.hull([[0.46, 0.032, -0.05, 0.015], [0.32, 0.05, -0.07, 0.035], [0.22, 0.064, -0.07, 0.085], [-0.16, 0.062, -0.06, 0.085], [-0.34, 0.034, -0.015, 0.07], [-0.54, 0.012, 0.025, 0.055]]);
    a.windscreen(0.28, 0.064, 1.4);
    a.wings({ y: 0.16, root: 0.155, span: 0.64, sweep: 0.045, tip: 0.06, z: 0.094 });
    a.props(0, 0.47, -0.015, 0.036, 0, 0.12);
    a.patch([[-0.04, 0.22], [0.04, 0.22], [0.04, -0.16], [-0.04, -0.16]], -0.105, -0.06, light); // cargo pod
    for (const s of [-1, 1]) a.strut([s * 0.05, 0.08, -0.05], [s * 0.32, 0.08, 0.085], 0.011);
    a.wheels(0.15, 0.02, -0.15, 0.034, 0.04);
    a.wings({ y: -0.4, from: 0.01, root: 0.1, span: 0.2, sweep: 0.03, tip: 0.07, z: 0.045 });
    a.tail({ y: -0.32, z: 0.06, root: 0.19, h: 0.18, sweep: 0.12, tip: 0.08 });
  },
  highWing(a) {
    a.hull([[0.4, 0.035, -0.055, 0.015], [0.26, 0.05, -0.07, 0.03], [0.15, 0.066, -0.075, 0.095], [-0.08, 0.058, -0.065, 0.095], [-0.24, 0.032, -0.03, 0.055], [-0.46, 0.012, 0.01, 0.04]]);
    a.windscreen(0.23, 0.066, 1.45);
    a.wings({ y: 0.16, root: 0.15, span: 0.62, sweep: 0.015, tip: 0.1, z: 0.102, dih: 0.03 });
    a.props(0, 0.41, -0.02, 0.036, 0, 0.125);
    for (const s of [-1, 1]) a.strut([s * 0.05, 0.08, -0.06], [s * 0.3, 0.09, 0.1], 0.01);
    a.wheels(0.16, 0.03, -0.15, 0.036, 0.04);
    a.pod([0, 0.3, -0.15], X, -0.013, 0.013, 0.032, 0.032, dark, 8);
    a.strut([0, 0.31, -0.05], [0, 0.3, -0.15], 0.01);
    a.wings({ y: -0.35, from: 0.01, root: 0.11, span: 0.2, sweep: 0.03, tip: 0.07, z: 0.025 });
    a.tail({ y: -0.26, z: 0.035, root: 0.19, h: 0.17, sweep: 0.13, tip: 0.065 });
  },
  lowWing(a) {
    a.hull([[0.42, 0.034, -0.05, 0.02], [0.28, 0.052, -0.06, 0.04], [0.1, 0.066, -0.065, 0.05], [-0.12, 0.056, -0.055, 0.055], [-0.28, 0.03, -0.02, 0.05], [-0.46, 0.011, 0.01, 0.04]]);
    a.canopy(0.2, -0.16, 0.058, 0.035, 0.07);
    a.wings({ y: 0.15, root: 0.16, span: 0.61, sweep: 0.02, tip: 0.1, z: -0.045, dih: 0.11 });
    a.props(0, 0.43, -0.012, 0.036, 0, 0.125);
    a.wings({ y: -0.35, from: 0.01, root: 0.1, span: 0.2, sweep: 0.02, tip: 0.07, z: 0.025 });
    a.tail({ y: -0.28, z: 0.04, root: 0.18, h: 0.15, sweep: 0.12, tip: 0.065 });
  },
  lightTwin(a) {
    a.hull([[0.48, 0.015, -0.03, 0.0], [0.36, 0.048, -0.055, 0.03], [0.16, 0.066, -0.065, 0.06], [-0.1, 0.06, -0.055, 0.065], [-0.28, 0.032, -0.02, 0.055], [-0.48, 0.011, 0.015, 0.045]]);
    a.canopy(0.24, -0.1, 0.056, 0.04, 0.06);
    a.wings({ y: 0.15, root: 0.16, span: 0.61, sweep: 0.04, tip: 0.085, z: -0.04, dih: 0.1 });
    a.props(0.18, 0.25, -0.012, 0.04, 0.26, 0.105);
    a.wings({ y: -0.36, from: 0.01, root: 0.11, span: 0.21, sweep: 0.03, tip: 0.07, z: 0.03 });
    a.tail({ y: -0.28, z: 0.045, root: 0.2, h: 0.16, sweep: 0.13, tip: 0.07 });
  },
  biplane(a) {
    a.hull([[0.4, 0.05, -0.05, 0.05], [0.3, 0.058, -0.06, 0.055], [0.0, 0.052, -0.055, 0.05], [-0.25, 0.03, -0.02, 0.045], [-0.46, 0.011, 0.01, 0.035]]);
    a.wings({ y: 0.26, root: 0.14, span: 0.58, sweep: 0.03, tip: 0.12, z: 0.15 });
    a.wings({ y: 0.12, from: 0.03, root: 0.14, span: 0.52, sweep: 0.02, tip: 0.12, z: -0.05, dih: 0.04 });
    for (const s of [-1, 1]) for (const x of [0.09, 0.42]) a.strut([s * x, 0.08, -0.04], [s * x, 0.18, 0.15], 0.011);
    a.canopy(0.04, -0.12, 0.038, 0.04, 0.045);
    a.props(0, 0.41, 0, 0.05, 0, 0.135);
    a.wheels(0.12, 0.2, -0.15, 0.036, 0.03);
    a.wings({ y: -0.34, from: 0.01, root: 0.12, span: 0.2, sweep: 0.03, tip: 0.08, z: 0.02 });
    a.tail({ y: -0.3, z: 0.03, root: 0.17, h: 0.14, sweep: 0.08, tip: 0.09 });
  },
  glider(a) {
    a.hull([[0.3, 0.008, -0.02, -0.005], [0.22, 0.034, -0.035, 0.025], [0.1, 0.04, -0.035, 0.035], [-0.04, 0.022, -0.01, 0.025], [-0.4, 0.01, 0.0, 0.02]]);
    a.canopy(0.24, 0.08, 0.031, 0.015, 0.038);
    a.wings({ y: 0.08, root: 0.075, span: 0.74, sweep: 0.025, tip: 0.03, z: 0.02, t: 0.008, dih: 0.06 });
    tTail(a, -0.3, 0.015, { root: 0.1, h: 0.11, sweep: 0.04, span: 0.13, chord: 0.05 });
  },
  texan(a) {
    a.hull([[0.46, 0.03, -0.04, 0.02], [0.34, 0.046, -0.055, 0.04], [0.12, 0.052, -0.06, 0.05], [-0.12, 0.048, -0.05, 0.06], [-0.3, 0.026, -0.015, 0.05], [-0.48, 0.01, 0.015, 0.04]]);
    a.canopy(0.24, -0.14, 0.043, 0.035, 0.085);
    a.wings({ y: 0.16, root: 0.2, span: 0.52, sweep: 0.06, tip: 0.1, z: -0.045, dih: 0.1 });
    a.props(0, 0.47, -0.01, 0.036, 0, 0.135);
    a.wings({ y: -0.32, from: 0.01, root: 0.13, span: 0.2, sweep: 0.05, tip: 0.075, z: 0.02 });
    a.tail({ y: -0.22, z: 0.045, root: 0.22, h: 0.18, sweep: 0.16, tip: 0.07 });
  },
  bizJet(a) {
    a.tubeHull(0.62, -0.6, 0.048, { taper: 0.38, blunt: 1.7 });
    a.windscreen(0.56, 0.048);
    // Cabin windows.
    if (!a.bold) for (const s of [-1, 1]) for (let i = 0; i < 4; i++) box(a.m, s * 0.046 - 0.007, s * 0.046 + 0.007, 0.06 + i * 0.08, 0.1 + i * 0.08, 0.004, 0.026, dark);
    a.wings({ y: 0.08, from: 0.015, root: 0.26, span: 0.57, sweep: 0.33, tip: 0.06, z: -0.035, dih: 0.06 });
    winglets(a, 0.565, -0.25, 0, 0.085, 0.06);
    a.jets(0.088, -0.2, 0.03, 0.037, 0.2);
    tTail(a, -0.36, 0.045, { root: 0.2, h: 0.17, sweep: 0.14, span: 0.2, chord: 0.085, swept: 0.09 });
  },
  lightJet(a) {
    a.tubeHull(0.56, -0.54, 0.056, { taper: 0.42, blunt: 1.9 });
    a.windscreen(0.46, 0.056, 1.1);
    a.wings({ y: 0.1, from: 0.015, root: 0.17, span: 0.58, sweep: 0.08, tip: 0.07, z: -0.045, dih: 0.07 });
    a.jets(0.098, -0.14, 0.035, 0.04, 0.18);
    tTail(a, -0.32, 0.05, { root: 0.19, h: 0.16, sweep: 0.13, span: 0.2, chord: 0.08, swept: 0.04 });
  },
  visionJet(a) {
    a.tubeHull(0.46, -0.44, 0.078, { taper: 0.5, blunt: 1.7 });
    a.windscreen(0.36, 0.078, 1.1);
    a.wings({ y: 0.08, from: 0.02, root: 0.15, span: 0.6, sweep: 0.04, tip: 0.08, z: -0.05, dih: 0.08 });
    a.jets(0, -0.04, 0.13, 0.048, 0.24);
    a.tail({ x: 0.03, y: -0.28, z: 0.03, root: 0.15, h: 0.18, sweep: 0.12, tip: 0.08, lean: 1.1 });
    if (a.bold) a.wings({ y: -0.28, root: 0.12, span: 0.22, sweep: 0.1, tip: 0.06 });
  },

  fighter(a) {
    a.hull([[0.62, 0.006, -0.015, 0.0], [0.5, 0.032, -0.03, 0.025], [0.3, 0.052, -0.055, 0.05], [0.0, 0.066, -0.06, 0.06], [-0.32, 0.055, -0.045, 0.055], [-0.48, 0.042, -0.035, 0.045]]);
    a.canopy(0.44, 0.14, 0.038, 0.03, 0.075);
    a.wings({ y: 0.26, from: 0.03, root: 0.2, span: 0.1, sweep: 0.2, tip: 0.02 }); // strakes
    a.wings({ y: 0.08, from: 0.04, root: 0.34, span: 0.41, sweep: 0.27, tip: 0.075 });
    for (const s of [-1, 1]) a.pod([s * 0.418, 0, 0], Y, -0.36, -0.06, 0.013, 0.005, light, 6); // missiles
    a.wings({ y: -0.36, from: 0.03, root: 0.17, span: 0.23, sweep: 0.13, tip: 0.06, z: -0.005 });
    a.tail({ y: -0.2, z: 0.05, root: 0.26, h: 0.21, sweep: 0.2, tip: 0.1 });
    a.patch([[-0.042, 0.22], [0.042, 0.22], [0.042, 0.15], [-0.042, 0.15]], -0.09, -0.04); // chin intake
    a.jets(0, -0.44, 0.005, 0.042, 0.1);
  },
  twinTail(a) {
    a.hull([[0.62, 0.006, -0.01, 0.0], [0.5, 0.034, -0.03, 0.03], [0.32, 0.046, -0.04, 0.05], [0.12, 0.05, -0.045, 0.05], [-0.1, 0.04, -0.03, 0.045]]);
    a.canopy(0.46, 0.18, 0.038, 0.03, 0.075);
    // A broad flat body over two engines, with square intakes.
    slab(a.m, [[-0.125, 0.2], [0.125, 0.2], [0.135, -0.1], [0.12, -0.44], [-0.12, -0.44], [-0.135, -0.1]], -0.045, 0.035, body);
    for (const s of [-1, 1]) a.patch([[s * 0.055, 0.213], [s * 0.12, 0.213], [s * 0.12, 0.18], [s * 0.055, 0.18]], -0.04, 0.04);
    a.wings({ y: 0.1, from: 0.1, root: 0.36, span: 0.43, sweep: 0.26, tip: 0.1, z: 0.015 });
    a.wings({ y: -0.36, from: 0.1, root: 0.19, span: 0.29, sweep: 0.13, tip: 0.08, z: -0.005 });
    a.tail({ x: 0.125, y: -0.22, z: 0.03, root: 0.21, h: 0.2, sweep: 0.15, tip: 0.1, lean: 0.12 });
    a.jets(0.062, -0.42, -0.005, 0.046, 0.14);
  },
  stealth(a) {
    // Facets and aligned edges.
    a.hull([[0.6, 0.006, -0.01, 0.0], [0.44, 0.052, -0.025, 0.03], [0.24, 0.085, -0.04, 0.05], [0.0, 0.115, -0.045, 0.05], [-0.3, 0.11, -0.035, 0.04], [-0.46, 0.085, -0.02, 0.03]], 6);
    a.canopy(0.42, 0.16, 0.04, 0.03, 0.07);
    a.wings({ y: 0.18, from: 0.07, root: 0.54, span: 0.45, sweep: 0.36, tip: 0.04, z: 0.005 });
    a.wings({ y: -0.36, from: 0.09, root: 0.2, span: 0.3, sweep: 0.16, tip: 0.09, z: 0 });
    a.tail({ x: 0.1, y: -0.16, z: 0.03, root: 0.22, h: 0.15, sweep: 0.13, tip: 0.12, lean: 0.55 });
    a.patch([[-0.07, -0.45], [0.07, -0.45], [0.055, -0.5], [-0.055, -0.5]], -0.015, 0.025);
  },
  delta(a) {
    a.hull([[0.62, 0.006, -0.012, 0.0], [0.48, 0.036, -0.03, 0.03], [0.25, 0.058, -0.055, 0.05], [0.0, 0.07, -0.06, 0.055], [-0.4, 0.06, -0.045, 0.05], [-0.5, 0.045, -0.035, 0.04]]);
    a.canopy(0.44, 0.16, 0.038, 0.03, 0.07);
    a.wings({ y: 0.36, from: 0.035, root: 0.12, span: 0.19, sweep: 0.11, tip: 0.04, z: 0.03 }); // canards
    a.wings({ y: 0.14, from: 0.05, root: 0.54, span: 0.44, sweep: 0.46, tip: 0.07, z: -0.01 });
    a.tail({ y: -0.12, z: 0.05, root: 0.32, h: 0.22, sweep: 0.24, tip: 0.1 });
    a.jets(0.034, -0.46, 0, 0.034, 0.1);
  },
  jetTrainer(a) {
    a.hull([[0.56, 0.008, -0.02, -0.005], [0.42, 0.036, -0.04, 0.02], [0.2, 0.058, -0.06, 0.045], [-0.1, 0.062, -0.055, 0.06], [-0.36, 0.036, -0.02, 0.055], [-0.5, 0.022, 0.0, 0.04]]);
    a.canopy(0.4, 0.04, 0.039, 0.025, 0.085);
    for (const s of [-1, 1]) a.patch([[s * 0.045, 0.16], [s * 0.075, 0.14], [s * 0.075, 0.1], [s * 0.045, 0.1]], -0.03, 0.025); // intakes
    a.wings({ y: 0.12, from: 0.03, root: 0.24, span: 0.47, sweep: 0.18, tip: 0.09, z: -0.035, dih: 0.04 });
    a.wings({ y: -0.34, from: 0.015, root: 0.14, span: 0.22, sweep: 0.11, tip: 0.06, z: 0.02, dih: -0.1 });
    a.tail({ y: -0.22, z: 0.045, root: 0.22, h: 0.19, sweep: 0.17, tip: 0.08 });
    a.jets(0, -0.48, 0.02, 0.026, 0.06);
  },
  talon(a) {
    a.hull([[0.64, 0.004, -0.01, 0.0], [0.46, 0.028, -0.03, 0.022], [0.22, 0.044, -0.045, 0.045], [-0.1, 0.052, -0.045, 0.045], [-0.42, 0.05, -0.035, 0.035], [-0.52, 0.042, -0.03, 0.03]]);
    a.canopy(0.42, 0.06, 0.033, 0.025, 0.07);
    a.wings({ y: 0.04, from: 0.03, root: 0.26, span: 0.33, sweep: 0.16, tip: 0.07, z: -0.025 });
    a.wings({ y: -0.36, from: 0.03, root: 0.14, span: 0.19, sweep: 0.11, tip: 0.05, z: -0.015 });
    a.tail({ y: -0.22, z: 0.035, root: 0.24, h: 0.2, sweep: 0.17, tip: 0.08 });
    a.jets(0.025, -0.48, 0, 0.026, 0.07);
  },
  warthog(a) {
    a.hull([[0.54, 0.02, -0.035, 0.0], [0.42, 0.044, -0.05, 0.03], [0.2, 0.052, -0.06, 0.05], [-0.1, 0.05, -0.055, 0.05], [-0.36, 0.034, -0.02, 0.04], [-0.5, 0.016, 0.005, 0.03]]);
    a.strut([0, 0.52, -0.03], [0, 0.61, -0.032], 0.015, dark); // the gun
    a.canopy(0.42, 0.24, 0.036, 0.03, 0.07);
    a.wings({ y: 0.12, from: 0.02, root: 0.19, span: 0.6, sweep: 0.03, tip: 0.12, z: -0.04, dih: 0.04 });
    for (const s of [-1, 1]) a.pod([s * 0.24, 0, -0.055], Y, -0.1, 0.17, 0.022, 0.012, light, 8); // gear pods
    a.jets(0.1, -0.1, 0.09, 0.054, 0.23);
    a.wings({ y: -0.38, root: 0.12, span: 0.23, sweep: 0.01, tip: 0.11, z: 0.02 });
    a.tail({ x: 0.23, y: -0.36, z: -0.02, root: 0.14, h: 0.16, sweep: 0.03, tip: 0.1 });
  },
  flyingWing(a) {
    // One swept wing with a saw-toothed trailing edge.
    for (const s of [-1, 1]) {
      slab(a.m, [[0, 0.28], [s * 0.72, -0.2], [s * 0.66, -0.27], [s * 0.36, -0.06], [0, -0.02]], -0.016, 0.016, body);
      slab(a.m, [[s * 0.06, 0.05], [s * 0.4, -0.04], [s * 0.4, -0.1], [s * 0.25, -0.23], [s * 0.1, -0.12]], -0.016, 0.016, body);
      slab(a.m, [[0, 0.02], [s * 0.15, 0.0], [s * 0.13, -0.15], [0, -0.25]], -0.016, 0.016, body);
    }
    if (a.bold) return;
    loft(a.m, [[0.24, 0.02, 0, 0.02], [0.16, 0.07, -0.03, 0.065], [0.0, 0.085, -0.035, 0.07], [-0.16, 0.03, 0, 0.03]], body, 10);
    for (const s of [-1, 1]) {
      const at = a.m.length;
      loft(a.m, [[0.08, 0.02, 0, 0.02], [0.04, 0.045, 0, 0.05], [-0.1, 0.035, 0, 0.035], [-0.14, 0.015, 0, 0.02]], light, 8);
      for (let i = at; i < a.m.length; i += 7) a.m[i] += s * 0.16;
      a.patch([[s * 0.12, 0.085], [s * 0.2, 0.085], [s * 0.2, 0.065], [s * 0.12, 0.065]], 0.0, 0.04);
    }
    a.patch([[-0.05, 0.14], [0, 0.18], [0.05, 0.14], [0.04, 0.105], [-0.04, 0.105]], 0.04, 0.075);
  },
  swingWing(a) {
    a.hull([[0.64, 0.005, -0.02, 0.0], [0.5, 0.034, -0.035, 0.025], [0.3, 0.046, -0.045, 0.045], [0.0, 0.07, -0.045, 0.045], [-0.3, 0.06, -0.035, 0.04], [-0.6, 0.012, 0.0, 0.025]]);
    a.windscreen(0.5, 0.04);
    a.wings({ y: 0.26, from: 0.03, root: 0.5, span: 0.16, sweep: 0.2, tip: 0.26 }); // glove
    a.wings({ y: 0.08, from: 0.12, root: 0.15, span: 0.6, sweep: 0.2, tip: 0.06, z: 0.005 });
    a.jets(0.085, -0.12, -0.05, 0.034, 0.26);
    a.jets(0.15, -0.12, -0.05, 0.034, 0.26);
    a.wings({ y: -0.42, root: 0.12, span: 0.21, sweep: 0.11, tip: 0.05, z: 0.1 });
    a.tail({ y: -0.32, z: 0.03, root: 0.24, h: 0.2, sweep: 0.19, tip: 0.08 });
  },
  stratofortress(a) {
    a.tubeHull(0.6, -0.58, 0.04, { height: 1.2, taper: 0.3 });
    a.windscreen(0.6, 0.04, 1.2);
    a.wings({ y: 0.26, from: 0.01, root: 0.2, span: 0.7, sweep: 0.42, tip: 0.07, z: 0.04, dih: -0.03 });
    // Eight engines, in pairs under the wings.
    for (const [x, y] of [[0.24, 0.18], [0.46, 0.05]]) for (const dx of [-0.023, 0.023]) a.jets(x + dx, y, -0.01, 0.022, 0.13);
    for (const s of [-1, 1]) a.pod([s * 0.62, 0, 0.0], Y, -0.22, -0.04, 0.02, 0.01, light, 8); // outer tanks
    a.wings({ y: -0.4, root: 0.14, span: 0.23, sweep: 0.12, tip: 0.06, z: 0.02 });
    a.tail({ y: -0.36, z: 0.04, root: 0.2, h: 0.24, sweep: 0.16, tip: 0.09 });
  },
  airlifter(a) {
    a.tubeHull(0.58, -0.6, 0.08, { taper: 0.42 });
    a.windscreen(0.58, 0.08);
    a.wings({ y: 0.2, root: 0.24, span: 0.6, sweep: 0.27, tip: 0.08, z: 0.085, dih: -0.06 });
    winglets(a, 0.595, -0.07, 0.05, 0.06, 0.08);
    a.jets(0.2, 0.22, 0.02, 0.038, 0.17);
    a.jets(0.37, 0.12, 0.01, 0.038, 0.17);
    a.patch([[-0.11, 0.14], [0.11, 0.14], [0.11, -0.16], [-0.11, -0.16]], -0.085, -0.03, body); // gear sponsons
    tTail(a, -0.34, 0.07, { root: 0.23, h: 0.22, sweep: 0.15, span: 0.24, chord: 0.12, swept: 0.1 });
  },
  hercules(a) {
    a.hull([[0.48, 0.022, -0.06, -0.02], [0.42, 0.06, -0.085, 0.045], [0.32, 0.08, -0.09, 0.08], [-0.14, 0.08, -0.09, 0.08], [-0.34, 0.05, -0.01, 0.078], [-0.5, 0.018, 0.04, 0.07]]);
    a.windscreen(0.46, 0.08, 0.95);
    a.wings({ y: 0.17, root: 0.15, span: 0.66, sweep: 0.03, tip: 0.08, z: 0.085, dih: 0.02 });
    a.props(0.18, 0.27, 0.06, 0.032, 0.2, 0.088);
    a.props(0.36, 0.26, 0.065, 0.032, 0.2, 0.088);
    for (const s of [-1, 1]) a.pod([s * 0.27, 0, 0.045], Y, -0.08, 0.13, 0.024, 0.02, light, 8); // fuel tanks
    a.patch([[-0.105, 0.12], [0.105, 0.12], [0.105, -0.12], [-0.105, -0.12]], -0.09, -0.035, body);
    a.wings({ y: -0.34, root: 0.15, span: 0.26, sweep: 0.03, tip: 0.08, z: 0.06 });
    a.tail({ y: -0.28, z: 0.07, root: 0.24, h: 0.25, sweep: 0.15, tip: 0.1 });
  },
  orion(a) {
    a.tubeHull(0.56, -0.56, 0.056);
    a.windscreen(0.56, 0.056);
    a.wings({ y: 0.17, root: 0.17, span: 0.52, sweep: 0.05, tip: 0.08, z: -0.03, dih: 0.07 });
    a.props(0.16, 0.28, 0.0, 0.03, 0.22, 0.088);
    a.props(0.34, 0.26, 0.012, 0.03, 0.22, 0.088);
    a.wings({ y: -0.38, root: 0.13, span: 0.23, sweep: 0.04, tip: 0.07, z: 0.03 });
    a.tail({ y: -0.32, z: 0.05, root: 0.2, h: 0.2, sweep: 0.13, tip: 0.1 });
    a.strut([0, -0.54, 0.035], [0, -0.69, 0.035], 0.015); // the magnetometer sting
  },
  tanker(a) {
    seven07(a);
    // The refuelling boom, trailing down and back.
    a.strut([0, -0.44, -0.01], [0, -0.74, -0.13], 0.014);
    if (!a.bold) box(a.m, -0.05, 0.05, -0.69, -0.66, -0.11, -0.1, light);
  },
  oldQuad: (a) => seven07(a),
  twinLifter(a) {
    a.tubeHull(0.54, -0.56, 0.078, { taper: 0.42 });
    a.windscreen(0.54, 0.078);
    a.wings({ y: 0.18, root: 0.22, span: 0.62, sweep: 0.2, tip: 0.08, z: 0.084, dih: -0.05 });
    a.jets(0.21, 0.24, 0.02, 0.05, 0.19);
    a.patch([[-0.11, 0.12], [0.11, 0.12], [0.11, -0.16], [-0.11, -0.16]], -0.085, -0.03, body);
    tTail(a, -0.32, 0.07, { root: 0.22, h: 0.22, sweep: 0.14, span: 0.23, chord: 0.12, swept: 0.08 });
  },
  airship(a) {
    a.hull([[0.62, 0.03, -0.03, 0.03], [0.54, 0.1, -0.1, 0.1], [0.36, 0.165, -0.165, 0.165], [0.08, 0.185, -0.185, 0.185], [-0.22, 0.15, -0.15, 0.15], [-0.48, 0.075, -0.075, 0.075], [-0.6, 0.02, -0.02, 0.02]], 14);
    a.wings({ y: -0.34, from: 0.05, root: 0.2, span: 0.25, sweep: 0.08, tip: 0.13 });
    a.tail({ y: -0.34, z: 0.05, root: 0.2, h: 0.2, sweep: 0.08, tip: 0.13 });
    a.tail({ y: -0.34, z: -0.05, root: 0.2, h: -0.2, sweep: 0.08, tip: 0.13 });
    a.patch([[-0.045, 0.26], [0.045, 0.26], [0.045, 0.02], [-0.045, 0.02]], -0.245, -0.17, light);
    a.patch([[-0.047, 0.262], [0.047, 0.262], [0.047, 0.2], [-0.047, 0.2]], -0.225, -0.195);
  },
  awacs(a) {
    seven07(a);
    radome(a, -0.12, 0.17, 0.19);
  },
  hawkeye(a) {
    a.tubeHull(0.44, -0.44, 0.062, { taper: 0.45 });
    a.windscreen(0.44, 0.062);
    a.wings({ y: 0.15, root: 0.14, span: 0.62, sweep: 0.04, tip: 0.08, z: 0.06 });
    a.props(0.17, 0.26, 0.025, 0.04, 0.3, 0.12);
    radome(a, -0.04, 0.16, 0.2);
    a.wings({ y: -0.32, root: 0.11, span: 0.21, sweep: 0.02, tip: 0.09, z: 0.05 });
    for (const x of [0.08, 0.2]) a.tail({ x, y: -0.31, z: 0.02, root: 0.12, h: 0.12, sweep: 0.04, tip: 0.08 });
  },
  spyplane(a) {
    a.hull([[0.5, 0.005, -0.015, 0.0], [0.4, 0.032, -0.035, 0.025], [0.2, 0.044, -0.045, 0.04], [-0.1, 0.042, -0.04, 0.04], [-0.36, 0.028, -0.015, 0.035], [-0.48, 0.02, 0.0, 0.03]]);
    a.canopy(0.38, 0.24, 0.032, 0.025, 0.05);
    a.wings({ y: 0.11, from: 0.02, root: 0.16, span: 0.74, sweep: 0.09, tip: 0.045 });
    for (const s of [-1, 1]) a.pod([s * 0.26, 0, 0.0], Y, -0.12, 0.2, 0.028, 0.01, light, 8); // sensor pods
    a.wings({ y: -0.34, root: 0.09, span: 0.2, sweep: 0.03, tip: 0.05, z: 0.025 });
    a.tail({ y: -0.28, z: 0.03, root: 0.18, h: 0.16, sweep: 0.12, tip: 0.07 });
  },
  reaper(a) {
    a.hull([[0.36, 0.015, -0.02, 0.015], [0.29, 0.044, -0.03, 0.055], [0.18, 0.042, -0.03, 0.048], [0.0, 0.032, -0.028, 0.032], [-0.26, 0.027, -0.022, 0.028], [-0.32, 0.016, -0.01, 0.018]]);
    if (!a.bold) ball(a.m, [0, 0.27, -0.045], 0.028, dark, 10); // camera
    a.wings({ y: 0.06, from: 0.01, root: 0.085, span: 0.7, sweep: 0.025, tip: 0.04, t: 0.01, dih: 0.04 });
    for (const s of [-1, 1]) for (const x of [0.14, 0.24]) a.pod([s * x, 0, -0.03], Y, -0.07, 0.09, 0.014, 0.007, light, 6); // missiles
    a.tail({ x: 0.015, y: -0.16, z: 0.01, root: 0.12, h: 0.14, sweep: 0.06, tip: 0.07, lean: 1.2 });
    a.tail({ y: -0.2, z: -0.1, root: 0.06, h: 0.09, sweep: -0.02, tip: 0.1 });
    if (a.bold) a.wings({ y: -0.18, root: 0.08, span: 0.2, sweep: 0.06, tip: 0.05 });
    a.props(0, -0.34, 0.005, 0.02, 0, 0.1);
  },
  globalHawk(a) {
    a.hull([[0.36, 0.02, -0.02, 0.015], [0.27, 0.062, -0.04, 0.075], [0.12, 0.054, -0.035, 0.065], [-0.1, 0.034, -0.03, 0.035], [-0.3, 0.018, 0.0, 0.025]]);
    a.wings({ y: 0.03, from: 0.015, root: 0.08, span: 0.74, sweep: 0.06, tip: 0.035, z: -0.015, t: 0.009 });
    a.jets(0, -0.02, 0.07, 0.042, 0.22);
    a.tail({ x: 0.02, y: -0.19, z: 0.02, root: 0.1, h: 0.14, sweep: 0.07, tip: 0.06, lean: 0.95 });
    if (a.bold) a.wings({ y: -0.2, root: 0.08, span: 0.18, sweep: 0.06, tip: 0.05 });
  },
  balloon(a) {
    if (a.bold) return disc(a, 0, 0.42, 0, 0.1);
    // Envelope with gores in two shades, basket below.
    const at = a.m.length;
    revolve(a.m, [[0.09, -0.32], [0.24, -0.12], [0.37, 0.1], [0.4, 0.25], [0.36, 0.42], [0.22, 0.56], [0, 0.61]], [0, 0, 0], UP, body, 16);
    for (let i = at; i < a.m.length; i += 21) {
      // The middle of each triangle decides its gore.
      const x = a.m[i] + a.m[i + 7] + a.m[i + 14];
      const y = a.m[i + 1] + a.m[i + 8] + a.m[i + 15];
      const gore = Math.floor(((Math.atan2(y, x) + Math.PI) / (Math.PI * 2)) * 16) % 2;
      for (const k of [6, 13, 20]) a.m[i + k] = gore ? light : body;
    }
    for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) a.strut([x * 0.06, y * 0.06, -0.32], [x * 0.05, y * 0.05, -0.46], 0.007);
    box(a.m, -0.06, 0.06, -0.06, 0.06, -0.56, -0.46, dark);
  },

  heliLight(a) {
    cabin(a, 0.36, -0.2, 0.14, -0.14, 0.12);
    a.canopy(0.37, 0.08, 0.128, -0.04, 0.14);
    a.hull([[-0.16, 0.035, 0.0, 0.07], [-0.5, 0.022, 0.02, 0.06], [-0.78, 0.014, 0.03, 0.055]], 8);
    a.rotor(0, 0.02, 0.22, 0.62, 3, Math.PI / 3);
    a.tail({ y: -0.7, z: -0.06, root: 0.08, h: 0.22, sweep: 0.05, tip: 0.06 });
    a.tailRotor(0.016, -0.77, 0.05, 0.1);
    a.skids(0.24, -0.2, 0.14, -0.25);
  },
  heliHawk(a) {
    // Long low cabin, engines on the roof, canted tail rotor, big flat stabilator.
    cabin(a, 0.5, -0.26, 0.135, -0.12, 0.1);
    a.canopy(0.47, 0.26, 0.115, 0.0, 0.09);
    for (const s of [-1, 1]) a.pod([s * 0.075, 0, 0.125], Y, -0.22, 0.12, 0.048, 0.042);
    a.hull([[-0.2, 0.07, -0.05, 0.1], [-0.5, 0.04, 0.0, 0.08], [-0.8, 0.024, 0.03, 0.075]], 8);
    a.rotor(0, 0.04, 0.22, 0.66, 4);
    a.tail({ y: -0.7, z: 0.05, root: 0.16, h: 0.2, sweep: 0.12, tip: 0.08 });
    a.wings({ y: -0.72, root: 0.11, span: 0.2, sweep: 0, tip: 0.1, z: 0.03 });
    a.tailRotor(0.02, -0.86, 0.22, 0.14);
    a.wheels(0.18, 0.2, -0.18, 0.038, 0.1);
  },
  heliApache(a) {
    // Slim two-seat gunship: stepped canopy, stub wings with rockets, a gun under the nose.
    a.hull([[0.56, 0.03, -0.06, 0.0], [0.46, 0.055, -0.08, 0.03], [0.2, 0.07, -0.09, 0.07], [-0.12, 0.07, -0.08, 0.08], [-0.32, 0.045, -0.03, 0.07], [-0.84, 0.02, 0.01, 0.055]]);
    a.canopy(0.44, 0.2, 0.052, 0.015, 0.085);
    a.canopy(0.28, 0.06, 0.054, 0.05, 0.095);
    for (const s of [-1, 1]) {
      a.pod([s * 0.105, 0, 0.05], Y, -0.24, 0.04, 0.05, 0.045);
      for (const x of [0.2, 0.3]) a.pod([s * x, 0, -0.07], Y, -0.1, 0.1, 0.032, 0.032, dark, 8);
    }
    a.wings({ y: 0.04, from: 0.05, root: 0.11, span: 0.33, sweep: 0.02, tip: 0.08, z: -0.025, t: 0.014 });
    a.strut([0, 0.4, -0.1], [0, 0.6, -0.12], 0.014, dark);
    a.rotor(0, 0.02, 0.22, 0.62, 4);
    a.pod([0, 0.02, 0], UP, 0.24, 0.3, 0.065, 0.045, light, 12); // mast radar
    a.tail({ y: -0.72, z: 0.03, root: 0.16, h: 0.18, sweep: 0.1, tip: 0.08 });
    a.wings({ y: -0.78, root: 0.07, span: 0.16, sweep: 0, tip: 0.07, z: 0.03 });
    a.tailRotor(0.016, -0.82, 0.17, 0.12);
  },
  heliChinook(a) {
    // A long box of a cabin between two rotors, the rear one on a tall pylon.
    a.hull([[0.6, 0.03, -0.09, -0.03], [0.54, 0.085, -0.11, 0.03], [0.4, 0.105, -0.12, 0.08], [-0.34, 0.105, -0.12, 0.08], [-0.6, 0.08, -0.02, 0.1]]);
    a.windscreen(0.6, 0.095, 0.75);
    for (const s of [-1, 1]) {
      a.pod([s * 0.13, 0, 0.1], Y, -0.6, -0.38, 0.046, 0.046);
      a.patch([[s * 0.1, 0.26], [s * 0.145, 0.24], [s * 0.145, -0.42], [s * 0.1, -0.44]], -0.12, -0.03, body); // fuel sponsons
    }
    if (!a.bold) {
      loft(a.m, [[0.58, 0.02, 0.04, 0.07], [0.46, 0.055, 0.04, 0.17], [0.28, 0.03, 0.04, 0.1]], body, 8);
      fin(a.m, [[-0.28, 0.07], [-0.4, 0.27], [-0.62, 0.27], [-0.62, 0.07]], -0.038, 0.038, body);
    }
    a.rotor(0, 0.46, 0.21, 0.62, 3, 0.2);
    a.rotor(0, -0.5, 0.31, 0.62, 3, 1.25);
  },
  heliHeavy(a) {
    // Big cabin, engines on the roof, sponsons, many blades.
    cabin(a, 0.56, -0.28, 0.14, -0.14, 0.12);
    a.canopy(0.53, 0.34, 0.12, 0.0, 0.1);
    for (const s of [-1, 1]) {
      a.pod([s * 0.08, 0, 0.15], Y, -0.14, 0.2, 0.055, 0.05);
      a.pod([s * 0.145, 0, -0.09], Y, -0.2, 0.1, 0.055, 0.045, body);
    }
    a.hull([[-0.22, 0.08, -0.04, 0.12], [-0.52, 0.045, 0.02, 0.1], [-0.84, 0.026, 0.05, 0.09]], 8);
    a.rotor(0, 0.06, 0.26, 0.68, 6, 0.2);
    a.tail({ y: -0.74, z: 0.07, root: 0.15, h: 0.2, sweep: 0.12, tip: 0.07 });
    a.wings({ y: -0.82, root: 0.08, span: 0.18, sweep: 0.02, tip: 0.06, z: 0.2 });
    a.tailRotor(-0.03, -0.88, 0.24, 0.15);
  },
  tiltrotor(a) {
    // Turboprop body with a rotor at each wing tip, tilted part forward.
    a.hull([[0.46, 0.025, -0.06, -0.02], [0.39, 0.07, -0.085, 0.035], [0.26, 0.085, -0.09, 0.07], [-0.14, 0.085, -0.09, 0.07], [-0.36, 0.05, -0.01, 0.07], [-0.5, 0.02, 0.03, 0.06]]);
    a.windscreen(0.46, 0.08, 0.95);
    a.wings({ y: 0.06, root: 0.13, span: 0.42, sweep: -0.03, tip: 0.13, z: 0.08, t: 0.018 });
    const tilt = 0.75;
    const c = Math.cos(tilt);
    const n = Math.sin(tilt);
    for (const s of [-1, 1]) {
      const x = s * 0.44;
      a.pod([x, 0.02, 0.07], [0, n, c], -0.14, 0.15, 0.052, 0.042);
      for (let i = 0; i < 3; i++) {
        const t = Math.PI / 2 + (i * Math.PI * 2) / 3;
        const at = a.m.length;
        slab(a.m, bladeXY(Math.cos(t) * 0.17, Math.sin(t) * 0.17, t, 0.17, a.bold ? 0.035 : 0.026), 0.16, 0.173, rotor);
        for (let k = at; k < a.m.length; k += 7) {
          // Turn the flat rotor forward about x, positions and normals alike.
          for (const q of [0, 3]) {
            const y = a.m[k + q + 1];
            const z = a.m[k + q + 2];
            a.m[k + q + 1] = y * c + z * n;
            a.m[k + q + 2] = -y * n + z * c;
          }
          a.m[k] += x;
          a.m[k + 1] += 0.02;
          a.m[k + 2] += 0.07;
        }
      }
    }
    a.wings({ y: -0.4, root: 0.1, span: 0.2, sweep: 0, tip: 0.1, z: 0.06 });
    a.tail({ x: 0.2, y: -0.36, z: 0.0, root: 0.16, h: 0.2, sweep: 0.06, tip: 0.1 });
  },
};

export function buildAircraftMesh(kind: Built, detail: Detail = 'full'): Float32Array {
  const a = new Airframe(detail);
  BUILD[kind](a);
  return new Float32Array(a.m);
}

/** The bold flat shape of an aircraft for zoomed-out views, as loose triangles. */
export function aircraftSilhouette(kind: Built): number[] {
  const a = new Airframe('bold');
  BUILD[kind](a);
  return a.m;
}

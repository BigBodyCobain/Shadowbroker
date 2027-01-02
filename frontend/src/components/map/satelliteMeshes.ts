/**
 * The globe's satellite models: one shape per kind of spacecraft, after real ones, so the
 * kind can be told from the silhouette as well as from the colour.
 */
import { ball, box, dish, revolve, rod, slab, tiledBall, tube, TINT, type MeshBuilder, type Vec3 } from '@/components/map/meshKit';

export const SATELLITE_MESHES = [
  'satellite', // general: gold-wrapped box, two wings, dish
  'station', // space stations: truss, eight wings, modules
  'satRound', // amateur (TinyGS): glowing tiled ball, two round solar fans
  'satNav', // navigation: GPS-like, long split wings, antenna farm
  'satScope', // reconnaissance: big space telescope
  'satImager', // commercial imaging: six-sided body, three petals
  'satObserver', // Earth observation: one big wing, instrument boom
  'satWeather', // weather: striped drum
  'satRadar', // radar imaging: long antenna slab
  'satEars', // signals intelligence: huge dish
  'satComms', // communications: very long wings, two dishes
  'satWarning', // missile warning: four paddles, infrared telescope
  'satScience', // science: eight-sided body, dish and long booms
  'satFlat', // Starlink and other constellations: flat panel, one tall sail
  'satGuard', // military (other): broad faceted wedge
  // Named spacecraft, see BY_NAME
  'satGlonass', // GLONASS: drum body with an antenna plate, wide wings, long boom
  'satGalileo', // Galileo, BeiDou: plain box, narrow wings, flat round antennas
  'satGeo', // GOES, Himawari: big box, one wing, long counter-boom
  'satGull', // CYGNSS hurricane trackers: gull-winged flat body
  'satRoof', // Swarm, CryoSat, GRACE: solar roof, trailing boom
  'satSphere', // calibration spheres of the 1960s: polished metal balls
] as const;
export type SatelliteMesh = (typeof SATELLITE_MESHES)[number];

const BY_MISSION: Record<string, SatelliteMesh> = {
  navigation: 'satNav',
  military_recon: 'satScope',
  commercial_imaging: 'satImager',
  earth_observation: 'satObserver',
  weather: 'satWeather',
  sar: 'satRadar',
  military_sar: 'satRadar',
  sigint: 'satEars',
  commercial_rf: 'satEars',
  military_comms: 'satComms',
  early_warning: 'satWarning',
  science: 'satScience',
  starlink: 'satFlat',
  constellation: 'satFlat',
  military: 'satGuard',
  amateur: 'satRound',
};

/** Well-known spacecraft whose shape differs from others of their mission. First match wins. */
const BY_NAME: [RegExp, SatelliteMesh][] = [
  [/^(CALSPHERE|LCS \d|RIGIDSPHERE|TEMPSAT|LAGEOS|STARLETTE|STELLA|AJISAI|LARES|OPS 5712)/, 'satSphere'],
  [/^(HST|HUBBLE|CXO|CHANDRA|XMM|NUSTAR)/, 'satScope'],
  [/GOES|HIMAWARI|ELEKTRO|METEOSAT-12|INSAT|FENGYUN 4|GEO-KOMPSAT/, 'satGeo'],
  [/^(DMSP|METOP|METEOR-|FENGYUN 3|NOAA|SUOMI|ARKTIKA|GPM)/, 'satObserver'],
  [/^CYGFM|^CYGNSS/, 'satGull'],
  [/^(SWARM|CRYOSAT|GRACE|GOCE)/, 'satRoof'],
  [/^(GSAT0|GALILEO|BEIDOU)/, 'satGalileo'],
  [/^(ALOS|CSG|SAOCOM|RISAT|TERRASAR|TANDEM|PAZ|NISAR|SENTINEL-1|RADARSAT|GAOFEN-3|GAOFEN-12|ARIRANG-5|COSMO-SKYMED|HUANJING 1C)/, 'satRadar'],
  [/^(LUCH|TDRS|WGS|EDRS)|WAAS|EGNOS/, 'satComms'],
  [/^(FLTSATCOM|MUOS|BIOMASS|SMAP)/, 'satEars'],
];

/** The shape for one satellite: by its name if it is a well-known one, else by its mission. */
export function meshForSatellite(mission: unknown, name: unknown): SatelliteMesh {
  const label = String(name ?? '').trim().toUpperCase();
  const known = BY_NAME.find(([re]) => re.test(label));
  if (known) return known[1];
  // Russian navigation satellites are only called COSMOS.
  if (mission === 'navigation' && label.startsWith('COSMOS')) return 'satGlonass';
  return meshForMission(mission);
}

export function meshForMission(mission: unknown): SatelliteMesh {
  return (Object.hasOwn(BY_MISSION, String(mission)) && BY_MISSION[String(mission)]) || 'satellite';
}

const { body, wing, cells, silver, gold, dark, glow, glowLight } = TINT;
const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const UP: Vec3 = [0, 0, 1];
const DOWN: Vec3 = [0, 0, -1];

/** A solar wing along x (side 1 = right, -1 = left): an arm and `n` framed panels. */
function solarWing(m: MeshBuilder, side: number, from: number, to: number, half: number, n: number, arm = 0.1) {
  rod(m, [side * (from - arm), 0, 0], [side * to, 0, 0], 0.022, silver);
  const step = (to - from) / n;
  for (let i = 0; i < n; i++) {
    const a = side * (from + i * step);
    const b = side * (from + (i + 1) * step - 0.035);
    // Two rows of cells either side of the spine.
    for (const [y0, y1] of [[-half, -0.02], [0.02, half]]) box(m, Math.min(a, b), Math.max(a, b), y0, y1, -0.014, 0.014, wing);
  }
}

/** A round solar array that opens like a fan (as on Cygnus), its hub on the x axis. */
function solarFan(m: MeshBuilder, cx: number, R: number, n: number) {
  const at = (a: number, r: number): [number, number] => [cx + Math.cos(a) * r, Math.sin(a) * r];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.035;
    const b = ((i + 1) / n) * Math.PI * 2 - 0.035;
    const mid = (a + b) / 2;
    slab(m, [at(a, R * 0.2), at(a, R * 0.82), at(mid, R * 0.84), at(b, R * 0.82), at(b, R * 0.2)], -0.012, 0.012, wing);
    // The rim, in the satellite's own colour.
    slab(m, [at(a - 0.035, R * 0.84), at(a - 0.035, R), at(mid, R * 1.02), at(b + 0.035, R), at(b + 0.035, R * 0.84), at(mid, R * 0.86)], -0.018, 0.018, TINT.wingRim);
  }
  ball(m, [cx, 0, 0], R * 0.17, silver, 10);
}

/** A regular polygon in x/y. */
function ngon(n: number, r: number, turn = 0): [number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const a = turn + (i / n) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

/** Points turned about z and moved. */
function placed(poly: [number, number][], a: number): [number, number][] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return poly.map(([x, y]) => [x * c - y * s, x * s + y * c]);
}

const BUILD: Record<SatelliteMesh, (m: MeshBuilder) => void> = {
  satellite(m) {
    for (const s of [-1, 1]) solarWing(m, s, 0.36, 1.0, 0.21, 2);
    box(m, -0.22, 0.22, -0.25, 0.25, -0.18, 0.1, gold);
    box(m, -0.235, 0.235, -0.265, 0.265, 0.1, 0.17, body);
    box(m, -0.235, 0.235, -0.265, 0.265, -0.22, -0.17, body);
    dish(m, [0, 0.02, 0.19], [0, 0.25, 1], 0.2, 0.08, silver, body);
  },

  station(m) {
    // Truss across, four pairs of wings on it, modules fore and aft, radiators.
    box(m, -1.0, 1.0, -0.035, 0.035, 0.04, 0.11, silver);
    for (const x of [-0.88, -0.6, 0.6, 0.88]) {
      for (const s of [-1, 1]) {
        for (const dx of [-0.065, 0.065]) {
          slab(m, [[x + dx - 0.052, s * 0.03], [x + dx + 0.052, s * 0.03], [x + dx + 0.052, s * 0.58], [x + dx - 0.052, s * 0.58]], 0.06, 0.085, cells);
        }
      }
    }
    for (const x of [-0.3, 0.3]) slab(m, [[x - 0.07, -0.36], [x + 0.07, -0.36], [x + 0.07, -0.05], [x - 0.07, -0.05]], 0.05, 0.075, silver);
    tube(m, [0, 0, 0], Y, -0.62, 0.4, 0.085, 0.085, body, 14);
    tube(m, [0, 0, 0], Y, 0.4, 0.5, 0.085, 0.045, silver, 14);
    tube(m, [0, 0.27, 0], X, -0.3, 0.3, 0.075, 0.075, body, 12);
    tube(m, [0, -0.36, 0], X, -0.2, 0.2, 0.065, 0.065, silver, 12);
    for (const y of [-0.5, -0.16, 0.12]) tube(m, [0, y, 0], Y, -0.015, 0.015, 0.1, 0.1, silver, 14);
  },

  satRound(m) {
    // Round all over: a ball tiled like Telstar, between two round fan-shaped solar arrays.
    for (const s of [-1, 1]) {
      rod(m, [s * 0.3, 0, 0], [s * 0.77, 0, 0], 0.034, silver);
      solarFan(m, s * 0.8, 0.3, 10);
    }
    tiledBall(m, 0.39, dark, (row, i) => ((row + i) % 2 ? glow : glowLight), 12);
    tube(m, [0, 0, 0], UP, -0.024, 0.024, 0.395, 0.395, silver, 24);
    tube(m, [0, 0, 0], UP, 0.35, 0.53, 0.03, 0.03, silver, 8);
    ball(m, [0, 0, 0.55], 0.06, gold, 10);
    tube(m, [0, 0, 0], DOWN, 0.35, 0.52, 0.09, 0.045, silver, 10);
  },

  satNav(m) {
    // Tall split wings and a big antenna farm: a ring of helices round one on a white deck.
    for (const s of [-1, 1]) {
      rod(m, [s * 0.2, 0, 0], [s * 1.0, 0, 0], 0.026, silver);
      solarWing(m, s, 0.4, 0.66, 0.26, 1, 0);
      solarWing(m, s, 0.8, 1.06, 0.26, 1, 0);
    }
    box(m, -0.27, 0.27, -0.25, 0.25, -0.16, 0.12, body);
    box(m, -0.285, 0.285, -0.265, 0.265, -0.06, 0.0, gold);
    box(m, -0.25, 0.25, -0.23, 0.23, 0.12, 0.15, silver);
    for (const [dir, h] of [[UP, 0.15], [DOWN, 0.16]] as [Vec3, number][]) {
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        tube(m, [Math.cos(a) * 0.165, Math.sin(a) * 0.165, 0], dir, h, h + 0.17, 0.055, 0.035, body, 8);
      }
      tube(m, [0, 0, 0], dir, h, h + 0.25, 0.065, 0.04, gold, 8);
    }
  },

  satScope(m) {
    for (const s of [-1, 1]) solarWing(m, s, 0.3, 0.78, 0.36, 2, 0.14);
    // Telescope: wide equipment end, long tube, dark open mouth with a raised lid.
    tube(m, [0, 0, 0], Y, -0.72, -0.34, 0.24, 0.24, body, 18);
    tube(m, [0, 0, 0], Y, -0.34, 0.62, 0.185, 0.185, silver, 18);
    for (const y of [-0.32, -0.02, 0.28, 0.58]) tube(m, [0, y, 0], Y, -0.022, 0.022, 0.2, 0.2, body, 18);
    tube(m, [0, 0, 0], Y, 0.62, 0.63, 0.16, 0.16, dark, 18);
    tube(m, [0, 0.74, 0.325], [0, -0.75, 0.65], -0.014, 0.014, 0.185, 0.185, body, 18);
    tube(m, [0, 0, 0], Y, -0.8, -0.72, 0.1, 0.16, gold, 12);
  },

  satImager(m) {
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + (i * Math.PI * 2) / 3;
      rod(m, [Math.cos(a) * 0.24, Math.sin(a) * 0.24, -0.04], [Math.cos(a) * 0.93, Math.sin(a) * 0.93, -0.04], 0.026, silver);
      for (const [x0, x1] of [[0.32, 0.6], [0.63, 0.92]]) {
        slab(m, placed([[x0, -0.19], [x1, -0.19], [x1, 0.19], [x0, 0.19]], a), -0.055, -0.025, cells);
      }
    }
    slab(m, ngon(6, 0.27), -0.2, 0.12, body);
    slab(m, ngon(6, 0.285), -0.04, 0.02, gold);
    tube(m, [0, 0, 0], UP, 0.12, 0.32, 0.17, 0.17, silver, 18);
    tube(m, [0, 0, 0], UP, 0.32, 0.325, 0.135, 0.135, dark, 18);
  },

  satObserver(m) {
    // One big wing on the right, instruments and a boom on the left.
    solarWing(m, 1, 0.24, 1.0, 0.28, 3, 0.12);
    box(m, -0.36, 0.14, -0.16, 0.16, -0.14, 0.14, gold);
    box(m, -0.38, -0.24, -0.18, 0.18, -0.16, 0.16, body);
    box(m, 0.02, 0.15, -0.175, 0.175, -0.15, 0.15, body);
    tube(m, [-0.12, 0, 0], UP, 0.14, 0.26, 0.1, 0.1, silver, 14);
    tube(m, [-0.12, 0, 0], UP, 0.26, 0.265, 0.075, 0.075, dark, 14);
    rod(m, [-0.36, 0, 0], [-0.76, 0, 0], 0.028, silver);
    dish(m, [-0.76, 0, 0], [-0.3, 0, 1], 0.23, 0.09, silver, body);
  },

  satWeather(m) {
    // A spinning drum wrapped in solar cells, on its side (spin axis north-south).
    const r = 0.36;
    for (const [a, b] of [[-0.4, -0.16], [-0.12, 0.12], [0.16, 0.4]]) tube(m, [0, 0, 0], Y, a, b, r, r, cells, 22);
    for (const y of [-0.43, -0.14, 0.14, 0.43]) tube(m, [0, y, 0], Y, -0.03, 0.03, r + 0.025, r + 0.025, body, 22);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      rod(m, [Math.cos(a) * (r + 0.004), -0.4, Math.sin(a) * (r + 0.004)], [Math.cos(a) * (r + 0.004), 0.4, Math.sin(a) * (r + 0.004)], 0.011, silver);
    }
    // Sounder booms, so it is a spacecraft and not a barrel.
    for (const s of [-1, 1]) {
      rod(m, [s * r, -0.3, 0], [s * 0.78, -0.3, 0], 0.028, silver);
      box(m, Math.min(s * 0.7, s * 0.92), Math.max(s * 0.7, s * 0.92), -0.42, -0.18, -0.03, 0.03, gold);
    }
    tube(m, [0, 0, 0], Y, 0.46, 0.66, 0.2, 0.16, silver, 16);
    tube(m, [0, 0, 0], Y, 0.66, 0.84, 0.09, 0.09, gold, 12);
    tube(m, [0, 0, 0], Y, -0.62, -0.46, 0.1, 0.2, silver, 14);
    tube(m, [0, 0, 0], UP, r - 0.02, r + 0.05, 0.1, 0.1, silver, 12);
    tube(m, [0, 0, 0], UP, r + 0.05, r + 0.055, 0.07, 0.07, dark, 12);
  },

  satRadar(m) {
    // A long radar antenna along the track, its back ribbed, small wings behind.
    for (const s of [-1, 1]) solarWing(m, s, 0.26, 0.68, 0.14, 2, 0.12);
    box(m, -0.17, 0.17, -0.96, 0.96, -0.2, -0.15, silver);
    for (const y of [-0.8, -0.48, 0.48, 0.8]) box(m, -0.185, 0.185, y - 0.14, y + 0.14, -0.15, -0.125, body);
    for (const x of [-0.1, 0.1]) box(m, x - 0.015, x + 0.015, -0.94, 0.94, -0.125, -0.09, silver);
    box(m, -0.16, 0.16, -0.26, 0.26, -0.15, 0.13, gold);
    box(m, -0.17, 0.17, -0.27, 0.27, 0.13, 0.18, body);
  },

  satEars(m) {
    // A huge unfolding dish ahead of a small body.
    for (const s of [-1, 1]) solarWing(m, s, 0.24, 1.0, 0.17, 3, 0.12);
    const at: Vec3 = [0, 0.4, 0.0];
    const dir: Vec3 = [0, 0.2, 1];
    dish(m, at, dir, 0.54, 0.16, silver, body);
    for (let i = 0; i < 8; i++) {
      // Ribs inside the bowl.
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      rod(m, [0, 0.4, 0.03], [Math.cos(a) * 0.53, 0.4 + Math.sin(a) * 0.52 + 0.03, 0.18 - Math.sin(a) * 0.1], 0.013, gold);
    }
    revolve(m, [[0.515, 0.135], [0.555, 0.135], [0.555, 0.185], [0.515, 0.185], [0.515, 0.135]], at, dir, body, 24);
    box(m, -0.15, 0.15, -0.46, -0.06, -0.13, 0.13, gold);
    box(m, -0.165, 0.165, -0.5, -0.34, -0.145, 0.145, body);
  },

  satComms(m) {
    for (const s of [-1, 1]) solarWing(m, s, 0.28, 1.1, 0.15, 4, 0.12);
    box(m, -0.17, 0.17, -0.17, 0.17, -0.2, 0.16, body);
    box(m, -0.18, 0.18, -0.18, 0.18, -0.08, 0.02, gold);
    // A reflector either side, fore and aft, on arms.
    for (const s of [-1, 1]) {
      rod(m, [0, s * 0.15, 0.06], [0, s * 0.4, 0.06], 0.025, silver);
      dish(m, [0, s * 0.46, 0.04], [0, -s * 0.25, 1], 0.25, 0.08, silver, body);
    }
    tube(m, [0, 0, 0], UP, 0.16, 0.3, 0.05, 0.1, silver, 10);
  },

  satWarning(m) {
    // Four paddles round a drum, and an infrared telescope tilted off the axis.
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      rod(m, [Math.cos(a) * 0.22, Math.sin(a) * 0.22, -0.04], [Math.cos(a) * 0.93, Math.sin(a) * 0.93, -0.04], 0.026, silver);
      for (const [x0, x1] of [[0.38, 0.62], [0.65, 0.92]]) {
        slab(m, placed([[x0, -0.15], [x1, -0.15], [x1, 0.15], [x0, 0.15]], a), -0.055, -0.025, cells);
      }
    }
    tube(m, [0, 0, 0], UP, -0.2, 0.1, 0.26, 0.26, body, 20);
    tube(m, [0, 0, 0], UP, -0.04, 0.01, 0.272, 0.272, gold, 20);
    const d: Vec3 = [0, 0.45, 1];
    tube(m, [0, 0, 0.05], d, 0, 0.42, 0.15, 0.15, silver, 18);
    tube(m, [0, 0, 0.05], d, 0.42, 0.52, 0.15, 0.2, body, 18);
    tube(m, [0, 0, 0.05], d, 0.52, 0.525, 0.16, 0.16, dark, 18);
  },

  satScience(m) {
    for (const s of [-1, 1]) solarWing(m, s, 0.34, 0.72, 0.2, 1, 0.12);
    slab(m, ngon(8, 0.28, Math.PI / 8), -0.12, 0.1, body);
    slab(m, ngon(8, 0.292, Math.PI / 8), -0.04, 0.02, gold);
    dish(m, [0, 0, 0.11], UP, 0.25, 0.08, silver, silver);
    // Long sensor booms, with a detector at each end.
    for (const [x, y] of [[0.5, 0.86], [-0.5, 0.86], [0, -1.0]]) {
      const l = Math.hypot(x, y);
      rod(m, [(x / l) * 0.24, (y / l) * 0.24, 0], [x, y, 0], 0.03, silver);
      ball(m, [x, y, 0], 0.085, gold, 10);
    }
  },

  satFlat(m) {
    // A flat panel with one tall sail, like an open book.
    box(m, -0.56, -0.02, -0.43, 0.43, -0.035, 0.035, body);
    for (const x of [-0.43, -0.29, -0.15]) box(m, x - 0.048, x + 0.048, -0.36, 0.36, 0.035, 0.05, silver);
    for (let i = 0; i < 4; i++) {
      const x = 0.06 + i * 0.235;
      box(m, x, x + 0.205, -0.21, 0.21, -0.012, 0.012, wing);
    }
    rod(m, [-0.05, 0, 0], [1.0, 0, 0], 0.02, silver);
  },

  satGuard(m) {
    // A broad faceted wedge, armoured plates on top, short dark-edged arrays at its sides.
    for (const s of [-1, 1]) {
      rod(m, [s * 0.2, -0.28, -0.02], [s * 0.72, -0.28, -0.02], 0.028, silver);
      for (const [a0, a1] of [[0.44, 0.62], [0.65, 0.83]]) {
        box(m, Math.min(s * a0, s * a1), Math.max(s * a0, s * a1), -0.52, -0.04, -0.035, -0.005, cells);
      }
    }
    slab(m, [[0, 0.54], [0.36, -0.3], [0.26, -0.56], [-0.26, -0.56], [-0.36, -0.3]], -0.1, 0.02, body);
    slab(m, [[0, 0.4], [0.27, -0.24], [0.2, -0.46], [-0.2, -0.46], [-0.27, -0.24]], 0.02, 0.08, silver);
    slab(m, [[0, 0.26], [0.17, -0.18], [0.13, -0.34], [-0.13, -0.34], [-0.17, -0.18]], 0.08, 0.14, body);
    tube(m, [0, -0.12, 0], UP, 0.14, 0.23, 0.1, 0.07, gold, 12);
    tube(m, [0, 0.08, 0], UP, 0.14, 0.15, 0.045, 0.045, dark, 12);
  },

  satGlonass(m) {
    for (const s of [-1, 1]) solarWing(m, s, 0.34, 0.9, 0.33, 3, 0.14);
    tube(m, [0, 0, 0], UP, -0.16, 0.2, 0.2, 0.2, silver, 18);
    tube(m, [0, 0, 0], UP, -0.02, 0.06, 0.215, 0.215, body, 18);
    // Antenna plate with twelve helices, seen from above on the far side of the drum.
    tube(m, [0, 0, 0], UP, 0.2, 0.24, 0.27, 0.27, body, 18);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      tube(m, [Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0], UP, 0.24, 0.36, 0.035, 0.025, gold, 7);
    }
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      tube(m, [Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0], UP, 0.24, 0.38, 0.035, 0.025, gold, 7);
    }
    rod(m, [0, -0.18, 0], [0, -0.85, 0], 0.024, silver);
    ball(m, [0, -0.87, 0], 0.05, gold, 8);
  },

  satGalileo(m) {
    for (const s of [-1, 1]) solarWing(m, s, 0.36, 1.04, 0.12, 4, 0.16);
    box(m, -0.18, 0.18, -0.25, 0.25, -0.2, 0.14, body);
    box(m, -0.19, 0.19, -0.26, 0.26, -0.11, -0.02, gold);
    // The big round navigation antenna and the smaller search-and-rescue one.
    tube(m, [0, 0.08, 0], UP, 0.14, 0.19, 0.155, 0.155, silver, 20);
    tube(m, [0, 0.08, 0], UP, 0.19, 0.2, 0.1, 0.1, body, 18);
    tube(m, [0, -0.15, 0], UP, 0.14, 0.22, 0.075, 0.075, gold, 14);
  },

  satGeo(m) {
    solarWing(m, 1, 0.42, 1.1, 0.36, 3, 0.14);
    box(m, -0.3, 0.28, -0.3, 0.3, -0.24, 0.16, gold);
    box(m, -0.31, 0.29, -0.31, 0.31, 0.1, 0.18, body);
    // Earth-facing instruments: the imager's round mouth, a sounder, a dish.
    tube(m, [0.08, 0.1, 0], UP, 0.18, 0.32, 0.1, 0.1, silver, 16);
    tube(m, [0.08, 0.1, 0], UP, 0.32, 0.325, 0.078, 0.078, dark, 16);
    tube(m, [-0.13, 0.12, 0], UP, 0.18, 0.28, 0.07, 0.07, silver, 14);
    tube(m, [-0.13, 0.12, 0], UP, 0.28, 0.285, 0.052, 0.052, dark, 14);
    dish(m, [-0.06, -0.12, 0.18], [0, -0.2, 1], 0.13, 0.05, silver, body);
    // The boom that balances the single wing, with its sensor.
    rod(m, [-0.24, 0, 0], [-1.0, 0, 0], 0.024, silver);
    tube(m, [0, 0, 0], X, -1.06, -0.94, 0.07, 0.04, silver, 10);
  },

  satGull(m) {
    // Two wings cranked down at the tips, solar cells on top, a slim body between.
    for (const s of [-1, 1]) {
      const at = m.length;
      for (const [x0, x1] of [[0.16, 0.5], [0.54, 0.95]]) {
        box(m, Math.min(s * x0, s * x1), Math.max(s * x0, s * x1), -0.2, 0.2, -0.015, 0.012, silver);
        for (const [y0, y1] of [[-0.18, -0.01], [0.01, 0.18]]) box(m, Math.min(s * (x0 + 0.02), s * (x1 - 0.02)), Math.max(s * (x0 + 0.02), s * (x1 - 0.02)), y0, y1, 0.012, 0.022, cells);
      }
      for (let i = at; i < m.length; i += 7) m[i + 2] += 0.14 - Math.max(0, Math.abs(m[i]) - 0.5) * 0.55 + Math.min(0.5, Math.abs(m[i])) * 0.12 - 0.1;
    }
    slab(m, [[-0.17, -0.34], [0.17, -0.34], [0.12, 0.36], [-0.12, 0.36]], -0.1, 0.06, body);
    slab(m, [[-0.1, -0.2], [0.1, -0.2], [0.07, 0.22], [-0.07, 0.22]], 0.06, 0.1, gold);
  },

  satRoof(m) {
    // A long body under a pitched solar roof, with a trailing boom.
    const roof = (x0: number, x1: number, z0: number, z1: number, t: number, lift: number) => {
      for (const s of [-1, 1]) {
        const p = [[s * x0, z1 + lift], [s * x1, z0 + lift]] as const;
        for (const [y0, y1] of [[-0.6, -0.22], [-0.2, 0.18], [0.2, 0.58]] as const) {
          const k = t === cells ? 0.015 : -0.02;
          const c: Vec3[] = [[p[0][0], y0 + k, p[0][1]], [p[1][0], y0 + k, p[1][1]], [p[1][0], y1 - k, p[1][1]], [p[0][0], y1 - k, p[0][1]]];
          const n: Vec3 = [(s * (z1 - z0)) / Math.hypot(z1 - z0, x1 - x0), 0, (x1 - x0) / Math.hypot(z1 - z0, x1 - x0)];
          for (const i of [0, 1, 2, 0, 2, 3]) m.push(...c[i], ...n, t);
        }
      }
    };
    roof(0.02, 0.27, -0.08, 0.17, silver, 0);
    roof(0.035, 0.255, -0.065, 0.155, cells, 0.012);
    slab(m, [[-0.1, 0.68], [0.1, 0.68], [0.19, 0.58], [0.19, -0.58], [-0.19, -0.58], [-0.19, 0.58]], -0.13, -0.02, body);
    box(m, -0.02, 0.02, -0.6, 0.6, 0.15, 0.195, gold);
    rod(m, [0, -0.56, -0.05], [0, -1.12, -0.02], 0.03, silver);
    box(m, -0.075, 0.075, -0.9, -0.8, -0.08, 0.0, gold);
  },

  satSphere(m) {
    tiledBall(m, 0.5, dark, (row, i) => ((row * 2 + i) % 6 === 0 ? body : silver), 14);
    tube(m, [0, 0, 0], UP, -0.02, 0.02, 0.508, 0.508, gold, 26);
  },
};

export function buildSatelliteMesh(kind: SatelliteMesh): Float32Array {
  const m: MeshBuilder = [];
  BUILD[kind](m);
  return new Float32Array(m);
}

import React from 'react';

/**
 * Santa, his sleigh and nine reindeer, drawn facing right. Everything that moves is a CSS
 * animation, so nothing here runs on the page's own clock.
 */

const COAT = { near: ['#b9824e', '#8a5a31'], far: ['#8d6039', '#694425'] };
const LINE = '#2a1709';

/** One leg: a thigh that swings and a shin that folds with it. */
function Leg({ x, y, hind, delay, color }: { x: number; y: number; hind?: boolean; delay: number; color: string }) {
  const time = { animationDelay: `${delay}s` };
  return (
    <g className={hind ? 'sb-santa-thigh-hind' : 'sb-santa-thigh'} style={{ transformOrigin: `${x}px ${y}px`, ...time }}>
      <path d={`M${x} ${y} L${x} ${y + 11}`} stroke={LINE} strokeWidth="6.4" strokeLinecap="round" />
      <path d={`M${x} ${y} L${x} ${y + 11}`} stroke={color} strokeWidth="4.6" strokeLinecap="round" />
      <g className={hind ? 'sb-santa-shin-hind' : 'sb-santa-shin'} style={{ transformOrigin: `${x}px ${y + 11}px`, ...time }}>
        <path d={`M${x} ${y + 11} L${x} ${y + 21}`} stroke={LINE} strokeWidth="4.6" strokeLinecap="round" />
        <path d={`M${x} ${y + 11} L${x} ${y + 21}`} stroke={color} strokeWidth="2.9" strokeLinecap="round" />
        <path d={`M${x - 0.6} ${y + 21.4} l3 0`} stroke={LINE} strokeWidth="4" strokeLinecap="round" />
      </g>
    </g>
  );
}

function Reindeer({ x, y, far, rudolph, beat }: { x: number; y: number; far?: boolean; rudolph?: boolean; beat: number }) {
  const [coat, shade] = far ? COAT.far : COAT.near;
  const d = -beat;
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="sb-santa-leap" style={{ animationDelay: `${d}s` }}>
        <Leg x={-13} y={5} hind delay={d - 0.08} color={shade} />
        <Leg x={12} y={5} delay={d - 0.08} color={shade} />
        {/* tail, body, neck */}
        <path d="M-19 -5 q-7 -5 -5 2 q2 4 6 3z" fill="#f5e6d0" stroke={LINE} strokeWidth="1" />
        <path
          d="M-19 -2 C-19 -9 -8 -9 0 -8 C8 -8 11 -11 15 -18 L23 -15 C22 -8 21 -1 18 4 C13 9 4 7 -3 7 C-11 8 -19 8 -19 -2z"
          fill={coat}
          stroke={LINE}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M-12 5 C-5 8 6 7 13 6 C8 3 -5 3 -12 5z" fill="#ecd3b0" opacity="0.85" />
        {/* antlers */}
        <g fill="none" stroke={LINE} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 -26 C14 -32 10 -34 8 -41 M13 -33 L6 -34 M10.5 -36 L13 -42" />
          <path d="M21 -26 C19 -33 19 -36 21 -43 M19.5 -34 L25 -38" />
        </g>
        <g fill="none" stroke="#f0dcb4" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 -26 C14 -32 10 -34 8 -41 M13 -33 L6 -34 M10.5 -36 L13 -42" />
          <path d="M21 -26 C19 -33 19 -36 21 -43 M19.5 -34 L25 -38" />
        </g>
        {/* head */}
        <path d="M15 -23 l-7 -2 q3 5 7 5z" fill={shade} stroke={LINE} strokeWidth="1" strokeLinejoin="round" />
        <path
          d="M14 -17 C13 -25 19 -28 24 -25 C28 -22 33 -20 34 -17 C35 -13 30 -12 26 -13 C22 -12 17 -11 14 -17z"
          fill={coat}
          stroke={LINE}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <circle cx="23.4" cy="-20.6" r="1.5" fill="#160b04" />
        <circle cx="23.9" cy="-21.1" r="0.5" fill="#fff" />
        {rudolph ? (
          <>
            <circle className="sb-santa-nose" cx="34" cy="-17" r="15" fill="url(#sb-santa-nose)" />
            <circle cx="33.6" cy="-17" r="3.4" fill="#ff2a2a" stroke="#7d0606" strokeWidth="0.8" />
            <circle cx="32.7" cy="-18" r="1" fill="#ffd9d9" />
          </>
        ) : (
          <ellipse cx="33.4" cy="-16.8" rx="1.8" ry="1.5" fill="#160b04" />
        )}
        {/* harness */}
        <path d="M13.5 -13 L23 -9" stroke="#c8171e" strokeWidth="3.4" strokeLinecap="round" />
        <circle cx="21.6" cy="-6.6" r="2" fill="#ffd34d" stroke={LINE} strokeWidth="0.7" />
        <path d="M2 -8 C0 -2 0 3 1 7" fill="none" stroke="#c8171e" strokeWidth="2.8" />
        <Leg x={-15} y={4} hind delay={d} color={coat} />
        <Leg x={14} y={4} delay={d} color={coat} />
      </g>
    </g>
  );
}

function SantaAndSleigh() {
  return (
    <g transform="translate(74 92)">
      <g className="sb-santa-rock">
        {/* the sack and what spills out of it */}
        <g stroke={LINE} strokeWidth="1.4" strokeLinejoin="round">
          <rect x="-52" y="-47" width="14" height="14" rx="1.5" fill="#2f9e5b" transform="rotate(-14 -45 -40)" />
          <path d="M-46 -48 L-42 -34 M-53 -39 L-38 -43" stroke="#ffe08a" strokeWidth="2.2" />
          <rect x="-34" y="-51" width="12" height="13" rx="1.5" fill="#3a7bd5" transform="rotate(12 -28 -45)" />
          <path d="M-27 -52 L-30 -38" stroke="#fff" strokeWidth="2" />
          <path d="M-55 2 C-64 -20 -52 -36 -39 -37 C-24 -39 -14 -26 -17 2z" fill="#8c5a34" />
          <path d="M-49 -33 C-41 -28 -32 -28 -24 -33" fill="none" stroke="#e6c069" strokeWidth="2.6" />
          <path d="M-47 -20 C-50 -12 -49 -6 -47 0" fill="none" stroke="#6d4325" />
        </g>
        {/* Santa */}
        <g strokeLinejoin="round">
          <path d="M-14 4 C-18 -18 -10 -31 4 -31 C18 -31 24 -18 22 4z" fill="#d81e26" stroke={LINE} strokeWidth="1.5" />
          <path d="M6 -31 C11 -20 11 -8 9 4" fill="none" stroke="#fff" strokeWidth="4.6" />
          <path d="M-16 -8 L22 -8" stroke="#1b1b1f" strokeWidth="5" />
          <rect x="4.5" y="-11.6" width="8.6" height="7.2" rx="1.2" fill="none" stroke="#ffd34d" strokeWidth="2" />
          <circle cx="7" cy="-41" r="11.5" fill="#f6c9a4" stroke={LINE} strokeWidth="1.3" />
          <path
            d="M-4 -42 C-5 -28 1 -21 9 -20 C17 -21 21 -30 18.6 -39 C15 -34 10 -36 8 -36 C4 -35 0 -37 -4 -42z"
            fill="#fff"
            stroke="#b9c3cf"
            strokeWidth="1"
          />
          <path d="M5 -36.6 C9 -40 13 -39 17 -37 C13 -33 8 -33 5 -36.6z" fill="#fff" stroke="#c3ccd6" strokeWidth="0.8" />
          <circle cx="16.4" cy="-40.6" r="2.7" fill="#ef9b84" />
          <circle cx="11.6" cy="-43.6" r="1.4" fill="#1a0f08" />
          <g className="sb-santa-hat">
            <path d="M-5 -47 C-4 -60 6 -64 12 -60 C4 -66 -10 -66 -18 -55 C-13 -57 -8 -55 -5 -47z M-5 -47 C-4 -61 14 -64 18 -48z" fill="#d81e26" stroke={LINE} strokeWidth="1.3" />
            <circle cx="-18.5" cy="-54" r="4.4" fill="#fff" stroke="#b9c3cf" strokeWidth="0.9" />
          </g>
          <path d="M-5.4 -46.6 C2 -51.4 12 -51.4 18.6 -47.4" fill="none" stroke="#b9c3cf" strokeWidth="7" strokeLinecap="round" />
          <path d="M-5.4 -46.6 C2 -51.4 12 -51.4 18.6 -47.4" fill="none" stroke="#fff" strokeWidth="5.4" strokeLinecap="round" />
          {/* the arm that waves */}
          <g className="sb-santa-wave">
            <path d="M-6 -23 L-19 -39" stroke={LINE} strokeWidth="11.4" strokeLinecap="round" />
            <path d="M-6 -23 L-19 -39" stroke="#d81e26" strokeWidth="8.8" strokeLinecap="round" />
            <path d="M-17.4 -37 L-20.4 -40.8" stroke="#fff" strokeWidth="9.6" />
            <circle cx="-23.4" cy="-44.6" r="5" fill="#1f7a45" stroke={LINE} strokeWidth="1.2" />
          </g>
        </g>
        {/* sleigh */}
        <g strokeLinejoin="round" strokeLinecap="round">
          <path
            d="M-66 -20 C-72 -22 -73 -14 -67 -11 C-62 4 -58 18 -44 20 L24 20 C42 20 53 8 53 -8 C53 -18 44 -20 42 -13 C45 -12 46 -8 43 -4 C38 3 27 0 18 -1 C-8 -3 -40 6 -54 -13 C-58 -18 -61 -20 -66 -20z"
            fill="#b3141b"
            stroke={LINE}
            strokeWidth="1.8"
          />
          <path d="M-60 -9 C-44 9 -10 1 18 3 C32 4.6 42 4 47 -4" fill="none" stroke="#ffd34d" strokeWidth="2.4" />
          <path d="M-32 13 q7 -9 14 0 q7 -9 14 0 q7 -9 14 0 q7 -9 14 0" fill="none" stroke="#ffd34d" strokeWidth="1.8" />
          <path d="M-38 20 L-42 31 M-6 20 L-6 31 M24 20 L28 31" stroke="#a8791f" strokeWidth="3.4" />
          <path d="M-62 31 L42 31 C56 31 64 22 60 13 C58 8 51 10 53 15" fill="none" stroke={LINE} strokeWidth="6" />
          <path d="M-62 31 L42 31 C56 31 64 22 60 13 C58 8 51 10 53 15" fill="none" stroke="#ffd34d" strokeWidth="3.6" />
        </g>
        {/* the arm holding the reins */}
        <path d="M13 -22 L31 -14" stroke={LINE} strokeWidth="11.4" strokeLinecap="round" />
        <path d="M13 -22 L31 -14" stroke="#d81e26" strokeWidth="8.8" strokeLinecap="round" />
        <path d="M29 -15 L32.6 -13.4" stroke="#fff" strokeWidth="9.6" />
        <circle cx="37" cy="-11.4" r="4.8" fill="#1f7a45" stroke={LINE} strokeWidth="1.2" />
      </g>
    </g>
  );
}

/** Where the sleigh sits in the drawing: this point stays on his true position. */
export const SLEIGH_AT = { x: 0.15, y: 0.74 };
/** How far the team reaches ahead of that point, as a share of the drawing's width. */
export const TEAM_REACH = 0.8;

const TEAM = [
  { x: 188, y: 88 },
  { x: 250, y: 80 },
  { x: 312, y: 72 },
  { x: 374, y: 64 },
];
const SPARKS = [
  [22, 96, 2.6, 0],
  [8, 80, 1.8, 0.48],
  [30, 118, 2.1, 0.88],
  [14, 108, 1.5, 1.28],
  [26, 70, 1.6, 1.68],
  [6, 124, 2.3, 2.08],
];

export const SantaSleigh = React.memo(function SantaSleigh({ label }: { label: string }) {
  return (
    <svg className="sb-santa-art" viewBox="0 0 484 140" role="img" aria-label={label}>
      <defs>
        <radialGradient id="sb-santa-nose">
          <stop offset="0" stopColor="#ff3b3b" stopOpacity="0.95" />
          <stop offset="0.45" stopColor="#ff2a2a" stopOpacity="0.4" />
          <stop offset="1" stopColor="#ff2a2a" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="sb-santa-glow">
          <stop offset="0" stopColor="#ffd98a" stopOpacity="0.34" />
          <stop offset="1" stopColor="#ffd98a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="242" cy="78" rx="240" ry="62" fill="url(#sb-santa-glow)" pointerEvents="none" />
      <g pointerEvents="none">
        {SPARKS.map(([x, y, r, delay]) => (
          <circle key={`${x}-${y}`} className="sb-santa-spark" cx={x} cy={y} r={r} fill="#ffe9a8" style={{ animationDelay: `-${delay}s` }} />
        ))}
      </g>
      {TEAM.map((p, i) => (
        <Reindeer key={`far-${p.x}`} x={p.x + 10} y={p.y - 7} far beat={i * 0.08 + 0.24} />
      ))}
      <SantaAndSleigh />
      {/* reins */}
      <g fill="none" strokeLinecap="round" pointerEvents="none">
        <path d="M111 81 C140 92 164 88 190 82 S250 78 314 66 S390 62 440 48" stroke={LINE} strokeWidth="3" />
        <path d="M111 81 C140 92 164 88 190 82 S250 78 314 66 S390 62 440 48" stroke="#e0b04a" strokeWidth="1.5" />
      </g>
      {TEAM.map((p, i) => (
        <Reindeer key={`near-${p.x}`} x={p.x} y={p.y} beat={i * 0.08} />
      ))}
      <Reindeer x={436} y={55} rudolph beat={0.48} />
    </svg>
  );
});

/** Kept beside the drawing so none of it ships in the page's own stylesheet. */
export const SANTA_CSS = `
/* above ship and city labels, below popups and the news callouts (120 and up): he never hides an alert */
.sb-santa-marker { z-index: 100; width: 0; height: 0; pointer-events: none; }
:where(.maplibregl-popup) { z-index: 110; }
.sb-santa-turn { position: absolute; width: var(--sb-santa-size, 320px); left: calc(var(--sb-santa-size, 320px) * -0.15); top: calc(var(--sb-santa-size, 320px) * -0.214); transform: var(--sb-santa-pose, none); transition: transform 0.9s cubic-bezier(0.4, 0, 0.2, 1); }
.sb-santa-art { display: block; width: 100%; height: auto; overflow: visible; cursor: pointer; will-change: transform; animation: sb-santa-bob 3.4s ease-in-out infinite; }
.sb-santa-art > g { pointer-events: visiblePainted; }
.sb-santa-turn[data-through='true'] .sb-santa-art > g, .sb-santa-art > g[pointer-events='none'] { pointer-events: none; }
/* Everything inside the drawing moves on one shared beat of 80 ms (steps x 80 ms = half a cycle),
   like hand-drawn animation. The browser then redraws him 12 times a second, not 60. */
.sb-santa-thigh, .sb-santa-thigh-hind, .sb-santa-shin, .sb-santa-shin-hind { animation: 0.8s steps(5) infinite; }
.sb-santa-leap { animation: 0.8s steps(5) infinite; }
.sb-santa-thigh { animation-name: sb-santa-thigh; }
.sb-santa-thigh-hind { animation-name: sb-santa-thigh-hind; }
.sb-santa-shin { animation-name: sb-santa-shin; }
.sb-santa-shin-hind { animation-name: sb-santa-shin-hind; }
.sb-santa-leap { animation-name: sb-santa-leap; }
.sb-santa-rock { animation: sb-santa-rock 2.4s steps(15) infinite; }
.sb-santa-wave { transform-origin: -6px -23px; animation: sb-santa-wave 1.6s steps(10) infinite; }
.sb-santa-hat { transform-origin: 6px -48px; animation: sb-santa-hat 0.8s steps(5) infinite; }
.sb-santa-nose { transform-box: fill-box; transform-origin: center; animation: sb-santa-nose 1.6s steps(10) infinite; }
.sb-santa-spark { animation: sb-santa-spark 2.4s steps(15) infinite; }
/* opened by the reader, so above everything on the map but the pin form */
.sb-santa-panel { position: absolute; top: 96px; left: 50%; z-index: 400; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 8px; pointer-events: none; }
.sb-santa-panel > * { pointer-events: auto; }
.sb-santa-button { display: inline-flex; align-items: center; gap: 8px; min-height: 32px; padding: 0 14px; border-radius: 999px; border: 1px solid rgba(255, 211, 77, 0.55); background: linear-gradient(180deg, #a3141b, #6e0c12); color: #fff; font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; white-space: nowrap; box-shadow: 0 6px 20px -8px rgba(0, 0, 0, 0.9); cursor: pointer; }
.sb-santa-button:hover { border-color: #ffd34d; }
.sb-santa-button[data-off='true'] { min-height: 28px; width: 28px; padding: 0; justify-content: center; border-color: rgba(148, 163, 184, 0.3); background: rgba(8, 16, 30, 0.7); color: #94a3b8; box-shadow: none; }
.sb-santa-button[data-off='true']:hover { color: #fff; }
.sb-santa-button:focus-visible, .sb-santa-action:focus-visible, .sb-santa-close:focus-visible { outline: 2px solid #ffd34d; outline-offset: 2px; }
.sb-santa-card { display: flex; flex-direction: column; gap: 7px; width: 350px; max-width: calc(100vw - 24px); padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(255, 211, 77, 0.4); background: rgba(8, 16, 30, 0.95); color: #fff; box-shadow: 0 16px 40px -14px rgba(0, 0, 0, 0.9); }
.sb-santa-close { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 6px; color: #cbd5e1; cursor: pointer; }
.sb-santa-close:hover { color: #fff; background: rgba(255, 255, 255, 0.1); }
.sb-santa-action { flex: 1; min-height: 32px; border-radius: 8px; border: 1px solid rgba(255, 211, 77, 0.5); background: rgba(255, 211, 77, 0.14); color: #ffe08a; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; cursor: pointer; }
.sb-santa-action:hover { background: rgba(255, 211, 77, 0.26); }
.sb-santa-action.is-quiet { border-color: rgba(203, 213, 225, 0.3); background: transparent; color: #cbd5e1; }
@media (max-width: 820px), (max-height: 520px) { .sb-santa-panel { top: auto; bottom: calc(78px + env(safe-area-inset-bottom, 0px)); flex-direction: column-reverse; } .sb-santa-button, .sb-santa-action, .sb-santa-close { min-height: 40px; } .sb-santa-button[data-off='true'] { min-height: 40px; width: 40px; } .sb-santa-close { width: 40px; margin: -8px -8px -8px 0; } }
@media (max-height: 520px) and (min-width: 560px) { .sb-santa-panel { bottom: 12px; left: auto; right: 12px; transform: none; align-items: flex-end; } .sb-santa-card { gap: 4px; } }
@keyframes sb-santa-bob { 0%, 100% { transform: translateY(-4px) rotate(-1.2deg); } 50% { transform: translateY(5px) rotate(1deg); } }
@keyframes sb-santa-thigh { 0%, 100% { transform: rotate(-62deg); } 50% { transform: rotate(38deg); } }
@keyframes sb-santa-thigh-hind { 0%, 100% { transform: rotate(48deg); } 50% { transform: rotate(-34deg); } }
@keyframes sb-santa-shin { 0%, 100% { transform: rotate(18deg); } 50% { transform: rotate(82deg); } }
@keyframes sb-santa-shin-hind { 0%, 100% { transform: rotate(74deg); } 50% { transform: rotate(14deg); } }
@keyframes sb-santa-leap { 0%, 100% { transform: translateY(-3px) rotate(-3deg); } 50% { transform: translateY(2.5px) rotate(3deg); } }
@keyframes sb-santa-rock { 0%, 100% { transform: rotate(-1.4deg); } 50% { transform: rotate(1.8deg); } }
@keyframes sb-santa-wave { 0%, 100% { transform: rotate(-12deg); } 50% { transform: rotate(16deg); } }
@keyframes sb-santa-hat { 0%, 100% { transform: rotate(-3deg); } 50% { transform: rotate(4deg); } }
@keyframes sb-santa-nose { 0%, 100% { opacity: 0.55; transform: scale(0.85); } 50% { opacity: 1; transform: scale(1.15); } }
@keyframes sb-santa-spark { 0% { opacity: 0; transform: translateX(14px) scale(0.6); } 50% { opacity: 1; transform: translateX(-20px) translateY(4px) scale(0.8); } 100% { opacity: 0; transform: translateX(-58px) translateY(10px) scale(0.3); } }
@media (prefers-reduced-motion: reduce) { .sb-santa-art, .sb-santa-art * { animation: none !important; } .sb-santa-turn { transition: none; } }
`;

// Procedural winding alpine route — deterministic math, no rendering.
import { ROUTE_LENGTH_M, CHECKPOINTS_M } from './config.js';

export const ROUTE_LENGTH = ROUTE_LENGTH_M; // 3200 m
export const FINISH_M = ROUTE_LENGTH_M;

// Checkpoints: config mid-checkpoints (800/1600/2400) plus the finish.
export const CHECKPOINTS = [...CHECKPOINTS_M, FINISH_M].map((s, i) => ({ s, index: i + 1 })); // finish included

// Elevation profile: base + gentle sine waves + a climb/descent trend.
export function elevation(s) {
  const t = s / ROUTE_LENGTH_M; // 0..1
  // overall profile: climb to a crest around 70% then descend
  const trend = 620 + 260 * Math.sin(Math.PI * Math.min(1, t * 1.15)); // rise then fall
  const wave = 16 * Math.sin(s * 0.011) + 7 * Math.sin(s * 0.023 + 1.7);
  return trend + wave;
}

// Curvature: smooth, deterministic wind through the pass.
function curvature(s) {
  return 0.0016 * Math.sin(s * 0.0042 + 0.6) + 0.0009 * Math.sin(s * 0.0095 + 2.1);
}

// Precomputed lookup tables (deterministic).
const STEP = 4; // metres
const TABLE_N = Math.floor(ROUTE_LENGTH_M / STEP) + 1;
const headings = new Float64Array(TABLE_N);
const pts = new Float64Array(TABLE_N * 2); // x, z

(function build() {
  let heading = 0;
  let x = 0;
  let z = 0;
  for (let i = 0; i < TABLE_N; i++) {
    const s = i * STEP;
    headings[i] = heading;
    pts[i * 2] = x;
    pts[i * 2 + 1] = z;
    // advance half a step using current heading, then update heading
    x += Math.sin(heading) * STEP;
    z += Math.cos(heading) * STEP;
    heading += curvature(s) * STEP;
  }
})();

function interp(arr, i0, i1, f, t) { return arr[i0] * (1 - t) + arr[i1] * t; }

function lerpAt(s) {
  const clamped = Math.max(0, Math.min(ROUTE_LENGTH_M, s));
  const f = clamped / STEP;
  const i0 = Math.min(TABLE_N - 1, Math.floor(f));
  const i1 = Math.min(TABLE_N - 1, i0 + 1);
  return { i0, i1, t: f - i0, clamped };
}

export function headingAt(s) {
  const { i0, i1, t } = lerpAt(s);
  return interp(headings, i0, i1, 0, t);
}

export function pointAt(s) {
  const { i0, i1, t, clamped } = lerpAt(s);
  return {
    x: interp(pts, i0 * 2, i1 * 2, 0, t),
    y: elevation(clamped),
    z: interp(pts, i0 * 2 + 1, i1 * 2 + 1, 0, t),
  };
}

// Hazard spawn data — deterministic, placed on unobstructed segments
// (keep clear of checkpoint buffers). Types: cone / barrier / edge.
export const HAZARD_BUFFER_M = 80;

function hazardSpot(s) {
  // lateral offset in metres, within the road (road half-width ~6 m)
  return (Math.sin(s * 0.037 + 0.9) * 4.2);
}

function buildHazards() {
  const spots = [];
  for (let s = 260; s < ROUTE_LENGTH_M - 100; s += 340) {
    const nearestCheckpoint = Math.min(...CHECKPOINTS.map((c) => Math.abs(c.s - s)));
    if (nearestCheckpoint < HAZARD_BUFFER_M) continue;
    const k = Math.floor(s / 340);
    const type = k % 3 === 0 ? 'cone' : k % 3 === 1 ? 'barrier' : 'edge';
    spots.push({
      type,
      s: Math.round(s),
      lateral: type === 'edge' ? (k % 2 === 0 ? 5.4 : -5.4) : hazardSpot(s),
      heading: headingAt(s),
    });
  }
  return spots;
}

export const HAZARDS = buildHazards();

export function roadEdgeAt(s) {
  // signed road-half-width marker for edge hazards (matches ROAD_HALF_WIDTH in world.js)
  return { halfWidth: 4.5, left: { s, lateral: -4.5, heading: headingAt(s) }, right: { s, lateral: 4.5, heading: headingAt(s) } };
}

// Deterministic 3.20 km alpine centreline, checkpoints and hazards.
// Everything here is derived from fixed control points and a seeded PRNG so
// two builds in the same page (or two page loads) produce identical data.

import * as THREE from 'three';
import { ROUTE_LENGTH, CHECKPOINT_FRACTIONS } from './config.js';

// Hand-placed control points (metres, before the uniform scale that makes the
// measured arc length exactly ROUTE_LENGTH). The road climbs from a valley
// shelf through two hairpins and a high traverse; y rises monotonically.
const CONTROL_POINTS = [
  [0, 40, 0],
  [-34, 43, -150],
  [18, 47, -290],
  [92, 53, -410],
  [58, 59, -530],
  [-46, 63, -610],
  [-124, 69, -710],
  [-88, 75, -840],
  [4, 81, -940],
  [112, 87, -1030],
  [152, 93, -1160],
  [88, 99, -1290],
  [-24, 105, -1370],
  [-112, 111, -1480],
  [-58, 117, -1610],
  [44, 121, -1710],
  [62, 125, -1830],
];

const LENGTH_SAMPLES = 2000;
const SEED = 0x5eed1a7;

// Small, fast, deterministic PRNG (mulberry32). Never Math.random.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCurve(points) {
  const curve = new THREE.CatmullRomCurve3(
    points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    false,
    'centripetal',
    0.5
  );
  curve.arcLengthDivisions = LENGTH_SAMPLES;
  return curve;
}

// Sum of straight segments between `segments` samples of the curve.
function measureLength(curve, segments = LENGTH_SAMPLES) {
  let total = 0;
  let prev = curve.getPoint(0);
  for (let i = 1; i <= segments; i += 1) {
    const point = curve.getPoint(i / segments);
    total += point.distanceTo(prev);
    prev = point;
  }
  return total;
}

// Uniform scaling of the control points scales the arc length linearly, so a
// single factor lands the measured centreline on ROUTE_LENGTH.
function scaledPoints() {
  const raw = makeCurve(CONTROL_POINTS);
  const rawLength = measureLength(raw);
  const scale = ROUTE_LENGTH / rawLength;
  return CONTROL_POINTS.map(([x, y, z]) => [x * scale, y * scale, z * scale]);
}

export function routeLength(route) {
  return route && Number.isFinite(route.length) ? route.length : ROUTE_LENGTH;
}

export function sampleRoute(route, t) {
  const clamped = Math.min(1, Math.max(0, Number(t) || 0));
  const position = route.curve.getPointAt(clamped);
  const tangent = route.curve.getTangentAt(clamped).normalize();
  return {
    t: clamped,
    distance: clamped * route.length,
    position,
    tangent,
    heading: Math.atan2(tangent.x, tangent.z),
    y: position.y,
  };
}

export function checkpoints(route) {
  const length = routeLength(route);
  return CHECKPOINT_FRACTIONS.map((t, index) => ({
    index,
    t,
    distance: t * length,
    name: index === CHECKPOINT_FRACTIONS.length - 1 ? 'Finish' : `Checkpoint ${index + 1}`,
  }));
}

function spread(rng, count, jitter) {
  const values = [];
  for (let i = 0; i < count; i += 1) {
    const base = (i + 0.5) / count;
    values.push(Math.min(0.98, Math.max(0.02, base + (rng() * 2 - 1) * jitter)));
  }
  return values.sort((a, b) => a - b);
}

export function hazards(route) {
  const length = routeLength(route);
  const rng = mulberry32(SEED);

  const coneTs = spread(rng, 14, 0.025);
  const cones = coneTs.map((t, i) => ({
    id: `cone-${String(i + 1).padStart(2, '0')}`,
    kind: 'cone',
    t,
    distance: t * length,
    lateral: (rng() * 2 - 1) * 3.2,
    radius: 0.4,
  }));

  const barrierTs = spread(rng, 8, 0.03);
  const barriers = barrierTs.map((t, i) => ({
    id: `barrier-${String(i + 1).padStart(2, '0')}`,
    kind: 'barrier',
    t,
    distance: t * length,
    lateral: (rng() * 2 - 1) * 2.6,
    radius: 1.4,
  }));

  const edgeTs = spread(rng, 6, 0.03);
  const edgeZones = edgeTs.map((t, i) => ({
    id: `edge-${String(i + 1).padStart(2, '0')}`,
    kind: 'edge',
    t,
    distance: t * length,
    lateral: (i % 2 === 0 ? -1 : 1) * 5.4,
    radius: 1.6,
  }));

  return { cones, barriers, edgeZones };
}

export function buildRoute() {
  const points = scaledPoints();
  const curve = makeCurve(points);
  const length = measureLength(curve);
  const route = {
    seed: SEED,
    curve,
    controlPoints: points,
    length,
    checkpoints: [],
    hazards: null,
  };
  route.checkpoints = checkpoints(route);
  route.hazards = hazards(route);
  return route;
}

export default buildRoute;

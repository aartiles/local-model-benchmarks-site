import * as THREE from 'three';
import {
  ROUTE_LENGTH_M,
  CHECKPOINT_M,
  ROAD_WIDTH_M,
  HAZARD_PLACEMENTS,
  ROUTE_SAMPLE_COUNT,
  ROUTE_SEED,
} from './config.js';

export const routeLength = ROUTE_LENGTH_M;
export const checkpointDistances = CHECKPOINT_M.slice();

// Small deterministic PRNG so the route (and hazard sides) never change
// between runs.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildControlPoints() {
  const random = mulberry32(ROUTE_SEED);
  const phase = random() * Math.PI * 2;
  const step = 40;
  const segments = Math.round(ROUTE_LENGTH_M / step);
  const points = [];
  let x = 0;
  let z = 0;

  for (let i = 0; i <= segments; i += 1) {
    const d = (i / segments) * ROUTE_LENGTH_M;
    const elevation =
      26 * Math.sin((d / ROUTE_LENGTH_M) * Math.PI * 2 * 1.5 + phase * 0.6) +
      9 * Math.sin((d / ROUTE_LENGTH_M) * Math.PI * 2 * 4.2 + phase * 1.1) +
      (random() - 0.5) * 2;
    points.push(new THREE.Vector3(x, elevation, z));

    if (i < segments) {
      const heading =
        0.55 * Math.sin((d / ROUTE_LENGTH_M) * Math.PI * 2 * 2.5 + phase) +
        0.18 * Math.sin((d / ROUTE_LENGTH_M) * Math.PI * 2 * 6 + phase * 1.7) +
        (random() - 0.5) * 0.05;
      x += Math.sin(heading) * step;
      z += Math.cos(heading) * step;
    }
  }

  return points;
}

function buildCurve() {
  const points = buildControlPoints();
  let curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const rawLength = curve.getLength();
  if (!(rawLength > 0)) throw new Error('route curve has zero length');
  const scale = ROUTE_LENGTH_M / rawLength;
  const scaled = points.map((point) => point.clone().multiplyScalar(scale));
  curve = new THREE.CatmullRomCurve3(scaled, false, 'centripetal');
  return curve;
}

export function buildRoute() {
  const curve = buildCurve();
  const samples = [];
  for (let i = 0; i < ROUTE_SAMPLE_COUNT; i += 1) {
    const u = i / (ROUTE_SAMPLE_COUNT - 1);
    const position = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u).normalize();
    samples.push({
      distance: u * ROUTE_LENGTH_M,
      position,
      tangent,
      yaw: Math.atan2(tangent.x, tangent.z),
    });
  }
  return { curve, samples, length: ROUTE_LENGTH_M };
}

export function sampleRoute(route, distanceM) {
  const clamped = Math.min(Math.max(distanceM, 0), ROUTE_LENGTH_M);
  const count = route.samples.length;
  const t = (clamped / ROUTE_LENGTH_M) * (count - 1);
  const i0 = Math.floor(t);
  const i1 = Math.min(i0 + 1, count - 1);
  const f = t - i0;
  const a = route.samples[i0];
  const b = route.samples[i1];
  const position = a.position.clone().lerp(b.position, f);
  const tangent = a.tangent.clone().lerp(b.tangent, f).normalize();
  return { position, tangent, yaw: Math.atan2(tangent.x, tangent.z) };
}

export const hazardPlacements = HAZARD_PLACEMENTS.map((hazard, index) => {
  const random = mulberry32(ROUTE_SEED + index * 7919);
  const side = random() < 0.5 ? -1 : 1;
  return {
    id: `hazard-${index + 1}`,
    distance: hazard.distance,
    type: hazard.type,
    lateral: side * (ROAD_WIDTH_M / 2 - 0.6),
  };
});

// Distances in metres. Positive offset is to the driver's right.
export const length = 2400,
  width = 10.6,
  split = 600;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const { sin, cos } = Math;
export function heading(s) {
  return (
    0.41 * sin((s - 26) / 64) +
    0.24 * sin((s - 34) / 32) +
    0.14 * sin((s - 72) / 19) +
    0.13 * sin(s / 127) +
    0.09 * sin(s / 14) * sin(s / 104)
  );
}
const height = (s) => 2.6 * cos((s + 70) / 95) + 1.15 * sin(s / 52) + 0.35 * cos(s / 22);
const path = [];
let x = 0,
  z = 0;
for (let i = -100; i <= length + 500; i++) {
  path.push({ x, z });
  x += sin(heading(i + 0.5));
  z -= cos(heading(i + 0.5));
}
export function frame(s, offset = 0, up = 0) {
  const n = Math.floor(s),
    t = s - n,
    a = path[n + 100],
    b = path[n + 101],
    h = heading(s);
  return {
    x: a.x + (b.x - a.x) * t + offset * cos(h),
    y: height(s) + up,
    z: a.z + (b.z - a.z) * t + offset * sin(h),
    h,
    slope: (height(s + 2) - height(s - 2)) * 0.25,
  };
}
export function randomSequence(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}

export const objects = [];
const hazards = [
  [105, 2.4],
  [204, -2.3],
  [290, 0],
  [378, 2.3],
  [482, -2.5],
  [552, -1.7],
  [660, 1.8],
  [744, -2.3],
  [824, 0.5],
  [893, 2.6],
  [963, -2],
  [1041, 0],
  [1120, 2.3],
  [1258, -2.2],
  [1328, 0.7],
  [1404, 2.2],
  [1468, -2],
  [1540, 0],
  [1610, -2.3],
  [1680, 2.2],
  [1744, 0],
  [1868, 2.1],
  [1930, -1.9],
  [1995, -2.6],
  [2058, 0],
  [2120, 2.2],
  [2180, -1.9],
  [2244, 0],
  [2300, -2.2],
  [2358, 2.3],
];
hazards.forEach(([s, x], i) => {
  objects.push({ s, x, kind: 'barrier' });
  if (i % 3 === 0) objects.push({ s: s - 39, x: x > 0 ? -2.4 : 2.4, kind: 'clock' });
});
objects.sort((a, b) => a.s - b.s);

export function newRun(touring = false) {
  return {
    s: 0,
    x: 0,
    speed: 0,
    dx: 0,
    steer: 0,
    elapsed: 0,
    time: 36,
    stage: 1,
    bonus: 0,
    hits: 0,
    touring,
    started: false,
    braking: false,
    impact: 0,
    edge: 0,
    passed: new Set(),
  };
}

// The wheel commands lateral velocity. Cornering load pushes the car outward at speed.
export function step(r, input, dt, event) {
  const { gas, brake, steer } = input;
  if (gas > 0.02) r.started = true;
  if (!r.started) return;
  r.elapsed += dt;
  r.time -= dt;
  r.impact = Math.max(0, r.impact - 2.6 * dt);
  r.edge = Math.max(0, r.edge - dt);
  r.braking = brake > 0.02;
  const shoulder = Math.abs(r.x) > 4.12;
  const drag = 0.65 + r.speed * r.speed * 0.005 + (shoulder ? 6 : 0);
  r.speed = clamp(r.speed + dt * (gas * 8.3 - brake * 16 - drag), 0, 38.5);
  r.steer += (steer - r.steer) * (1 - Math.exp(-dt * 12));
  const bend = (heading(r.s + 3) - heading(r.s - 3)) / 6;
  const v = r.speed,
    drift = clamp(bend * v * v * 0.19, -6, 6);
  const target = r.steer * Math.min(v * 0.55, 6.6 + v * 0.071) - drift;
  r.dx += (target - r.dx) * (1 - Math.exp(-dt * (shoulder ? 6.6 : 8.7)));
  r.x += r.dx * dt;
  r.s += Math.sqrt(Math.max(0, v * v - r.dx * r.dx * 0.55)) * dt;
  if (Math.abs(r.x) > 4.64) {
    r.x = Math.sign(r.x) * 4.63;
    if (r.edge === 0 && v > 4) {
      r.speed *= 0.65;
      r.impact = 0.66;
      r.hits++;
      r.time--;
      event('edge');
    }
    r.edge = 0.55;
    r.dx = -Math.sign(r.x) * Math.min(3, v * 0.3);
  }
  for (const item of objects) {
    if (item.s > r.s + 2.2) break;
    if (item.s < r.s - 1.6 || r.passed.has(item)) continue;
    const clock = item.kind === 'clock';
    if (Math.abs(item.x - r.x) > (clock ? 1.54 : 1.88)) continue;
    r.passed.add(item);
    if (clock) {
      r.bonus++;
      r.time += 3;
      event('clock', item);
    } else {
      r.speed *= 0.36;
      r.hits++;
      r.time -= 2;
      r.impact = 1;
      r.dx = 3 * Math.sign(r.x - item.x);
      event('barrier', item);
    }
  }
  if (!r.touring && r.time <= 0) {
    r.time = 0;
    event('timeout');
  } else if (r.s >= length) {
    r.s = length;
    event('finish');
  } else if (r.s >= r.stage * split) {
    r.stage++;
    r.time += 22;
    event('gate');
  }
}

// Third-person orbit camera for Wild West Showdown 3D.
//
// Exploration: orbits around the player with yaw/pitch driven by input aim
// deltas, smooth follow damping, pitch clamping (never flips upside down),
// and segment-vs-AABB collision avoidance against world.colliders.
// Duel framing: blends to a cinematic side view of both duelists and back
// without snapping.

import * as THREE from 'three';

const DEFAULTS = {
  distance: 7.2,
  minDistance: 0.6,
  maxDistance: 9,
  targetHeight: 1.45,
  minPitch: -0.15,
  maxPitch: 0.9,
  initialPitch: 0.32,
  followLerp: 6,
  sensitivity: 0.0045,
  collisionRadius: 0.35,
  collisionPadding: 0.12,
  minCameraY: 0.35,
  duelBlendTime: 0.6,
  duelSideDistance: 5.2,
  duelHeight: 2.6,
  duelLookHeight: 1.3,
  duelSide: 1,
};

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function toPoint(p) {
  if (!p) return { x: 0, y: 0, z: 0 };
  if (Array.isArray(p)) return { x: Number(p[0]) || 0, y: Number(p[1]) || 0, z: Number(p[2]) || 0 };
  return { x: Number(p.x) || 0, y: Number(p.y) || 0, z: Number(p.z) || 0 };
}

function readAimDelta(input) {
  if (!input) return null;
  let d = null;
  if (typeof input.getAimDelta === 'function') d = input.getAimDelta();
  else if (input.aimDelta != null) d = input.aimDelta;
  else if (input.lookDelta != null) d = input.lookDelta;
  else if (Number.isFinite(input.aimX) || Number.isFinite(input.aimY)) d = { x: input.aimX, y: input.aimY };
  else if (Number.isFinite(input.dx) || Number.isFinite(input.dy)) d = { x: input.dx, y: input.dy };
  if (!d) return null;
  if (Array.isArray(d)) return { x: Number(d[0]) || 0, y: Number(d[1]) || 0 };
  return {
    x: Number(d.x ?? d.dx ?? d.yaw ?? 0) || 0,
    y: Number(d.y ?? d.dy ?? d.pitch ?? 0) || 0,
  };
}

// Ray vs AABB (slab method). Returns the entry distance along dir (unit
// vector) or Infinity when there is no hit in front of the origin.
function rayAabb(ox, oy, oz, dx, dy, dz, minX, maxX, minY, maxY, minZ, maxZ) {
  let tEnter = 0;
  let tExit = Infinity;

  const axes = [
    [ox, dx, minX, maxX],
    [oy, dy, minY, maxY],
    [oz, dz, minZ, maxZ],
  ];
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return Infinity;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) tEnter = t1;
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return Infinity;
  }
  if (tExit < 0) return Infinity;
  return tEnter;
}

export function createCameraRig(camera, config = {}, world = null) {
  const C = { ...DEFAULTS, ...((config && config.camera) || {}) };
  const colliders = world && Array.isArray(world.colliders) ? world.colliders : [];

  const minPitch = Number(C.minPitch);
  const maxPitch = Number(C.maxPitch);
  const baseDistance = Number(C.distance);
  const minDistance = Math.min(Number(C.minDistance), baseDistance);
  const maxDistance = Math.max(Number(C.maxDistance), baseDistance);

  let yaw = 0;
  let pitch = clamp(Number(C.initialPitch), minPitch, maxPitch);
  let currentDistance = baseDistance;
  let mode = 'explore';
  // T016: store upgrade multiplier for aim/orbit movement (1 = default).
  let aimSensitivity = 1;

  // Duel framing state.
  let duel = null;
  let blend = 0;
  let blendTarget = 0;
  let blendDuration = Number(C.duelBlendTime) || 0.6;

  const currentTarget = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const explorePos = new THREE.Vector3();
  const exploreLook = new THREE.Vector3();
  const duelPos = new THREE.Vector3();
  const duelLook = new THREE.Vector3();
  const finalPos = new THREE.Vector3();
  const finalLook = new THREE.Vector3();
  let initialized = false;

  function updateMode() {
    mode = blendTarget > 0 || blend > 0.001 ? 'duel' : 'explore';
  }

  function computeDuelView() {
    if (!duel) {
      duelPos.set(0, 0, 0);
      duelLook.set(0, 0, 0);
      return;
    }
    const a = duel.a;
    const b = duel.b;
    const opts = duel.opts || {};
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const midZ = (a.z + b.z) / 2;

    let lookHeight = Number(opts.lookHeight ?? C.duelLookHeight);
    let lookX = midX;
    let lookY = midY + lookHeight;
    let lookZ = midZ;
    if (opts.lookAt) {
      const l = toPoint(opts.lookAt);
      lookX = l.x;
      lookY = l.y;
      lookZ = l.z;
    }
    duelLook.set(lookX, lookY, lookZ);

    if (opts.position) {
      const p = toPoint(opts.position);
      duelPos.set(p.x, p.y, p.z);
      return;
    }

    let dx = b.x - a.x;
    let dz = b.z - a.z;
    let len = Math.hypot(dx, dz);
    if (len < 1e-4) {
      dx = 0;
      dz = -1;
      len = 1;
    }
    const ux = dx / len;
    const uz = dz / len;

    let side = opts.side ?? C.duelSide;
    if (side === 'left') side = -1;
    else if (side === 'right') side = 1;
    side = Number(side) || 0;
    if (side === 0) side = 1;

    const dist = Number(opts.distance ?? C.duelSideDistance);
    const height = Number(opts.height ?? C.duelHeight);
    // Perpendicular to the duelists' line, on the chosen side.
    const px = -uz * side;
    const pz = ux * side;
    duelPos.set(midX + px * dist, midY + height, midZ + pz * dist);
  }

  function update(dt, targetPos, input) {
    const step = clamp(Number(dt) || 0, 0, 0.1);
    if (step <= 0) return getState();

    // Orbit input only while fully in exploration (not during duel blends).
    if (blendTarget === 0 && blend <= 0.001) {
      const d = readAimDelta(input);
      if (d) {
        const sens = (Number(C.sensitivity) || 0.0045) * aimSensitivity;
        yaw = wrapAngle(yaw - d.x * sens);
        pitch = clamp(pitch + d.y * sens, minPitch, maxPitch);
      }
    }

    const p = toPoint(targetPos);
    desiredTarget.set(p.x, p.y + Number(C.targetHeight), p.z);
    if (!initialized) {
      currentTarget.copy(desiredTarget);
      initialized = true;
    } else {
      const k = 1 - Math.exp(-Number(C.followLerp) * step);
      currentTarget.lerp(desiredTarget, k);
    }

    // Exploration orbit offset (unit vector from target to camera).
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    const dirX = sy * cp;
    const dirY = sp;
    const dirZ = cy * cp;

    // Collision: shorten the camera boom if a collider sits between the
    // target and the desired camera position.
    let allowed = baseDistance;
    const r = Number(C.collisionRadius) || 0;
    const pad = Number(C.collisionPadding) || 0;
    for (const c of colliders) {
      if (!c) continue;
      if (c.maxY <= 0.05) continue;
      const t = rayAabb(
        currentTarget.x,
        currentTarget.y,
        currentTarget.z,
        dirX,
        dirY,
        dirZ,
        c.minX - r,
        c.maxX + r,
        c.minY - r,
        c.maxY + r,
        c.minZ - r,
        c.maxZ + r
      );
      if (t < allowed) {
        allowed = Math.max(0, t - pad);
      }
    }
    // Collision may pull the boom closer than the normal minimum so the
    // camera never ends up inside a wall.
    const hardMin = Math.min(minDistance, 0.35);
    allowed = clamp(allowed, hardMin, maxDistance);

    // Pull in immediately, ease back out.
    if (allowed < currentDistance) {
      currentDistance = allowed;
    } else {
      const outK = 1 - Math.exp(-4 * step);
      currentDistance += (allowed - currentDistance) * outK;
    }
    currentDistance = clamp(currentDistance, hardMin, maxDistance);

    explorePos.set(
      currentTarget.x + dirX * currentDistance,
      currentTarget.y + dirY * currentDistance,
      currentTarget.z + dirZ * currentDistance
    );
    if (explorePos.y < Number(C.minCameraY)) explorePos.y = Number(C.minCameraY);
    exploreLook.copy(currentTarget);

    // Blend toward/away from duel framing.
    const dur = Math.max(0.05, blendDuration);
    const delta = step / dur;
    if (blend < blendTarget) blend = Math.min(blendTarget, blend + delta);
    else if (blend > blendTarget) blend = Math.max(blendTarget, blend - delta);
    updateMode();

    computeDuelView();
    const s = blend * blend * (3 - 2 * blend);
    finalPos.copy(explorePos).lerp(duelPos, s);
    finalLook.copy(exploreLook).lerp(duelLook, s);

    camera.position.copy(finalPos);
    camera.lookAt(finalLook);
    if (typeof camera.updateMatrixWorld === 'function') camera.updateMatrixWorld();

    return getState();
  }

  function setDuelFraming(a, b, opts = {}) {
    const pa = toPoint(a);
    const pb = toPoint(b);
    const options = opts && typeof opts === 'object' ? { ...opts } : {};
    duel = { a: pa, b: pb, opts: options };
    const duration = Number(options.duration ?? options.blendTime ?? C.duelBlendTime);
    blendDuration = Number.isFinite(duration) && duration > 0 ? duration : Number(C.duelBlendTime) || 0.6;
    blendTarget = 1;
    updateMode();
    return getState();
  }

  function clearDuelFraming(opts = {}) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const duration = Number(options.duration ?? options.blendTime ?? C.duelBlendTime);
    blendDuration = Number.isFinite(duration) && duration > 0 ? duration : Number(C.duelBlendTime) || 0.6;
    blendTarget = 0;
    updateMode();
    return getState();
  }

  function setAimSensitivity(multiplier) {
    const n = Number(multiplier);
    aimSensitivity = Number.isFinite(n) && n > 0 ? n : 1;
    return aimSensitivity;
  }

  function getAimSensitivity() {
    return aimSensitivity;
  }

  function reset() {
    yaw = 0;
    pitch = clamp(Number(C.initialPitch), minPitch, maxPitch);
    currentDistance = baseDistance;
    duel = null;
    blend = 0;
    blendTarget = 0;
    blendDuration = Number(C.duelBlendTime) || 0.6;
    initialized = false;
    mode = 'explore';
    return getState();
  }

  function getYaw() {
    return yaw;
  }
  function getPitch() {
    return pitch;
  }
  function getDistance() {
    return currentDistance;
  }
  function getMode() {
    return mode;
  }
  function getBlend() {
    return blend;
  }
  function getState() {
    return {
      yaw,
      pitch,
      distance: currentDistance,
      mode,
      aimSensitivity,
      blend,
      blendTarget,
      position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      target: { x: currentTarget.x, y: currentTarget.y, z: currentTarget.z },
      limits: {
        minPitch,
        maxPitch,
        minDistance,
        maxDistance,
        baseDistance,
      },
    };
  }

  return {
    update,
    setDuelFraming,
    clearDuelFraming,
    reset,
    getYaw,
    getPitch,
    getDistance,
    getMode,
    getBlend,
    setAimSensitivity,
    getAimSensitivity,
    getState,
  };
}

export default createCameraRig;

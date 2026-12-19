// T010 — Ambient townsfolk NPCs.
// Lightweight blocky townsfolk built from createCowboy with distinct roles,
// hats and palettes. Behaviours: walk between waypoints, stand/idle, chat
// pairs (face each other, gesture, speech bubble), sit on a porch bench and
// wander. On a duel start nearby townsfolk turn toward the duel and either
// step back or cheer; reactToDuel(false) returns them to their routine.

import * as THREE from 'three';
import { createCowboy } from './player.js';

const BEHAVIORS = ['walk', 'stand', 'chat', 'sit', 'wander'];

const NPC_DEFS = [
  {
    id: 'deputy',
    name: 'Deputy Hank',
    role: 'deputy',
    behavior: 'walk',
    palette: { shirt: 0x3f5a7a, vest: 0x2c3a4a, pants: 0x2a2f3a, hat: 0x2f3d52, hatBand: 0x1c2430, bandana: 0xd9b24a },
    hatScale: { brim: 1.05, crown: 1.0 },
    speed: 1.35,
    waypoints: [
      { x: 0, z: 18 },
      { x: 0, z: 4 },
      { x: 0, z: -12 },
      { x: 0, z: 4 },
    ],
    reactionType: 'stepback',
  },
  {
    id: 'stablehand',
    name: 'Slim Pete',
    role: 'stablehand',
    behavior: 'walk',
    palette: { shirt: 0x8a5a2a, vest: 0x5a3a1c, pants: 0x4a3a2a, hat: 0x6b4a2a, hatBand: 0x3a2414, bandana: 0x7a8a4a },
    hatScale: { brim: 1.25, crown: 0.85 },
    speed: 1.15,
    waypoints: [
      { x: 5.5, z: 16 },
      { x: 5.5, z: 4 },
      { x: 4.5, z: -6 },
      { x: 5.5, z: 4 },
    ],
    reactionType: 'stepback',
  },
  {
    id: 'shopkeeper',
    name: 'Mabel',
    role: 'shopkeeper',
    behavior: 'stand',
    position: { x: -7.2, z: 20 },
    facing: -Math.PI / 2,
    palette: { shirt: 0x9a3a5a, vest: 0x5a2a3a, pants: 0x3a2f4a, hat: 0x7a3a4a, hatBand: 0x3a1c24, bandana: 0xf0d8b0 },
    hatScale: { brim: 1.15, crown: 0.9 },
    reactionType: 'cheer',
  },
  {
    id: 'gossip-a',
    name: 'Martha',
    role: 'gossip',
    behavior: 'chat',
    position: { x: -5.5, z: 8 },
    facing: -Math.PI / 2,
    chatPartner: 'gossip-b',
    chatText: 'Did you hear?',
    palette: { shirt: 0x4a7a5a, vest: 0x2f4a3a, pants: 0x3a3a4a, hat: 0x4a5a3a, hatBand: 0x2a3320, bandana: 0xe8c070 },
    hatScale: { brim: 1.1, crown: 1.0 },
    reactionType: 'cheer',
  },
  {
    id: 'gossip-b',
    name: 'Old Tom',
    role: 'gossip',
    behavior: 'chat',
    position: { x: -3.5, z: 8 },
    facing: Math.PI / 2,
    chatPartner: 'gossip-a',
    chatText: 'Ain\'t that somethin\'!',
    palette: { shirt: 0x6a5a8a, vest: 0x3a2f5a, pants: 0x2f3a3a, hat: 0x5a4a6a, hatBand: 0x2a2233, bandana: 0xd0d0c0 },
    hatScale: { brim: 1.2, crown: 0.8 },
    reactionType: 'turn',
  },
  {
    id: 'porch-sitter-a',
    name: 'Widow Cole',
    role: 'sitter',
    behavior: 'sit',
    position: { x: -7.0, z: -8.15 },
    facing: -Math.PI / 2,
    palette: { shirt: 0x3a3a5a, vest: 0x2a2a3a, pants: 0x4a3a3a, hat: 0x2a2a3a, hatBand: 0x6a5a3a, bandana: 0x8a4a6a },
    hatScale: { brim: 1.0, crown: 1.05 },
    reactionType: 'cheer',
  },
  {
    id: 'porch-sitter-b',
    name: 'Old Jed',
    role: 'sitter',
    behavior: 'sit',
    position: { x: -7.0, z: -6.85 },
    facing: -Math.PI / 2,
    palette: { shirt: 0x7a6a4a, vest: 0x4a3a2a, pants: 0x3a3a3a, hat: 0x6a5a3a, hatBand: 0x3a2a1a, bandana: 0xa55a3a },
    hatScale: { brim: 1.18, crown: 0.85 },
    reactionType: 'turn',
  },
  {
    id: 'wanderer',
    name: 'Dusty Dan',
    role: 'wanderer',
    behavior: 'wander',
    position: { x: 0, z: 30 },
    facing: Math.PI,
    home: { x: 0, z: 30 },
    radius: 5.5,
    speed: 0.85,
    palette: { shirt: 0x8a4a3a, vest: 0x5a2f22, pants: 0x3a3a4a, hat: 0x4a3a2a, hatBand: 0x2a1c12, bandana: 0x4a7a8a },
    hatScale: { brim: 1.28, crown: 0.9 },
    reactionType: 'stepback',
  },
  {
    id: 'drinker',
    name: 'Saloon Lou',
    role: 'drinker',
    behavior: 'stand',
    position: { x: -5.8, z: -10 },
    facing: Math.PI / 2,
    palette: { shirt: 0x5a3a2a, vest: 0x3a2418, pants: 0x2f2f3a, hat: 0x3a2a1c, hatBand: 0x8a6a3a, bandana: 0xb53a2a },
    hatScale: { brim: 1.12, crown: 1.0 },
    reactionType: 'stepback',
  },
  {
    id: 'banker',
    name: 'Mr. Sterling',
    role: 'banker',
    behavior: 'stand',
    position: { x: 7.2, z: -10 },
    facing: Math.PI / 2,
    palette: { shirt: 0x2f3a3a, vest: 0x1f2a2a, pants: 0x2a2a2a, hat: 0x1f1f24, hatBand: 0xc0a050, bandana: 0xf0f0e0 },
    hatScale: { brim: 1.0, crown: 1.15 },
    reactionType: 'cheer',
  },
];

let activeController = null;

function makeBubbleTexture(text) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(255, 250, 235, 0.95)';
  ctx.strokeStyle = 'rgba(60, 40, 25, 0.9)';
  ctx.lineWidth = 5;
  const r = 18;
  const x = 6;
  const y = 6;
  const w = canvas.width - 12;
  const h = canvas.height - 24;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + w * 0.58, y + h);
  ctx.lineTo(x + w * 0.5, canvas.height - 4);
  ctx.lineTo(x + w * 0.42, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Fit the chat line inside the bubble so long lines are never clipped.
  const maxWidth = w - 36;
  let fontSize = 26;
  ctx.font = 'bold ' + fontSize + 'px sans-serif';
  let textWidth = ctx.measureText(text).width;
  while (textWidth > maxWidth && fontSize > 12) {
    fontSize -= 1;
    ctx.font = 'bold ' + fontSize + 'px sans-serif';
    textWidth = ctx.measureText(text).width;
  }
  ctx.fillStyle = '#2a1c12';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, y + h / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBubble(text, id) {
  const tex = makeBubbleTexture(text);
  const mat = tex
    ? new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
    : new THREE.SpriteMaterial({ color: 0xfff5dc, transparent: true, opacity: 0.9, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.name = 'npc-bubble-' + id;
  sprite.scale.set(2.1, 0.63, 1);
  sprite.position.set(0, 2.75, 0);
  sprite.visible = false;
  return sprite;
}

function makeBench(group) {
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x3f2816, roughness: 0.8 });
  const bench = new THREE.Group();
  bench.name = 'npc-bench-0';
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 2.4), wood);
  seat.position.set(0, 0.55, 0);
  seat.castShadow = true;
  bench.add(seat);
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.7, 2.4), wood);
  back.position.set(-0.28, 0.95, 0);
  back.castShadow = true;
  bench.add(back);
  for (const z of [-1.0, 1.0]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, 0.14), dark);
    leg.position.set(0, 0.275, z);
    leg.castShadow = true;
    bench.add(leg);
  }
  bench.position.set(-7.0, 0, -7.5);
  group.add(bench);
  return bench;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function angleLerp(current, target, t) {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * clamp(t, 0, 1);
}

function facingAngle(dx, dz) {
  return Math.atan2(-dx, -dz);
}

function pointBlocked(x, z, colliders, radius) {
  if (!colliders) return false;
  for (const c of colliders) {
    if (
      x > c.minX - radius &&
      x < c.maxX + radius &&
      z > c.minZ - radius &&
      z < c.maxZ + radius &&
      c.minY < 1.5 &&
      c.maxY > 0.2
    ) {
      return true;
    }
  }
  return false;
}

export function createNPCs(scene, world = null, config = {}) {
  const group = new THREE.Group();
  group.name = 'npcs';
  if (scene) scene.add(group);

  const bounds = (world && world.bounds) || config.townBounds || { minX: -46, maxX: 46, minZ: -46, maxZ: 46 };
  const colliders = (world && world.colliders) || [];

  makeBench(group);

  const npcs = [];
  const byId = {};

  NPC_DEFS.forEach((def, index) => {
    const mesh = createCowboy(config, def.palette);
    mesh.name = 'npc-' + def.id;
    mesh.userData.npcId = def.id;
    mesh.userData.role = def.role;
    mesh.userData.behavior = def.behavior;

    // Townsfolk carry holstered revolvers only for the deputy; hide the rest.
    const revolver = mesh.getObjectByName('revolver');
    if (revolver) revolver.visible = def.role === 'deputy';
    const holster = mesh.getObjectByName('holster');
    if (holster) holster.visible = def.role === 'deputy';

    // Varied hat silhouettes so the crowd reads as individuals.
    const brim = mesh.getObjectByName('hat-brim');
    const crown = mesh.getObjectByName('hat-crown');
    const band = mesh.getObjectByName('hat-band');
    const hs = def.hatScale || { brim: 1, crown: 1 };
    if (brim) brim.scale.set(hs.brim, 1, hs.brim);
    if (crown) crown.scale.set(hs.crown, hs.crown, hs.crown);
    if (band) band.scale.set(hs.brim * 0.95, 1, hs.brim * 0.95);

    const pos = def.position || (def.waypoints && def.waypoints[0]) || { x: 0, z: 0 };
    const baseX = pos.x;
    const baseZ = pos.z;
    const baseY = def.behavior === 'sit' ? -0.08 : 0;
    mesh.position.set(baseX, baseY, baseZ);
    const baseFacing = Number.isFinite(def.facing) ? def.facing : 0;
    mesh.rotation.y = baseFacing;

    const bubble = makeBubble(def.chatText || '...', def.id);
    mesh.add(bubble);

    group.add(mesh);

    const npc = {
      id: def.id,
      name: def.name,
      role: def.role,
      behavior: def.behavior,
      mesh,
      bubble,
      baseX,
      baseZ,
      baseY,
      baseFacing,
      home: def.home ? { x: def.home.x, z: def.home.z } : { x: baseX, z: baseZ },
      radius: def.radius || 4,
      speed: def.speed || 1.1,
      waypoints: def.waypoints ? def.waypoints.map((w) => ({ x: w.x, z: w.z })) : null,
      wpIndex: 0,
      chatPartner: def.chatPartner || null,
      chatText: def.chatText || '...',
      reactionType: def.reactionType || 'turn',
      reactionSpot: null,
      reactionFacing: baseFacing,
      reacting: false,
      state: def.behavior === 'walk' ? 'walking' : def.behavior === 'wander' ? 'wandering' : def.behavior === 'chat' ? 'chatting' : def.behavior === 'sit' ? 'sitting' : 'standing',
      seed: index * 1.37 + 0.5,
      phase: index * 0.9,
      waitTimer: 0,
      target: null,
      moving: false,
      bubbleVisible: false,
      bubbleTimer: 0,
      gesture: 0,
      stepTarget: null,
    };
    npcs.push(npc);
    byId[npc.id] = npc;
  });

  // Deterministic pseudo-random for wander targets.
  let rngState = 1337;
  function rng() {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  }

  let clock = 0;
  let duelActive = false;
  let duelCenter = { x: 0, z: 0 };

  function pickWanderTarget(npc) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const a = rng() * Math.PI * 2;
      const r = (0.25 + rng() * 0.75) * npc.radius;
      const x = clamp(npc.home.x + Math.cos(a) * r, bounds.minX + 2, bounds.maxX - 2);
      const z = clamp(npc.home.z + Math.sin(a) * r, bounds.minZ + 2, bounds.maxZ - 2);
      if (!pointBlocked(x, z, colliders, 0.5)) return { x, z };
    }
    return { x: npc.home.x, z: npc.home.z };
  }

  function computeReactionSpot(npc, center) {
    const dx = npc.mesh.position.x - center.x;
    const dz = npc.mesh.position.z - center.z;
    const len = Math.hypot(dx, dz) || 1;
    const dist = npc.behavior === 'sit' ? 0 : 2.2;
    for (const scale of [1, 0.5, 0]) {
      const x = clamp(npc.mesh.position.x + (dx / len) * dist * scale, bounds.minX + 2, bounds.maxX - 2);
      const z = clamp(npc.mesh.position.z + (dz / len) * dist * scale, bounds.minZ + 2, bounds.maxZ - 2);
      if (!pointBlocked(x, z, colliders, 0.45)) return { x, z };
    }
    return { x: npc.mesh.position.x, z: npc.mesh.position.z };
  }

  function reactToDuel(active, center) {
    const next = !!active;
    if (center && Number.isFinite(center.x) && Number.isFinite(center.z)) {
      duelCenter = { x: center.x, z: center.z };
    } else if (next && !duelActive) {
      duelCenter = { x: 0, z: 0 };
    }
    duelActive = next;
    for (const npc of npcs) {
      if (next) {
        const dx = duelCenter.x - npc.mesh.position.x;
        const dz = duelCenter.z - npc.mesh.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 28) {
          npc.reacting = true;
          npc.state = 'reacting';
          npc.reactionFacing = facingAngle(dx, dz);
          npc.reactionSpot = computeReactionSpot(npc, duelCenter);
          npc.stepTarget = npc.reactionSpot;
          npc.mesh.rotation.y = npc.reactionFacing;
          npc.bubbleVisible = npc.reactionType === 'cheer';
          npc.bubble.visible = npc.bubbleVisible;
          npc.moving = npc.reactionType === 'stepback';
        } else {
          npc.reacting = false;
          npc.stepTarget = null;
        }
      } else {
        npc.reacting = false;
        npc.stepTarget = null;
        npc.bubbleVisible = false;
        npc.bubble.visible = false;
        npc.moving = false;
        if (npc.behavior === 'stand' || npc.behavior === 'chat' || npc.behavior === 'sit') {
          npc.state = npc.behavior === 'chat' ? 'chatting' : npc.behavior === 'sit' ? 'sitting' : 'standing';
        } else if (npc.behavior === 'walk') {
          npc.state = 'walking';
        } else {
          npc.state = 'wandering';
        }
        if (npc.behavior === 'wander') npc.target = null;
      }
    }
  }

  function moveToward(npc, tx, tz, speed, dt) {
    const dx = tx - npc.mesh.position.x;
    const dz = tz - npc.mesh.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return true;
    const step = Math.min(dist, speed * dt);
    npc.mesh.position.x += (dx / dist) * step;
    npc.mesh.position.z += (dz / dist) * step;
    const desired = facingAngle(dx, dz);
    npc.mesh.rotation.y = angleLerp(npc.mesh.rotation.y, desired, Math.min(1, dt * 8));
    return dist - step < 0.08;
  }

  function updateReaction(npc, dt, time) {
    const dx = duelCenter.x - npc.mesh.position.x;
    const dz = duelCenter.z - npc.mesh.position.z;
    npc.reactionFacing = facingAngle(dx, dz);
    npc.mesh.rotation.y = angleLerp(npc.mesh.rotation.y, npc.reactionFacing, Math.min(1, dt * 10));

    const refs = npc.mesh.userData.refs || {};
    if (npc.reactionType === 'cheer') {
      const wave = Math.sin(time * 8 + npc.phase) * 0.25;
      if (refs.armLeft) refs.armLeft.rotation.x = -2.35 + wave;
      if (refs.armRight) refs.armRight.rotation.x = -2.35 - wave;
      if (refs.armLeft) refs.armLeft.rotation.z = -0.35;
      if (refs.armRight) refs.armRight.rotation.z = 0.35;
      npc.bubbleVisible = true;
      npc.bubble.visible = true;
      npc.moving = false;
    } else if (npc.reactionType === 'stepback') {
      if (refs.armLeft) refs.armLeft.rotation.x = -0.55;
      if (refs.armRight) refs.armRight.rotation.x = -0.55;
      if (refs.armLeft) refs.armLeft.rotation.z = 0;
      if (refs.armRight) refs.armRight.rotation.z = 0;
      npc.bubbleVisible = false;
      npc.bubble.visible = false;
      if (npc.stepTarget) {
        const arrived = moveToward(npc, npc.stepTarget.x, npc.stepTarget.z, 2.4, dt);
        npc.moving = !arrived;
      }
    } else {
      if (refs.armLeft) refs.armLeft.rotation.x = 0;
      if (refs.armRight) refs.armRight.rotation.x = 0;
      if (refs.armLeft) refs.armLeft.rotation.z = 0;
      if (refs.armRight) refs.armRight.rotation.z = 0;
      npc.bubbleVisible = false;
      npc.bubble.visible = false;
      npc.moving = false;
    }
  }

  function updateBehavior(npc, dt, time) {
    const refs = npc.mesh.userData.refs || {};
    const pos = npc.mesh.position;

    if (npc.behavior === 'walk') {
      const wp = npc.waypoints[npc.wpIndex % npc.waypoints.length];
      const arrived = moveToward(npc, wp.x, wp.z, npc.speed, dt);
      npc.moving = true;
      npc.state = 'walking';
      if (arrived) npc.wpIndex = (npc.wpIndex + 1) % npc.waypoints.length;
      // Walk cycle.
      const swing = Math.sin(time * 8 + npc.phase) * 0.5;
      if (refs.legLeft) refs.legLeft.rotation.x = swing;
      if (refs.legRight) refs.legRight.rotation.x = -swing;
      if (refs.armLeft) refs.armLeft.rotation.x = -swing * 0.7;
      if (refs.armRight) refs.armRight.rotation.x = swing * 0.7;
      if (refs.armLeft) refs.armLeft.rotation.z = 0;
      if (refs.armRight) refs.armRight.rotation.z = 0;
      pos.y = npc.baseY + Math.abs(Math.sin(time * 8 + npc.phase)) * 0.035;
      npc.bubbleVisible = false;
      npc.bubble.visible = false;
      return;
    }

    if (npc.behavior === 'wander') {
      if (npc.waitTimer > 0) {
        npc.waitTimer -= dt;
        npc.moving = false;
        npc.state = 'idle';
        if (refs.legLeft) refs.legLeft.rotation.x = 0;
        if (refs.legRight) refs.legRight.rotation.x = 0;
        if (refs.armLeft) refs.armLeft.rotation.x = 0;
        if (refs.armRight) refs.armRight.rotation.x = 0;
        pos.y = npc.baseY + Math.sin(time * 1.6 + npc.phase) * 0.015;
        return;
      }
      if (!npc.target) npc.target = pickWanderTarget(npc);
      const arrived = moveToward(npc, npc.target.x, npc.target.z, npc.speed, dt);
      npc.moving = true;
      npc.state = 'wandering';
      const swing = Math.sin(time * 7 + npc.phase) * 0.45;
      if (refs.legLeft) refs.legLeft.rotation.x = swing;
      if (refs.legRight) refs.legRight.rotation.x = -swing;
      if (refs.armLeft) refs.armLeft.rotation.x = -swing * 0.6;
      if (refs.armRight) refs.armRight.rotation.x = swing * 0.6;
      pos.y = npc.baseY + Math.abs(Math.sin(time * 7 + npc.phase)) * 0.03;
      if (arrived) {
        npc.target = null;
        npc.waitTimer = 0.8 + rng() * 1.6;
      }
      return;
    }

    if (npc.behavior === 'chat') {
      npc.state = 'chatting';
      npc.moving = false;
      const partner = npc.chatPartner ? byId[npc.chatPartner] : null;
      let desired = npc.baseFacing;
      if (partner) {
        desired = facingAngle(partner.mesh.position.x - pos.x, partner.mesh.position.z - pos.z);
      }
      npc.mesh.rotation.y = angleLerp(npc.mesh.rotation.y, desired, Math.min(1, dt * 6));
      const g = Math.sin(time * 3.2 + npc.phase);
      npc.gesture = g;
      if (refs.armLeft) refs.armLeft.rotation.x = -0.25 + g * 0.35;
      if (refs.armRight) refs.armRight.rotation.x = -0.35 - g * 0.45;
      if (refs.armLeft) refs.armLeft.rotation.z = -0.12;
      if (refs.armRight) refs.armRight.rotation.z = 0.12;
      if (refs.legLeft) refs.legLeft.rotation.x = 0;
      if (refs.legRight) refs.legRight.rotation.x = 0;
      pos.y = npc.baseY + Math.sin(time * 1.8 + npc.phase) * 0.018;
      const talking = Math.sin(time * 0.9 + npc.phase * 1.7) > -0.15;
      npc.bubbleVisible = talking;
      npc.bubble.visible = talking;
      return;
    }

    if (npc.behavior === 'sit') {
      npc.state = 'sitting';
      npc.moving = false;
      npc.mesh.rotation.y = angleLerp(npc.mesh.rotation.y, npc.baseFacing, Math.min(1, dt * 4));
      if (refs.legLeft) refs.legLeft.rotation.x = Math.PI * 0.46;
      if (refs.legRight) refs.legRight.rotation.x = Math.PI * 0.46;
      if (refs.armLeft) refs.armLeft.rotation.x = -0.35;
      if (refs.armRight) refs.armRight.rotation.x = -0.35;
      if (refs.armLeft) refs.armLeft.rotation.z = 0;
      if (refs.armRight) refs.armRight.rotation.z = 0;
      pos.y = npc.baseY + Math.sin(time * 1.4 + npc.phase) * 0.012;
      npc.bubbleVisible = false;
      npc.bubble.visible = false;
      return;
    }

    // stand / idle
    npc.state = 'standing';
    npc.moving = false;
    const look = Math.sin(time * 0.7 + npc.phase) * 0.35;
    npc.mesh.rotation.y = angleLerp(npc.mesh.rotation.y, npc.baseFacing + look, Math.min(1, dt * 3));
    if (refs.armLeft) refs.armLeft.rotation.x = Math.sin(time * 1.2 + npc.phase) * 0.06;
    if (refs.armRight) refs.armRight.rotation.x = -Math.sin(time * 1.2 + npc.phase) * 0.06;
    if (refs.armLeft) refs.armLeft.rotation.z = 0;
    if (refs.armRight) refs.armRight.rotation.z = 0;
    if (refs.legLeft) refs.legLeft.rotation.x = 0;
    if (refs.legRight) refs.legRight.rotation.x = 0;
    pos.y = npc.baseY + Math.sin(time * 1.5 + npc.phase) * 0.02;
    npc.bubbleVisible = false;
    npc.bubble.visible = false;
  }

  function update(dt, time) {
    const step = Math.max(0, Math.min(Number.isFinite(dt) ? dt : 0, 0.25));
    const t = Number.isFinite(time) ? time : clock + step;
    clock = t;
    for (const npc of npcs) {
      if (npc.reacting) updateReaction(npc, step, t);
      else updateBehavior(npc, step, t);
    }
  }

  function advance(seconds, steps = 60) {
    const total = Math.max(0, Number(seconds) || 0);
    const n = Math.max(1, Math.floor(steps));
    const step = total / n;
    for (let i = 0; i < n; i++) {
      clock += step;
      update(step, clock);
    }
    return getSnapshot();
  }

  function getSnapshot() {
    return npcs.map((npc) => {
      const refs = npc.mesh.userData.refs || {};
      return {
        id: npc.id,
        name: npc.name,
        role: npc.role,
        behavior: npc.behavior,
        state: npc.state,
        reacting: npc.reacting,
        reactionType: npc.reactionType,
        position: {
          x: npc.mesh.position.x,
          y: npc.mesh.position.y,
          z: npc.mesh.position.z,
        },
        rotationY: npc.mesh.rotation.y,
        moving: npc.moving,
        bubbleVisible: npc.bubbleVisible,
        armLeftX: refs.armLeft ? refs.armLeft.rotation.x : 0,
        armRightX: refs.armRight ? refs.armRight.rotation.x : 0,
        legLeftX: refs.legLeft ? refs.legLeft.rotation.x : 0,
        legRightX: refs.legRight ? refs.legRight.rotation.x : 0,
      };
    });
  }

  function getState() {
    return {
      duelActive,
      duelCenter: { ...duelCenter },
      count: npcs.length,
      npcs: getSnapshot(),
    };
  }

  // T020: restore townsfolk to their starting spots/behaviors for PLAY AGAIN.
  function reset() {
    clock = 0;
    duelActive = false;
    duelCenter = { x: 0, z: 0 };
    rngState = 1337;
    for (const npc of npcs) {
      npc.mesh.position.set(npc.baseX, npc.baseY, npc.baseZ);
      npc.mesh.rotation.y = npc.baseFacing;
      npc.reacting = false;
      npc.reactionSpot = null;
      npc.reactionFacing = npc.baseFacing;
      npc.stepTarget = null;
      npc.target = null;
      npc.moving = false;
      npc.bubbleVisible = false;
      if (npc.bubble) npc.bubble.visible = false;
      npc.bubbleTimer = 0;
      npc.waitTimer = 0;
      npc.gesture = 0;
      npc.wpIndex = 0;
      npc.state =
        npc.behavior === 'walk'
          ? 'walking'
          : npc.behavior === 'wander'
            ? 'wandering'
            : npc.behavior === 'chat'
              ? 'chatting'
              : npc.behavior === 'sit'
                ? 'sitting'
                : 'standing';
    }
    return getSnapshot();
  }

  const controller = {
    group,
    npcs,
    byId,
    behaviors: BEHAVIORS.slice(),
    update,
    advance,
    reactToDuel,
    reset,
    getSnapshot,
    getState,
  };

  activeController = controller;
  return controller;
}

function handleEvent(event) {
  if (!activeController || !event) return;
  if (typeof event === 'string') {
    const e = event.toLowerCase();
    if (e.includes('duel') && (e.includes('start') || e.includes('begin') || e.includes('active'))) {
      activeController.reactToDuel(true);
    } else if (e.includes('duel') && (e.includes('end') || e.includes('stop') || e.includes('over') || e.includes('inactive'))) {
      activeController.reactToDuel(false);
    }
    return;
  }
  if (typeof event === 'object') {
    if (typeof event.type === 'string') {
      handleEvent(event.type);
      if (event.center) activeController.reactToDuel(activeController.getState().duelActive, event.center);
    } else if ('duelActive' in event) {
      activeController.reactToDuel(!!event.duelActive, event.center);
    } else if ('active' in event) {
      activeController.reactToDuel(!!event.active, event.center);
    }
  }
}

export function updateNPCs(dt, time, event) {
  if (event) handleEvent(event);
  if (activeController) activeController.update(dt, time);
  return activeController;
}

export default createNPCs;

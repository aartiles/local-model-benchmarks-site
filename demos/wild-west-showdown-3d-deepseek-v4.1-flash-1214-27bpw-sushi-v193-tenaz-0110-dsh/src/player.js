// Blocky cowboy mesh builder and third-person player controller.
// Original stylized look built entirely from Three.js primitives (no external
// character assets). Movement is camera-relative, arcade responsive and
// clamped to the town bounds with simple circle-vs-AABB collision.

import * as THREE from 'three';

const DEFAULT_PLAYER = {
  walkSpeed: 4.2,
  runSpeed: 7.6,
  accel: 24,
  damping: 18,
  turnRate: 14,
  radius: 0.42,
  height: 1.9,
};

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.82,
    metalness: opts.metalness ?? 0.05,
    flatShading: opts.flatShading ?? false,
  });
}

function addPart(parent, name, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * Build the blocky cowboy. Returns a THREE.Group named "cowboy" whose parts
 * are named (torso, arm-left/right, leg-left/right, head, hat-brim/crown,
 * eye-left/right, mustache, revolver, holster, ...).
 */
export function createCowboy(config = {}, palette = null) {
  const colors = { ...(config.colors || {}), ...(palette || {}) };
  const skin = colors.skin ?? 0xd9a074;
  const shirt = palette?.shirt ?? 0xb5532f;
  const vest = palette?.vest ?? 0x6b3f22;
  const pants = palette?.pants ?? 0x3f4a5a;
  const boots = palette?.boots ?? 0x3a2a1c;
  const hat = palette?.hat ?? colors.hat ?? 0x4a3220;
  const hatBand = palette?.hatBand ?? 0x2c1c12;
  const hair = palette?.hair ?? 0x3a2416;
  const eyeColor = palette?.eye ?? 0x1a1410;
  const metal = palette?.metal ?? 0x4a4a52;
  const beltColor = palette?.belt ?? 0x2c1c12;
  const bandana = palette?.bandana ?? 0xa53a2a;

  const mats = {
    skin: mat(skin, { roughness: 0.75 }),
    shirt: mat(shirt, { roughness: 0.88 }),
    vest: mat(vest, { roughness: 0.86 }),
    pants: mat(pants, { roughness: 0.9 }),
    boots: mat(boots, { roughness: 0.7 }),
    hat: mat(hat, { roughness: 0.85 }),
    hatBand: mat(hatBand, { roughness: 0.7 }),
    hair: mat(hair, { roughness: 0.9 }),
    eye: mat(eyeColor, { roughness: 0.5 }),
    metal: mat(metal, { roughness: 0.35, metalness: 0.55 }),
    belt: mat(beltColor, { roughness: 0.7 }),
    gold: mat(colors.gold ?? 0xf0b64a, { roughness: 0.4, metalness: 0.4 }),
    bandana: mat(bandana, { roughness: 0.85 }),
  };

  const group = new THREE.Group();
  group.name = 'cowboy';

  // --- Torso and hips -----------------------------------------------------
  addPart(group, 'torso', new THREE.BoxGeometry(0.62, 0.72, 0.34), mats.shirt, 0, 1.08, 0);
  // Open vest panels on the front/back for a layered western look.
  addPart(group, 'vest', new THREE.BoxGeometry(0.68, 0.6, 0.38), mats.vest, 0, 1.12, 0);
  addPart(group, 'belt', new THREE.BoxGeometry(0.68, 0.11, 0.38), mats.belt, 0, 0.74, 0);
  addPart(group, 'buckle', new THREE.BoxGeometry(0.12, 0.1, 0.04), mats.gold, 0, 0.74, -0.2);
  addPart(group, 'pelvis', new THREE.BoxGeometry(0.56, 0.2, 0.32), mats.pants, 0, 0.64, 0);
  // Bandana around the neck.
  addPart(group, 'bandana', new THREE.BoxGeometry(0.4, 0.14, 0.38), mats.bandana, 0, 1.46, -0.01);

  // --- Head and face ------------------------------------------------------
  addPart(group, 'neck', new THREE.BoxGeometry(0.2, 0.12, 0.2), mats.skin, 0, 1.5, 0);
  addPart(group, 'head', new THREE.BoxGeometry(0.42, 0.4, 0.4), mats.skin, 0, 1.72, 0);
  addPart(group, 'hair-back', new THREE.BoxGeometry(0.44, 0.18, 0.12), mats.hair, 0, 1.82, 0.16);
  addPart(group, 'eye-left', new THREE.BoxGeometry(0.07, 0.08, 0.04), mats.eye, -0.11, 1.77, -0.21);
  addPart(group, 'eye-right', new THREE.BoxGeometry(0.07, 0.08, 0.04), mats.eye, 0.11, 1.77, -0.21);
  addPart(group, 'brow-left', new THREE.BoxGeometry(0.12, 0.035, 0.04), mats.hair, -0.11, 1.84, -0.21);
  addPart(group, 'brow-right', new THREE.BoxGeometry(0.12, 0.035, 0.04), mats.hair, 0.11, 1.84, -0.21);
  addPart(group, 'nose', new THREE.BoxGeometry(0.08, 0.1, 0.08), mats.skin, 0, 1.7, -0.23);
  addPart(group, 'mustache', new THREE.BoxGeometry(0.26, 0.07, 0.05), mats.hair, 0, 1.62, -0.22);

  // --- Cowboy hat ---------------------------------------------------------
  const brim = addPart(
    group,
    'hat-brim',
    new THREE.CylinderGeometry(0.48, 0.48, 0.06, 8),
    mats.hat,
    0,
    1.95,
    0
  );
  brim.rotation.y = Math.PI / 8;
  const crown = addPart(
    group,
    'hat-crown',
    new THREE.CylinderGeometry(0.24, 0.29, 0.3, 8),
    mats.hat,
    0,
    2.11,
    0
  );
  crown.rotation.y = Math.PI / 8;
  addPart(group, 'hat-band', new THREE.CylinderGeometry(0.3, 0.3, 0.07, 8), mats.hatBand, 0, 1.99, 0);

  // --- Arms (pivot at shoulders so poses can swing them) ------------------
  function makeArm(side) {
    const sign = side === 'left' ? -1 : 1;
    const arm = new THREE.Group();
    arm.name = 'arm-' + side;
    arm.position.set(sign * 0.42, 1.38, 0);
    addPart(arm, 'arm-' + side + '-sleeve', new THREE.BoxGeometry(0.18, 0.56, 0.22), mats.shirt, 0, -0.28, 0);
    addPart(arm, 'arm-' + side + '-cuff', new THREE.BoxGeometry(0.2, 0.08, 0.24), mats.vest, 0, -0.52, 0);
    addPart(arm, 'hand-' + side, new THREE.BoxGeometry(0.16, 0.16, 0.18), mats.skin, 0, -0.66, 0);
    group.add(arm);
    return arm;
  }
  const armLeft = makeArm('left');
  const armRight = makeArm('right');

  // Revolver in the right hand; points along local -z when the arm is raised.
  const revolver = new THREE.Group();
  revolver.name = 'revolver';
  revolver.position.set(0, -0.72, -0.04);
  addPart(revolver, 'revolver-barrel', new THREE.BoxGeometry(0.07, 0.08, 0.34), mats.metal, 0, 0.02, -0.14);
  addPart(revolver, 'revolver-grip', new THREE.BoxGeometry(0.07, 0.18, 0.09), mats.vest, 0, -0.08, 0.04);
  addPart(revolver, 'revolver-cylinder', new THREE.BoxGeometry(0.11, 0.11, 0.12), mats.metal, 0, 0.02, 0.02);
  armRight.add(revolver);

  // Holster on the right hip.
  addPart(group, 'holster', new THREE.BoxGeometry(0.12, 0.32, 0.14), mats.belt, 0.36, 0.6, 0.02);

  // --- Legs (pivot at hips) -----------------------------------------------
  function makeLeg(side) {
    const sign = side === 'left' ? -1 : 1;
    const leg = new THREE.Group();
    leg.name = 'leg-' + side;
    leg.position.set(sign * 0.17, 0.66, 0);
    addPart(leg, 'leg-' + side + '-pant', new THREE.BoxGeometry(0.24, 0.54, 0.26), mats.pants, 0, -0.27, 0);
    addPart(leg, 'boot-' + side, new THREE.BoxGeometry(0.26, 0.18, 0.36), mats.boots, 0, -0.6, -0.04);
    group.add(leg);
    return leg;
  }
  const legLeft = makeLeg('left');
  const legRight = makeLeg('right');

  // Collect part names for the test hook.
  const partNames = [];
  group.traverse((o) => {
    if (o.name) partNames.push(o.name);
  });
  group.userData.parts = partNames;
  group.userData.refs = {
    torso: group.getObjectByName('torso'),
    head: group.getObjectByName('head'),
    armLeft,
    armRight,
    legLeft,
    legRight,
    revolver,
  };
  // Base palette so store cosmetics can be applied and reverted cleanly.
  group.userData.baseColors = {
    hat,
    hatBand,
    shirt,
    vest,
    pants,
    boots,
    metal,
    metalRoughness: 0.35,
    metalMetalness: 0.55,
    bandana,
  };

  return group;
}

function readMove(input) {
  let x = 0;
  let z = 0;
  let run = false;
  if (!input) return { x, z, run };
  if (typeof input.getMoveVector === 'function') {
    const v = input.getMoveVector() || {};
    x = Number(v.x ?? v.moveX ?? 0);
    z = Number(v.z ?? v.moveZ ?? 0);
  } else if (input.move && typeof input.move === 'object') {
    x = Number(input.move.x ?? 0);
    z = Number(input.move.z ?? 0);
  } else {
    x = Number(input.moveX ?? input.right ?? input.x ?? 0);
    z = Number(input.moveZ ?? input.forward ?? input.y ?? 0);
  }
  if (typeof input.isRunHeld === 'function') run = !!input.isRunHeld();
  else run = !!(input.run ?? input.shift ?? input.isRunHeld ?? input.isRun);
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(z)) z = 0;
  return { x, z, run };
}

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * Create the player controller. Adds the cowboy mesh to the scene at
 * world.spawn and returns the controller surface described in the map.
 */
export function createPlayer(scene, config = {}, world = null) {
  const P = { ...DEFAULT_PLAYER, ...(config.player || {}) };
  const bounds = world && world.bounds ? { ...world.bounds } : { ...(config.townBounds || { minX: -46, maxX: 46, minZ: -46, maxZ: 46 }) };
  const colliders = world && Array.isArray(world.colliders) ? world.colliders : [];
  const spawn = world && world.spawn ? world.spawn : { x: 0, y: 0, z: 0 };

  const mesh = createCowboy(config);
  mesh.position.set(spawn.x || 0, spawn.y || 0, spawn.z || 0);
  if (scene) scene.add(mesh);

  const refs = mesh.userData.refs;
  const armLeft = refs.armLeft;
  const armRight = refs.armRight;
  const legLeft = refs.legLeft;
  const legRight = refs.legRight;
  const torso = refs.torso;
  const head = refs.head;

  const baseColors = mesh.userData.baseColors || {};
  const APPEARANCE = {
    fancyHat: 0x8a1f2a,
    fancyHatBand: 0xf0b64a,
    dapperShirt: 0x2f5f8a,
    dapperVest: 0x1f2a3a,
    dapperPants: 0x2a2a30,
    silverMetal: 0xd8dde6,
  };

  function findPart(name) {
    return mesh.getObjectByName(name);
  }

  function setPartColor(name, hex) {
    const part = findPart(name);
    const value = Number(hex);
    if (part && part.material && part.material.color && Number.isFinite(value)) {
      part.material.color.setHex(value);
    }
  }

  function setRevolverMetal(hex, metalness, roughness) {
    const part = findPart('revolver-barrel');
    if (!part || !part.material) return;
    const value = Number(hex);
    if (part.material.color && Number.isFinite(value)) part.material.color.setHex(value);
    if (Number.isFinite(Number(metalness))) part.material.metalness = Number(metalness);
    if (Number.isFinite(Number(roughness))) part.material.roughness = Number(roughness);
  }

  // Apply store upgrade effects to the player mesh. Cosmetic upgrades change
  // shared materials (hat, outfit, revolver); gameplay upgrades are read by
  // the camera/duel and do not alter the mesh.
  function applyUpgrades(effects = {}) {
    const e = effects || {};
    const base = baseColors;

    if (e.hat === 'fancy') {
      setPartColor('hat-brim', APPEARANCE.fancyHat);
      setPartColor('hat-crown', APPEARANCE.fancyHat);
      setPartColor('hat-band', APPEARANCE.fancyHatBand);
    } else {
      setPartColor('hat-brim', base.hat);
      setPartColor('hat-crown', base.hat);
      setPartColor('hat-band', base.hatBand);
    }

    if (e.outfit === 'dapper') {
      setPartColor('torso', APPEARANCE.dapperShirt);
      setPartColor('vest', APPEARANCE.dapperVest);
      setPartColor('pelvis', APPEARANCE.dapperPants);
    } else {
      setPartColor('torso', base.shirt);
      setPartColor('vest', base.vest);
      setPartColor('pelvis', base.pants);
    }

    if (e.revolver === 'silver') {
      setRevolverMetal(APPEARANCE.silverMetal, 0.9, 0.22);
    } else {
      setRevolverMetal(base.metal, base.metalMetalness, base.metalRoughness);
    }

    return getAppearance();
  }

  function getAppearance() {
    const colorOf = (name) => {
      const part = findPart(name);
      return part && part.material && part.material.color ? part.material.color.getHex() : null;
    };
    const rev = findPart('revolver-barrel');
    return {
      hat: colorOf('hat-brim'),
      hatCrown: colorOf('hat-crown'),
      hatBand: colorOf('hat-band'),
      shirt: colorOf('torso'),
      vest: colorOf('vest'),
      pants: colorOf('pelvis'),
      revolver: colorOf('revolver-barrel'),
      revolverMetalness: rev && rev.material ? rev.material.metalness : null,
      revolverRoughness: rev && rev.material ? rev.material.roughness : null,
    };
  }

  const state = {
    position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
    velocity: { x: 0, z: 0 },
    speed: 0,
    facing: 0,
    pose: 'idle',
    overridePose: null,
    poseTimer: 0,
    poseDuration: 0,
    moving: false,
    running: false,
    walkPhase: 0,
    aimTarget: null,
    baseY: mesh.position.y,
  };

  function getPartNames() {
    const names = [];
    mesh.traverse((o) => {
      if (o.name) names.push(o.name);
    });
    return names;
  }

  function getPosition() {
    return { x: state.position.x, y: state.position.y, z: state.position.z };
  }

  function setPosition(x, y, z) {
    if (x && typeof x === 'object') {
      const p = x;
      state.position.x = Number(p.x ?? state.position.x);
      state.position.y = Number(p.y ?? state.position.y ?? 0);
      state.position.z = Number(p.z ?? state.position.z);
    } else {
      state.position.x = Number(x ?? state.position.x);
      state.position.y = Number(y ?? state.position.y ?? 0);
      state.position.z = Number(z ?? state.position.z);
    }
    state.velocity.x = 0;
    state.velocity.z = 0;
    state.speed = 0;
    state.baseY = state.position.y;
    mesh.position.set(state.position.x, state.position.y, state.position.z);
    return getPosition();
  }

  function setPose(name) {
    if (!name || name === 'auto' || name === 'idle') {
      state.overridePose = null;
      state.poseTimer = 0;
      state.poseDuration = 0;
      state.pose = 'idle';
      return state.pose;
    }
    state.overridePose = name;
    state.pose = name;
    if (name === 'shoot') {
      state.poseTimer = 0.22;
      state.poseDuration = 0.22;
    } else if (name === 'recoil') {
      state.poseTimer = 0.28;
      state.poseDuration = 0.28;
    } else {
      state.poseTimer = 0;
      state.poseDuration = 0;
    }
    return state.pose;
  }

  function shootPose() {
    return setPose('shoot');
  }

  function recoilPose() {
    return setPose('recoil');
  }

  function holsterPose() {
    return setPose('holster');
  }

  function aimAt(a, b, c) {
    let target;
    if (a && typeof a === 'object') {
      target = { x: Number(a.x ?? 0), y: Number(a.y ?? 0), z: Number(a.z ?? 0) };
    } else {
      target = { x: Number(a ?? 0), y: Number(b ?? 0), z: Number(c ?? 0) };
    }
    state.aimTarget = target;
    state.overridePose = 'aim';
    state.pose = 'aim';
    state.poseTimer = 0;
    state.poseDuration = 0;
    const dx = target.x - state.position.x;
    const dz = target.z - state.position.z;
    if (Math.hypot(dx, dz) > 1e-4) {
      state.facing = wrapAngle(Math.atan2(-dx, -dz));
    }
    return state.pose;
  }

  function resolveCollisions(nx, nz) {
    const r = P.radius;
    // Clamp to town bounds first.
    nx = Math.min(Math.max(nx, bounds.minX + r), bounds.maxX - r);
    nz = Math.min(Math.max(nz, bounds.minZ + r), bounds.maxZ - r);
    for (let iter = 0; iter < 3; iter++) {
      for (const c of colliders) {
        if (!c) continue;
        if (c.maxY <= 0.05 || c.minY >= P.height) continue;
        const cx = Math.min(Math.max(nx, c.minX), c.maxX);
        const cz = Math.min(Math.max(nz, c.minZ), c.maxZ);
        const dx = nx - cx;
        const dz = nz - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          const push = r - d;
          nx += (dx / d) * push;
          nz += (dz / d) * push;
        } else {
          // Center is inside the AABB: push out through the nearest face.
          const left = nx - c.minX;
          const right = c.maxX - nx;
          const back = nz - c.minZ;
          const front = c.maxZ - nz;
          const m = Math.min(left, right, back, front);
          if (m === left) nx = c.minX - r;
          else if (m === right) nx = c.maxX + r;
          else if (m === back) nz = c.minZ - r;
          else nz = c.maxZ + r;
        }
      }
      nx = Math.min(Math.max(nx, bounds.minX + r), bounds.maxX - r);
      nz = Math.min(Math.max(nz, bounds.minZ + r), bounds.maxZ - r);
    }
    return { x: nx, z: nz };
  }

  function applyPose(dt, speed) {
    const moving = speed > 0.15;
    const running = state.running;
    const phase = state.walkPhase;
    const speedFactor = Math.min(1, speed / Math.max(0.001, P.walkSpeed));
    const legAmp = (running ? 0.95 : 0.62) * speedFactor;
    const armAmp = (running ? 0.85 : 0.55) * speedFactor;

    // Defaults: reset limbs, then pose-specific overrides.
    legLeft.rotation.x = moving ? Math.sin(phase) * legAmp : 0;
    legRight.rotation.x = moving ? -Math.sin(phase) * legAmp : 0;
    armLeft.rotation.x = moving ? -Math.sin(phase) * armAmp : 0;
    armRight.rotation.x = moving ? Math.sin(phase) * armAmp : 0;
    armLeft.rotation.z = 0;
    armRight.rotation.z = 0;
    torso.rotation.x = running && moving ? 0.12 : 0;
    head.rotation.x = 0;

    const pose = state.pose;
    const timerFrac = state.poseDuration > 0 ? Math.max(0, state.poseTimer / state.poseDuration) : 0;

    if (pose === 'aim' || pose === 'shoot' || pose === 'recoil') {
      let elevation = 0;
      if (state.aimTarget) {
        const dx = state.aimTarget.x - state.position.x;
        const dz = state.aimTarget.z - state.position.z;
        const dy = state.aimTarget.y - (state.position.y + 1.38);
        const horiz = Math.hypot(dx, dz);
        elevation = Math.atan2(dy, Math.max(horiz, 0.001));
        elevation = Math.min(Math.max(elevation, -0.6), 0.8);
      }
      if (pose === 'shoot') {
        armRight.rotation.x = Math.PI / 2 + elevation + 0.28 * timerFrac;
        armLeft.rotation.x = Math.PI / 2 * 0.7 + elevation * 0.5;
      } else if (pose === 'recoil') {
        armRight.rotation.x = Math.PI / 2 + elevation + 0.5 * timerFrac;
        armLeft.rotation.x = Math.PI / 2 * 0.5;
      } else {
        armRight.rotation.x = Math.PI / 2 + elevation;
        armLeft.rotation.x = Math.PI / 2 * 0.75 + elevation * 0.5;
      }
      armRight.rotation.z = -0.06;
      armLeft.rotation.z = 0.12;
      if (moving) {
        legLeft.rotation.x *= 0.6;
        legRight.rotation.x *= 0.6;
      }
    } else if (pose === 'holster') {
      armRight.rotation.x = 0.12;
      armLeft.rotation.x = 0;
      armRight.rotation.z = -0.12;
    }
  }

  function update(dt, input, cameraYaw) {
    const step = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    if (step <= 0) return getState();

    // Pose timers (shoot/recoil revert to auto when done).
    if (state.poseTimer > 0) {
      state.poseTimer = Math.max(0, state.poseTimer - step);
      if (state.poseTimer === 0) {
        state.overridePose = null;
        state.poseDuration = 0;
      }
    }

    const mv = readMove(input);
    let mx = mv.x;
    let mz = mv.z;
    let len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
      len = 1;
    }
    const hasInput = len > 0.001;

    // Camera-relative basis: at yaw 0 the camera looks down -z, so W moves
    // toward -z and D moves toward +x.
    const yaw = Number.isFinite(cameraYaw) ? cameraYaw : 0;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const dirX = -s * mz + c * mx;
    const dirZ = -c * mz - s * mx;

    const running = hasInput && mv.run;
    const maxSpeed = running ? P.runSpeed : P.walkSpeed;
    const desiredX = dirX * maxSpeed;
    const desiredZ = dirZ * maxSpeed;

    const rate = hasInput ? P.accel : P.damping;
    const k = 1 - Math.exp(-rate * step);
    state.velocity.x += (desiredX - state.velocity.x) * k;
    state.velocity.z += (desiredZ - state.velocity.z) * k;
    if (!hasInput && Math.hypot(state.velocity.x, state.velocity.z) < 0.02) {
      state.velocity.x = 0;
      state.velocity.z = 0;
    }

    const oldX = state.position.x;
    const oldZ = state.position.z;
    let nx = oldX + state.velocity.x * step;
    let nz = oldZ + state.velocity.z * step;
    const resolved = resolveCollisions(nx, nz);
    nx = resolved.x;
    nz = resolved.z;
    state.position.x = nx;
    state.position.z = nz;

    // Actual velocity after collision/bounds clamping keeps speed honest.
    state.velocity.x = (nx - oldX) / step;
    state.velocity.z = (nz - oldZ) / step;
    const speed = Math.hypot(state.velocity.x, state.velocity.z);
    state.speed = speed;
    state.moving = speed > 0.15;
    state.running = running && state.moving;

    // Facing: turn smoothly toward movement (or toward the aim target).
    let targetFacing = null;
    if (state.overridePose === 'aim' && state.aimTarget) {
      const dx = state.aimTarget.x - state.position.x;
      const dz = state.aimTarget.z - state.position.z;
      if (Math.hypot(dx, dz) > 1e-4) targetFacing = Math.atan2(-dx, -dz);
    } else if (hasInput) {
      targetFacing = Math.atan2(-dirX, -dirZ);
    }
    if (targetFacing !== null) {
      const delta = wrapAngle(targetFacing - state.facing);
      const tk = 1 - Math.exp(-P.turnRate * step);
      state.facing = wrapAngle(state.facing + delta * tk);
    }

    // Walk cycle.
    if (state.moving) {
      state.walkPhase += step * speed * 1.9;
    } else {
      // Ease the cycle back toward a neutral stance.
      state.walkPhase += step * 0;
    }

    // Resolve current pose: timed override, persistent override, or movement.
    if (state.overridePose) {
      state.pose = state.overridePose;
    } else if (state.moving) {
      state.pose = state.running ? 'run' : 'walk';
    } else {
      state.pose = 'idle';
    }

    // Apply transforms.
    const bob = state.moving ? Math.abs(Math.sin(state.walkPhase)) * (state.running ? 0.055 : 0.035) : 0;
    mesh.position.set(state.position.x, state.baseY + bob, state.position.z);
    mesh.rotation.y = state.facing;
    applyPose(step, speed);

    return getState();
  }

  function getState() {
    return {
      position: getPosition(),
      speed: state.speed,
      velocity: { x: state.velocity.x, z: state.velocity.z },
      facing: state.facing,
      pose: state.pose,
      moving: state.moving,
      running: state.running,
      walkPhase: state.walkPhase,
      partNames: getPartNames(),
      bounds: { ...bounds },
      radius: P.radius,
      walkSpeed: P.walkSpeed,
      runSpeed: P.runSpeed,
    };
  }

  const player = {
    mesh,
    update,
    getPosition,
    setPosition,
    setPose,
    shootPose,
    holsterPose,
    recoilPose,
    aimAt,
    applyUpgrades,
    getAppearance,
    getState,
    getPartNames,
    get position() {
      return getPosition();
    },
    get speed() {
      return state.speed;
    },
    get facing() {
      return state.facing;
    },
    get pose() {
      return state.pose;
    },
    get partNames() {
      return getPartNames();
    },
    state,
  };

  return player;
}

export default createPlayer;

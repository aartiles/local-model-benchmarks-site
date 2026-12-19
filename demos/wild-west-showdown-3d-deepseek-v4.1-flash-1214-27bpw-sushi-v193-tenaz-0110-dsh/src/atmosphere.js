// Ambient atmosphere: drifting dust, rolling tumbleweeds, chimney smoke,
// swinging signs, distant birds and a shared wind value that drives them.
// Everything is built from cheap primitives / points; no post-processing.

import * as THREE from 'three';

const TAU = Math.PI * 2;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function wrap(value, min, max) {
  const span = max - min;
  if (span <= 0) return value;
  let r = (value - min) % span;
  if (r < 0) r += span;
  return min + r;
}

export function createAtmosphere(scene, world, config) {
  const group = new THREE.Group();
  group.name = 'atmosphere';

  const bounds =
    (world && world.bounds) ||
    (config && config.townBounds) || { minX: -46, maxX: 46, minZ: -46, maxZ: 46 };
  const landmarks = (world && world.landmarks) || {};
  const rng = makeRng(20241216);

  const lmPos = (name, fallback) => {
    const l = landmarks[name];
    return l && l.position ? l.position : fallback;
  };

  // --- Shared wind state -------------------------------------------------
  const wind = {
    direction: new THREE.Vector3(0.82, 0, 0.57).normalize(),
    strength: 0.7,
    gust: 0,
    time: 0,
  };

  // --- Dust --------------------------------------------------------------
  const DUST_COUNT = 280;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustData = [];
  const dustMargin = 4;
  for (let i = 0; i < DUST_COUNT; i++) {
    const x = bounds.minX - dustMargin + rng() * (bounds.maxX - bounds.minX + dustMargin * 2);
    const z = bounds.minZ - dustMargin + rng() * (bounds.maxZ - bounds.minZ + dustMargin * 2);
    const baseY = 0.25 + rng() * 6.5;
    dustPositions[i * 3] = x;
    dustPositions[i * 3 + 1] = baseY;
    dustPositions[i * 3 + 2] = z;
    dustData.push({
      baseY,
      speed: 1.1 + rng() * 2.3,
      bobSpeed: 0.5 + rng() * 1.2,
      phase: rng() * TAU,
    });
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xe8c98a,
    size: 0.24,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.name = 'atmosphere-dust';
  dustPoints.frustumCulled = false;
  group.add(dustPoints);

  // --- Tumbleweeds -------------------------------------------------------
  const TUMBLE_COUNT = 5;
  const tumbleGroup = new THREE.Group();
  tumbleGroup.name = 'atmosphere-tumbleweeds';
  const tumbleGeo = new THREE.IcosahedronGeometry(0.55, 1);
  const tumbleMat = new THREE.MeshStandardMaterial({
    color: 0x8a5a2a,
    roughness: 1,
    metalness: 0,
    wireframe: true,
  });
  const tumbleweeds = [];
  for (let i = 0; i < TUMBLE_COUNT; i++) {
    // Several crossed wireframe shells read as a tangled twig bundle rather
    // than a single wire globe.
    const mesh = new THREE.Group();
    mesh.name = 'tumbleweed-' + i;
    const shells = [
      { s: [1, 0.86, 1], r: [0.4, 0.2, 0.1] },
      { s: [0.82, 1, 0.82], r: [1.1, 0.7, 0.5] },
      { s: [0.92, 0.92, 0.92], r: [0.2, 1.3, 0.9] },
    ];
    for (const sh of shells) {
      const shell = new THREE.Mesh(tumbleGeo, tumbleMat);
      shell.name = 'tumbleweed-shell-' + i;
      shell.scale.set(sh.s[0], sh.s[1], sh.s[2]);
      shell.rotation.set(sh.r[0], sh.r[1], sh.r[2]);
      shell.castShadow = true;
      mesh.add(shell);
    }
    tumbleGroup.add(mesh);
    const dir = new THREE.Vector3(
      wind.direction.x + (rng() - 0.5) * 0.5,
      0,
      wind.direction.z + (rng() - 0.5) * 0.5
    ).normalize();
    const x = bounds.minX + rng() * (bounds.maxX - bounds.minX);
    const z = bounds.minZ + rng() * (bounds.maxZ - bounds.minZ);
    const item = {
      mesh,
      x,
      z,
      dirX: dir.x,
      dirZ: dir.z,
      radius: 0.55,
      speed: 1.8 + rng() * 1.8,
      hopSpeed: 1.8 + rng() * 1.4,
      phase: rng() * TAU,
    };
    mesh.position.set(x, item.radius, z);
    mesh.rotation.set(rng() * TAU, rng() * TAU, rng() * TAU);
    tumbleweeds.push(item);
  }
  group.add(tumbleGroup);

  // --- Chimney smoke -----------------------------------------------------
  const saloonP = lmPos('saloon', { x: -13, z: -10 });
  const sheriffP = lmPos('sheriffOffice', { x: -13, z: 6 });
  const storeP = lmPos('generalStore', { x: -13, z: 20 });
  const bankP = lmPos('bank', { x: 13, z: -10 });
  const stableP = lmPos('stable', { x: 13, z: 10 });
  const cabinPositions =
    landmarks.cabins && Array.isArray(landmarks.cabins.positions)
      ? landmarks.cabins.positions
      : [];

  const chimneyDefs = [
    { x: saloonP.x + 2.0, z: saloonP.z + 3.2, roofY: 6.65 },
    { x: sheriffP.x - 1.6, z: sheriffP.z + 2.4, roofY: 5.65 },
    { x: storeP.x - 1.6, z: storeP.z - 2.6, roofY: 5.35 },
    { x: bankP.x + 1.8, z: bankP.z + 2.8, roofY: 6.35 },
    { x: stableP.x + 2.2, z: stableP.z - 3.4, roofY: 4.95 },
  ];
  for (let i = 0; i < Math.min(2, cabinPositions.length); i++) {
    chimneyDefs.push({
      x: cabinPositions[i].x + 1.4,
      z: cabinPositions[i].z - 1.2,
      roofY: 3.75,
    });
  }

  const smokeGroup = new THREE.Group();
  smokeGroup.name = 'atmosphere-smoke';
  const chimneyMat = new THREE.MeshStandardMaterial({
    color: 0x7a5a4a,
    roughness: 1,
    metalness: 0,
  });
  const chimneyGeo = new THREE.BoxGeometry(0.7, 1.8, 0.7);
  const chimneyCapGeo = new THREE.BoxGeometry(0.92, 0.18, 0.92);
  const puffGeo = new THREE.SphereGeometry(0.32, 10, 8);
  const smokePuffs = [];
  const PUFFS_PER_CHIMNEY = 6;
  chimneyDefs.forEach((c, i) => {
    const chimney = new THREE.Mesh(chimneyGeo, chimneyMat);
    chimney.name = 'chimney-' + i;
    chimney.position.set(c.x, c.roofY + 0.9, c.z);
    chimney.castShadow = true;
    smokeGroup.add(chimney);
    const cap = new THREE.Mesh(chimneyCapGeo, chimneyMat);
    cap.name = 'chimney-cap-' + i;
    cap.position.set(c.x, c.roofY + 1.8, c.z);
    smokeGroup.add(cap);

    const topY = c.roofY + 1.9;
    for (let p = 0; p < PUFFS_PER_CHIMNEY; p++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf2e6d2,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.name = 'smoke-puff-' + i + '-' + p;
      mesh.position.set(c.x, topY, c.z);
      smokeGroup.add(mesh);
      smokePuffs.push({
        mesh,
        baseX: c.x,
        baseZ: c.z,
        baseY: topY,
        phase: (p + rng() * 0.5) / PUFFS_PER_CHIMNEY,
        rate: 0.16 + rng() * 0.06,
        rise: 3.8 + rng() * 1.6,
      });
    }
  });
  group.add(smokeGroup);

  // --- Swinging signs ----------------------------------------------------
  const signDefs = [
    { building: 'saloon', fallback: { x: -13, z: -10 }, dir: 1, offset: 4.5, y: 4.7, len: 3.0 },
    { building: 'sheriffOffice', fallback: { x: -13, z: 6 }, dir: 1, offset: 4.0, y: 4.1, len: 2.4 },
    { building: 'generalStore', fallback: { x: -13, z: 20 }, dir: 1, offset: 4.0, y: 3.9, len: 2.6 },
    { building: 'bank', fallback: { x: 13, z: -10 }, dir: -1, offset: 4.5, y: 4.5, len: 2.8 },
    { building: 'stable', fallback: { x: 13, z: 10 }, dir: -1, offset: 5.0, y: 3.8, len: 3.2 },
  ];
  const signsGroup = new THREE.Group();
  signsGroup.name = 'atmosphere-signs';
  const armMat = new THREE.MeshStandardMaterial({ color: 0x4e2d19, roughness: 0.9 });
  const boardMat = new THREE.MeshStandardMaterial({ color: 0xf4e3c1, roughness: 0.9 });
  // Swinging boards carry a painted gold star emblem; the building sign
  // boards above the porch already spell out each landmark's name.
  function makeSignBoardMaterial() {
    if (typeof document === 'undefined') return boardMat;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    if (!ctx) return boardMat;
    ctx.fillStyle = '#f4e3c1';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#4e2d19';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, canvas.width - 10, canvas.height - 10);
    ctx.fillStyle = '#b8862a';
    ctx.strokeStyle = '#4e2d19';
    ctx.lineWidth = 5;
    ctx.beginPath();
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const r = k % 2 === 0 ? 46 : 20;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 });
  }
  const signPivots = [];
  signDefs.forEach((def, i) => {
    const pos = lmPos(def.building, def.fallback);
    const armStartX = pos.x + def.dir * def.offset;
    const armEndX = armStartX + def.dir * 1.15;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 0.1), armMat);
    arm.name = 'sign-arm-' + i;
    arm.position.set(armStartX + def.dir * 0.575, def.y, pos.z);
    signsGroup.add(arm);

    const pivot = new THREE.Group();
    pivot.name = 'sign-pivot-' + i;
    pivot.position.set(armEndX, def.y, pos.z);
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.0, def.len), makeSignBoardMaterial());
    board.name = 'sign-board-' + i;
    board.position.set(0, -0.55, 0);
    board.castShadow = true;
    pivot.add(board);
    // Two small hanger rods so the board reads as hanging from the arm.
    for (const dz of [-def.len * 0.35, def.len * 0.35]) {
      const rod = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.05), armMat);
      rod.position.set(0, -0.07, dz);
      pivot.add(rod);
    }
    signsGroup.add(pivot);
    signPivots.push({
      pivot,
      phase: rng() * TAU,
      speed: 1.3 + rng() * 0.8,
      amplitude: 0.16 + rng() * 0.1,
    });
  });
  group.add(signsGroup);

  // --- Distant birds -----------------------------------------------------
  const BIRD_COUNT = 9;
  const birdsGroup = new THREE.Group();
  birdsGroup.name = 'atmosphere-birds';
  const birdMat = new THREE.MeshBasicMaterial({
    color: 0x2b2520,
    side: THREE.DoubleSide,
  });
  const wingGeo = new THREE.PlaneGeometry(0.95, 0.3);
  wingGeo.rotateX(-Math.PI / 2);
  const birds = [];
  for (let i = 0; i < BIRD_COUNT; i++) {
    const b = new THREE.Group();
    b.name = 'bird-' + i;
    const wingL = new THREE.Mesh(wingGeo, birdMat);
    wingL.name = 'bird-wing-l-' + i;
    wingL.position.x = -0.47;
    const wingR = new THREE.Mesh(wingGeo, birdMat);
    wingR.name = 'bird-wing-r-' + i;
    wingR.position.x = 0.47;
    b.add(wingL, wingR);
    birdsGroup.add(b);
    birds.push({
      group: b,
      wingL,
      wingR,
      phase: rng() * TAU,
      speed: 0.07 + rng() * 0.05,
      radius: 34 + rng() * 22,
      cx: (rng() - 0.5) * 16,
      cz: (rng() - 0.5) * 16,
      baseY: 20 + rng() * 10,
      flapSpeed: 4.5 + rng() * 2.5,
    });
  }
  group.add(birdsGroup);

  // --- Foliage swaying in the wind --------------------------------------
  const FOLIAGE_COUNT = 16;
  const foliageGroup = new THREE.Group();
  foliageGroup.name = 'atmosphere-foliage';
  const tuftGeo = new THREE.ConeGeometry(0.18, 0.8, 4);
  tuftGeo.translate(0, 0.4, 0);
  const tuftMat = new THREE.MeshStandardMaterial({ color: 0x6b7a3f, roughness: 1 });
  const foliageItems = [];
  for (let i = 0; i < FOLIAGE_COUNT; i++) {
    const mesh = new THREE.Mesh(tuftGeo, tuftMat);
    mesh.name = 'foliage-' + i;
    // Keep tufts off the main street corridor.
    let x = bounds.minX + rng() * (bounds.maxX - bounds.minX);
    if (Math.abs(x) < 7.5) x = x < 0 ? x - 7.5 : x + 7.5;
    const z = bounds.minZ + rng() * (bounds.maxZ - bounds.minZ);
    mesh.position.set(x, 0, z);
    foliageGroup.add(mesh);
    foliageItems.push({
      mesh,
      phase: rng() * TAU,
      speed: 1.6 + rng() * 1.2,
    });
  }
  group.add(foliageGroup);

  if (scene) scene.add(group);

  // --- Update ------------------------------------------------------------
  let time = 0;

  function updateWind(t) {
    wind.time = t;
    wind.gust = 0.5 + 0.5 * Math.sin(t * 0.7) * 0.6 + 0.25 * Math.sin(t * 1.9 + 0.8);
    wind.strength = Math.max(
      0.15,
      0.7 + 0.35 * Math.sin(t * 0.55) + 0.18 * Math.sin(t * 1.7 + 1.2)
    );
  }

  function updateDust(dt) {
    const attr = dustGeo.getAttribute('position');
    const arr = attr.array;
    const minX = bounds.minX - dustMargin;
    const maxX = bounds.maxX + dustMargin;
    const minZ = bounds.minZ - dustMargin;
    const maxZ = bounds.maxZ + dustMargin;
    for (let i = 0; i < DUST_COUNT; i++) {
      const d = dustData[i];
      const speed = d.speed * (0.6 + wind.strength);
      const x = wrap(arr[i * 3] + wind.direction.x * speed * dt * 2.0, minX, maxX);
      const z = wrap(arr[i * 3 + 2] + wind.direction.z * speed * dt * 2.0, minZ, maxZ);
      arr[i * 3] = x;
      arr[i * 3 + 1] = d.baseY + Math.sin(time * d.bobSpeed + d.phase) * 0.35;
      arr[i * 3 + 2] = z;
    }
    attr.needsUpdate = true;
  }

  function updateTumbleweeds(dt) {
    const minX = bounds.minX - 4;
    const maxX = bounds.maxX + 4;
    const minZ = bounds.minZ - 4;
    const maxZ = bounds.maxZ + 4;
    for (const t of tumbleweeds) {
      const speed = t.speed * (0.5 + wind.strength);
      t.x = wrap(t.x + t.dirX * speed * dt, minX, maxX);
      t.z = wrap(t.z + t.dirZ * speed * dt, minZ, maxZ);
      const hop = Math.abs(Math.sin(time * t.hopSpeed + t.phase));
      t.mesh.position.set(t.x, t.radius + hop * 0.55, t.z);
      t.mesh.rotation.x += speed * dt * 1.8;
      t.mesh.rotation.z -= speed * dt * 1.4;
      t.mesh.rotation.y += dt * 0.4;
    }
  }

  function updateSmoke() {
    for (const p of smokePuffs) {
      const life = (((time * p.rate + p.phase) % 1) + 1) % 1;
      const drift = life * 2.2 * (0.4 + wind.strength);
      const x =
        p.baseX +
        wind.direction.x * drift +
        Math.sin(time * 1.3 + p.phase * TAU) * 0.25 * life;
      const z =
        p.baseZ +
        wind.direction.z * drift +
        Math.cos(time * 1.1 + p.phase * TAU) * 0.25 * life;
      const y = p.baseY + life * p.rise;
      p.mesh.position.set(x, y, z);
      const s = 0.35 + life * 1.5;
      p.mesh.scale.setScalar(s);
      p.mesh.rotation.y = time * 0.5 + p.phase * TAU;
      p.mesh.material.opacity = Math.sin(life * Math.PI) * 0.5 * (0.7 + wind.strength * 0.3);
    }
  }

  function updateSigns() {
    for (const s of signPivots) {
      const sway =
        Math.sin(time * s.speed + s.phase) * s.amplitude * (0.55 + wind.strength * 0.6);
      const gust = Math.sin(time * 3.1 + s.phase * 2) * 0.04 * wind.strength;
      s.pivot.rotation.x = sway + gust;
      s.pivot.rotation.z = Math.sin(time * 0.9 + s.phase) * 0.03 * wind.strength;
    }
  }

  function updateBirds() {
    for (const b of birds) {
      const angle = time * b.speed + b.phase;
      const x = Math.cos(angle) * b.radius + b.cx;
      const z = Math.sin(angle) * b.radius + b.cz;
      const y = b.baseY + Math.sin(time * 0.7 + b.phase * 2) * 1.4;
      b.group.position.set(x, y, z);
      b.group.rotation.y = -angle - Math.PI / 2;
      const flap = Math.sin(time * b.flapSpeed + b.phase * 3) * 0.45;
      b.wingL.rotation.z = 0.25 + flap;
      b.wingR.rotation.z = -0.25 - flap;
    }
  }

  function updateFoliage() {
    for (const f of foliageItems) {
      f.mesh.rotation.z =
        Math.sin(time * f.speed + f.phase) * 0.14 * (0.5 + wind.strength);
      f.mesh.rotation.x =
        Math.cos(time * f.speed * 0.7 + f.phase) * 0.08 * wind.strength;
    }
  }

  function update(dt, t) {
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0.016;
    if (Number.isFinite(t)) time = t;
    else time += step;
    updateWind(time);
    updateDust(step);
    updateTumbleweeds(step);
    updateSmoke();
    updateSigns();
    updateBirds();
    updateFoliage();
  }

  // Deterministically step the simulation forward without relying on rAF.
  function advance(seconds = 1, steps = 60) {
    const total = Math.max(0, Number(seconds) || 0);
    const n = Math.max(1, Math.floor(steps));
    const step = total / n;
    for (let i = 0; i < n; i++) update(step);
    return getSnapshot();
  }

  function vec(v) {
    return { x: v.x, y: v.y, z: v.z };
  }

  function getSnapshot() {
    const attr = dustGeo.getAttribute('position');
    const dustSample = [];
    for (let i = 0; i < Math.min(10, DUST_COUNT); i++) {
      dustSample.push({ x: attr.getX(i), y: attr.getY(i), z: attr.getZ(i) });
    }
    return {
      time,
      wind: {
        strength: wind.strength,
        gust: wind.gust,
        direction: vec(wind.direction),
        time: wind.time,
      },
      systems: {
        dust: {
          active: true,
          count: DUST_COUNT,
          sample: dustSample,
        },
        tumbleweeds: {
          active: true,
          count: TUMBLE_COUNT,
          positions: tumbleweeds.map((t) => vec(t.mesh.position)),
          rotations: tumbleweeds.map((t) => ({
            x: t.mesh.rotation.x,
            y: t.mesh.rotation.y,
            z: t.mesh.rotation.z,
          })),
        },
        smoke: {
          active: true,
          count: smokePuffs.length,
          chimneys: chimneyDefs.length,
          positions: smokePuffs.slice(0, 14).map((p) => vec(p.mesh.position)),
          scales: smokePuffs.slice(0, 14).map((p) => p.mesh.scale.x),
        },
        signs: {
          active: true,
          count: signPivots.length,
          angles: signPivots.map((s) => s.pivot.rotation.x),
        },
        birds: {
          active: true,
          count: BIRD_COUNT,
          positions: birds.map((b) => vec(b.group.position)),
        },
        wind: {
          active: true,
          strength: wind.strength,
          gust: wind.gust,
          direction: vec(wind.direction),
          foliage: foliageItems.length,
          foliageAngles: foliageItems.map((f) => f.mesh.rotation.z),
        },
      },
    };
  }

  const systems = {
    dust: {
      active: true,
      count: DUST_COUNT,
      points: dustPoints,
      positions: dustPositions,
    },
    tumbleweeds: {
      active: true,
      count: TUMBLE_COUNT,
      items: tumbleweeds,
    },
    smoke: {
      active: true,
      count: smokePuffs.length,
      chimneys: chimneyDefs.length,
      puffs: smokePuffs,
    },
    signs: {
      active: true,
      count: signPivots.length,
      pivots: signPivots,
    },
    birds: {
      active: true,
      count: BIRD_COUNT,
      birds,
    },
    wind: {
      active: true,
      direction: wind.direction,
      get strength() {
        return wind.strength;
      },
      get gust() {
        return wind.gust;
      },
      foliage: foliageItems,
    },
  };

  // Initialise transforms so the first rendered frame is already populated.
  update(0);

  return {
    group,
    systems,
    wind,
    update,
    advance,
    getSnapshot,
    get time() {
      return time;
    },
  };
}

export default createAtmosphere;

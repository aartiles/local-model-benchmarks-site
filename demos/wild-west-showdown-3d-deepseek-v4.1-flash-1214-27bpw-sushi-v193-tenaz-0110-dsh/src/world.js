// Western town world builder. Builds the intentionally composed desert town
// from primitives (no external assets) and exposes landmarks, colliders,
// bounds, spawn and duel positions for gameplay and checks.

import * as THREE from 'three';

function vec(x, y, z) {
  return { x, y, z };
}

export function buildWorld(scene, config) {
  const colors = config.colors;
  const bounds = { ...config.townBounds };

  const group = new THREE.Group();
  group.name = 'world';

  // Shared materials (warm western palette).
  const mats = {
    ground: new THREE.MeshStandardMaterial({ color: colors.ground, roughness: 0.96, metalness: 0 }),
    groundDark: new THREE.MeshStandardMaterial({ color: colors.groundDark, roughness: 0.95, metalness: 0 }),
    sand: new THREE.MeshStandardMaterial({ color: colors.sand, roughness: 0.92, metalness: 0 }),
    wood: new THREE.MeshStandardMaterial({ color: colors.wood, roughness: 0.85, metalness: 0 }),
    woodDark: new THREE.MeshStandardMaterial({ color: colors.woodDark, roughness: 0.9, metalness: 0 }),
    woodLight: new THREE.MeshStandardMaterial({ color: colors.woodLight, roughness: 0.85, metalness: 0 }),
    roof: new THREE.MeshStandardMaterial({ color: colors.roof, roughness: 0.85, metalness: 0 }),
    stone: new THREE.MeshStandardMaterial({ color: colors.stone, roughness: 0.92, metalness: 0 }),
    metal: new THREE.MeshStandardMaterial({ color: colors.metal, roughness: 0.6, metalness: 0.4 }),
    gold: new THREE.MeshStandardMaterial({ color: colors.gold, roughness: 0.5, metalness: 0.3 }),
    parchment: new THREE.MeshStandardMaterial({ color: colors.parchment, roughness: 0.9, metalness: 0 }),
    cactus: new THREE.MeshStandardMaterial({ color: colors.cactus, roughness: 0.9, metalness: 0 }),
    mesa: new THREE.MeshStandardMaterial({ color: colors.mesa, roughness: 0.95, metalness: 0 }),
    clothRed: new THREE.MeshStandardMaterial({ color: colors.clothRed, roughness: 0.85, metalness: 0 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x6a8a9a, roughness: 0.4, metalness: 0.1 }),
  };

  // Shared geometries.
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 12);
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);

  // Painted sign boards so each building reads by name from the street.
  function makeSignMaterial(label) {
    if (typeof document === 'undefined') return mats.parchment;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return mats.parchment;
    ctx.fillStyle = '#f4e3c1';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#4e2d19';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    const maxWidth = canvas.width - 56;
    let fontSize = 64;
    ctx.font = 'bold ' + fontSize + 'px Georgia, serif';
    let textWidth = ctx.measureText(label).width;
    while (textWidth > maxWidth && fontSize > 20) {
      fontSize -= 2;
      ctx.font = 'bold ' + fontSize + 'px Georgia, serif';
      textWidth = ctx.measureText(label).width;
    }
    ctx.fillStyle = '#3a2414';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 2);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 });
  }

  function addBox(parent, name, w, h, d, x, y, z, mat, opts = {}) {
    const mesh = new THREE.Mesh(boxGeo, mat);
    mesh.name = name;
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts.castShadow !== false;
    mesh.receiveShadow = opts.receiveShadow !== false;
    if (opts.rotationY) mesh.rotation.y = opts.rotationY;
    parent.add(mesh);
    return mesh;
  }

  function addCylinder(parent, name, radius, height, x, y, z, mat, opts = {}) {
    const mesh = new THREE.Mesh(cylGeo, mat);
    mesh.name = name;
    mesh.scale.set(radius, height, radius);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts.castShadow !== false;
    mesh.receiveShadow = opts.receiveShadow !== false;
    parent.add(mesh);
    return mesh;
  }

  const colliders = [];
  function addCollider(tag, minX, maxX, minY, maxY, minZ, maxZ) {
    colliders.push({ tag, minX, maxX, minY, maxY, minZ, maxZ });
  }

  // --- Ground and main street -------------------------------------------
  const groundWidth = 320;
  const groundDepth = 320;
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(groundWidth, groundDepth), mats.ground);
  groundMesh.name = 'ground';
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  group.add(groundMesh);

  const streetWidth = 12;
  const streetLength = 80;
  const street = new THREE.Mesh(new THREE.PlaneGeometry(streetWidth, streetLength), mats.sand);
  street.name = 'main-street';
  street.rotation.x = -Math.PI / 2;
  street.position.set(0, 0.02, 0);
  street.receiveShadow = true;
  group.add(street);

  // Street edge boards / wheel ruts for visual detail.
  for (const side of [-1, 1]) {
    addBox(group, 'street-edge-' + side, 0.25, 0.12, streetLength, side * (streetWidth / 2 - 0.2), 0.06, 0, mats.woodDark);
    addBox(group, 'street-rut-' + side, 0.18, 0.04, streetLength - 6, side * 1.7, 0.04, 0, mats.groundDark, { castShadow: false });
  }

  const landmarks = {};

  landmarks.mainStreet = {
    name: 'mainStreet',
    label: 'Main Street',
    position: vec(0, 0, 0),
    axis: 'z',
    size: { length: streetLength, width: streetWidth },
    count: 1,
    positions: [vec(0, 0, 0)],
  };

  // --- Building helper ---------------------------------------------------
  function buildBuilding(def) {
    const { name, label, x, z, w, h, d, bodyMat, roofMat, front } = def;
    const b = new THREE.Group();
    b.name = name + '-building';
    group.add(b);

    addBox(b, name + '-body', w, h, d, x, h / 2, z, bodyMat);

    // False-front parapet on the street-facing side.
    const frontX = x + (front === 'east' ? w / 2 : -w / 2);
    addBox(b, name + '-false-front', 0.35, 1.5, d + 0.6, frontX, h + 0.55, z, mats.woodDark);

    // Roof slab.
    addBox(b, name + '-roof', w + 0.5, 0.3, d + 0.5, x, h + 0.15, z, roofMat);

    // Porch awning toward the street.
    const dir = front === 'east' ? 1 : -1;
    addBox(b, name + '-awning', 2.4, 0.2, d + 0.8, x + dir * (w / 2 + 1.0), 3.1, z, mats.roof);

    // Porch posts.
    for (const pz of [z - d / 2 + 0.4, z + d / 2 - 0.4]) {
      addCylinder(b, name + '-porch-post', 0.12, 3.1, x + dir * (w / 2 + 2.0), 1.55, pz, mats.woodDark);
    }

    // Door and windows on the street face.
    addBox(b, name + '-door', 0.18, 2.3, 1.4, frontX + dir * 0.22, 1.15, z, mats.woodDark);
    for (const wz of [z - d * 0.28, z + d * 0.28]) {
      addBox(b, name + '-window', 0.14, 1.2, 1.3, frontX + dir * 0.22, 2.0, wz, mats.glass, { castShadow: false });
    }

    // Sign board above the porch, painted with the building name.
    addBox(b, name + '-sign', 0.18, 0.9, Math.min(d * 0.55, 4), frontX + dir * 0.45, 3.9, z, makeSignMaterial(label));

    addCollider(name, x - w / 2, x + w / 2, 0, h, z - d / 2, z + d / 2);
    return b;
  }

  const buildingDefs = [
    { name: 'sheriffOffice', label: "Sheriff's Office", x: -13, z: 6, w: 8, h: 5.5, d: 9, bodyMat: mats.woodLight, roofMat: mats.roof, front: 'east' },
    { name: 'generalStore', label: 'General Store', x: -13, z: 20, w: 8, h: 5.2, d: 10, bodyMat: mats.wood, roofMat: mats.roof, front: 'east' },
    { name: 'bank', label: 'Bank', x: 13, z: -10, w: 9, h: 6.2, d: 11, bodyMat: mats.stone, roofMat: mats.roof, front: 'west' },
    { name: 'stable', label: 'Stable', x: 13, z: 10, w: 10, h: 4.8, d: 14, bodyMat: mats.woodDark, roofMat: mats.wood, front: 'west' },
  ];

  for (const def of buildingDefs) {
    buildBuilding(def);
    landmarks[def.name] = {
      name: def.name,
      label: def.label,
      position: vec(def.x, 0, def.z),
      count: 1,
      positions: [vec(def.x, 0, def.z)],
    };
  }

  // --- Saloon (enterable) ------------------------------------------------
  const saloonX = -13;
  const saloonZ = -10;
  const saloonW = 9;
  const saloonD = 12;
  const saloonH = 6.5;
  const saloonMinX = saloonX - saloonW / 2;
  const saloonMaxX = saloonX + saloonW / 2;
  const saloonMinZ = saloonZ - saloonD / 2;
  const saloonMaxZ = saloonZ + saloonD / 2;
  const entranceZ = saloonZ;
  const doorHalf = 1.2;
  const wallT = 0.3;

  const saloon = new THREE.Group();
  saloon.name = 'saloon-building';
  group.add(saloon);

  // Floor and roof.
  addBox(saloon, 'saloon-floor', saloonW, 0.2, saloonD, saloonX, 0.1, saloonZ, mats.woodLight);
  addBox(saloon, 'saloon-roof', saloonW + 0.6, 0.3, saloonD + 0.6, saloonX, saloonH + 0.15, saloonZ, mats.roof);

  // Back (west) wall.
  addBox(saloon, 'saloon-wall-back', wallT, saloonH, saloonD, saloonMinX + wallT / 2, saloonH / 2, saloonZ, mats.wood);
  addCollider('saloon-wall-back', saloonMinX, saloonMinX + wallT, 0, saloonH, saloonMinZ, saloonMaxZ);

  // North and south walls.
  addBox(saloon, 'saloon-wall-north', saloonW, saloonH, wallT, saloonX, saloonH / 2, saloonMinZ + wallT / 2, mats.wood);
  addCollider('saloon-wall-north', saloonMinX, saloonMaxX, 0, saloonH, saloonMinZ, saloonMinZ + wallT);
  addBox(saloon, 'saloon-wall-south', saloonW, saloonH, wallT, saloonX, saloonH / 2, saloonMaxZ - wallT / 2, mats.wood);
  addCollider('saloon-wall-south', saloonMinX, saloonMaxX, 0, saloonH, saloonMaxZ - wallT, saloonMaxZ);

  // Front (east) wall split around the doorway gap.
  const frontX = saloonMaxX - wallT / 2;
  const frontNorthLen = entranceZ - doorHalf - saloonMinZ;
  const frontSouthLen = saloonMaxZ - (entranceZ + doorHalf);
  addBox(saloon, 'saloon-wall-front-north', wallT, saloonH, frontNorthLen, frontX, saloonH / 2, saloonMinZ + frontNorthLen / 2, mats.wood);
  addCollider('saloon-wall-front-north', saloonMaxX - wallT, saloonMaxX, 0, saloonH, saloonMinZ, entranceZ - doorHalf);
  addBox(saloon, 'saloon-wall-front-south', wallT, saloonH, frontSouthLen, frontX, saloonH / 2, entranceZ + doorHalf + frontSouthLen / 2, mats.wood);
  addCollider('saloon-wall-front-south', saloonMaxX - wallT, saloonMaxX, 0, saloonH, entranceZ + doorHalf, saloonMaxZ);

  // False front, awning, porch posts, sign.
  addBox(saloon, 'saloon-false-front', 0.4, 2.0, saloonD + 0.8, saloonMaxX + 0.1, saloonH + 0.7, saloonZ, mats.woodDark);
  addBox(saloon, 'saloon-awning', 2.6, 0.22, saloonD + 1.0, saloonMaxX + 1.2, 3.3, saloonZ, mats.roof);
  for (const pz of [saloonMinZ + 0.5, saloonMaxZ - 0.5]) {
    addCylinder(saloon, 'saloon-porch-post', 0.14, 3.3, saloonMaxX + 2.2, 1.65, pz, mats.woodDark);
  }
  addBox(saloon, 'saloon-sign', 0.2, 1.1, 5.0, saloonMaxX + 0.55, 4.4, saloonZ, makeSignMaterial('SALOON'));

  // Interior bounds (inside the walls).
  const interiorBounds = {
    minX: saloonMinX + wallT + 0.1,
    maxX: saloonMaxX - wallT - 0.1,
    minZ: saloonMinZ + wallT + 0.1,
    maxZ: saloonMaxZ - wallT - 0.1,
  };
  const interiorCenter = vec(saloonX, 0, saloonZ);
  const entrance = vec(saloonMaxX, 0, entranceZ);

  // Bar along the back wall.
  const barPos = vec(saloonMinX + 2.0, 0, saloonZ);
  addBox(saloon, 'saloon-bar', 1.4, 1.2, 6.0, barPos.x, 0.6, barPos.z, mats.woodDark);
  addBox(saloon, 'saloon-bar-top', 1.7, 0.15, 6.4, barPos.x, 1.25, barPos.z, mats.woodLight);
  addBox(saloon, 'saloon-back-shelf', 0.5, 2.4, 5.0, saloonMinX + 0.7, 1.4, saloonZ, mats.wood);
  addCollider('saloon-bar', barPos.x - 0.85, barPos.x + 0.85, 0, 1.4, barPos.z - 3.2, barPos.z + 3.2);

  // Tables.
  const tablePositions = [vec(saloonX + 1.2, 0, saloonZ + 3.6), vec(saloonX + 1.2, 0, saloonZ - 3.6)];
  tablePositions.forEach((tp, i) => {
    const top = addBox(saloon, 'saloon-table-' + (i + 1), 1.6, 0.16, 1.6, tp.x, 0.85, tp.z, mats.woodLight);
    top.userData.table = true;
    addCylinder(saloon, 'saloon-table-leg-' + (i + 1), 0.12, 0.85, tp.x, 0.42, tp.z, mats.woodDark);
    for (const [dx, dz] of [[-1.1, 0], [1.1, 0], [0, -1.1], [0, 1.1]]) {
      addBox(saloon, 'saloon-chair-' + (i + 1), 0.55, 0.55, 0.55, tp.x + dx, 0.28, tp.z + dz, mats.woodDark);
    }
  });

  // Piano in the corner.
  const pianoPos = vec(saloonMinX + 2.0, 0, saloonMaxZ - 2.4);
  const piano = addBox(saloon, 'saloon-piano', 1.6, 1.7, 1.1, pianoPos.x, 0.85, pianoPos.z, mats.woodDark);
  piano.userData.piano = true;
  addBox(saloon, 'saloon-piano-keys', 1.2, 0.12, 0.35, pianoPos.x, 1.05, pianoPos.z - 0.7, mats.parchment);

  // Swinging doors at the entrance gap.
  const swingingDoors = [];
  const doorHinges = [
    vec(saloonMaxX, 0, entranceZ - doorHalf),
    vec(saloonMaxX, 0, entranceZ + doorHalf),
  ];
  doorHinges.forEach((hinge, i) => {
    const dir = i === 0 ? 1 : -1;
    const door = addBox(
      saloon,
      'saloon-swinging-door-' + (i + 1),
      0.14,
      2.2,
      doorHalf - 0.05,
      hinge.x,
      1.15,
      hinge.z + dir * ((doorHalf - 0.05) / 2),
      mats.woodLight
    );
    door.userData.hinge = hinge;
    swingingDoors.push({ hinge, mesh: door });
  });

  landmarks.saloon = {
    name: 'saloon',
    label: 'Saloon',
    position: vec(saloonX, 0, saloonZ),
    count: 1,
    positions: [vec(saloonX, 0, saloonZ)],
  };

  const saloonInterior = {
    center: interiorCenter,
    entrance,
    bounds: interiorBounds,
    bar: { position: barPos },
    tables: tablePositions,
    piano: { position: pianoPos },
    swingingDoors,
  };

  // --- Water tower -------------------------------------------------------
  const wtX = 20;
  const wtZ = -30;
  const wt = new THREE.Group();
  wt.name = 'water-tower';
  group.add(wt);
  for (const [dx, dz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) {
    addBox(wt, 'water-tower-leg', 0.3, 7, 0.3, wtX + dx, 3.5, wtZ + dz, mats.woodDark);
  }
  addCylinder(wt, 'water-tower-tank', 2.6, 3.6, wtX, 8.8, wtZ, mats.wood);
  const coneGeo = new THREE.ConeGeometry(2.9, 1.6, 12);
  const wtRoof = new THREE.Mesh(coneGeo, mats.roof);
  wtRoof.name = 'water-tower-roof';
  wtRoof.position.set(wtX, 11.4, wtZ);
  wtRoof.castShadow = true;
  wt.add(wtRoof);
  addBox(wt, 'water-tower-base', 4.4, 0.3, 4.4, wtX, 0.15, wtZ, mats.woodDark);
  addCollider('water-tower', wtX - 2.2, wtX + 2.2, 0, 10, wtZ - 2.2, wtZ + 2.2);
  landmarks.waterTower = {
    name: 'waterTower',
    label: 'Water Tower',
    position: vec(wtX, 0, wtZ),
    count: 1,
    positions: [vec(wtX, 0, wtZ)],
  };

  // --- Cabins ------------------------------------------------------------
  const cabinDefs = [
    { x: -32, z: -30, w: 6, h: 3.6, d: 6 },
    { x: 32, z: 30, w: 6, h: 3.6, d: 6 },
    { x: -32, z: 30, w: 5.5, h: 3.4, d: 5.5 },
    { x: 32, z: -30, w: 5.5, h: 3.4, d: 5.5 },
  ];
  const cabinPositions = [];
  cabinDefs.forEach((c, i) => {
    addBox(group, 'cabin-body-' + i, c.w, c.h, c.d, c.x, c.h / 2, c.z, mats.woodLight);
    addBox(group, 'cabin-roof-' + i, c.w + 0.8, 0.25, c.d + 0.8, c.x, c.h + 0.12, c.z, mats.roof);
    addBox(group, 'cabin-door-' + i, 0.15, 2.0, 1.0, c.x + (c.x < 0 ? c.w / 2 + 0.08 : -c.w / 2 - 0.08), 1.0, c.z, mats.woodDark);
    addCollider('cabin-' + i, c.x - c.w / 2, c.x + c.w / 2, 0, c.h, c.z - c.d / 2, c.z + c.d / 2);
    cabinPositions.push(vec(c.x, 0, c.z));
  });
  landmarks.cabins = {
    name: 'cabins',
    label: 'Cabins',
    position: cabinPositions[0],
    count: cabinPositions.length,
    positions: cabinPositions,
  };

  // --- Fences ------------------------------------------------------------
  const fencePositions = [];
  const fenceDefs = [
    { x: -26, z: -38, len: 10, axis: 'x' },
    { x: 26, z: -38, len: 10, axis: 'x' },
    { x: -26, z: 38, len: 10, axis: 'x' },
    { x: 26, z: 38, len: 10, axis: 'x' },
    { x: -38, z: -18, len: 9, axis: 'z' },
    { x: -38, z: 18, len: 9, axis: 'z' },
    { x: 38, z: -18, len: 9, axis: 'z' },
    { x: 38, z: 18, len: 9, axis: 'z' },
  ];
  fenceDefs.forEach((f, i) => {
    const fg = new THREE.Group();
    fg.name = 'fence-' + i;
    group.add(fg);
    const w = f.axis === 'x' ? f.len : 0.18;
    const d = f.axis === 'z' ? f.len : 0.18;
    addBox(fg, 'fence-rail-' + i, w, 0.18, d, f.x, 0.9, f.z, mats.wood);
    addBox(fg, 'fence-rail-low-' + i, w, 0.18, d, f.x, 0.45, f.z, mats.wood);
    const posts = Math.max(2, Math.round(f.len / 2.5) + 1);
    for (let p = 0; p < posts; p++) {
      const t = posts === 1 ? 0 : (p / (posts - 1) - 0.5) * f.len;
      const px = f.axis === 'x' ? f.x + t : f.x;
      const pz = f.axis === 'z' ? f.z + t : f.z;
      addBox(fg, 'fence-post-' + i, 0.22, 1.3, 0.22, px, 0.65, pz, mats.woodDark);
    }
    fencePositions.push(vec(f.x, 0, f.z));
  });
  landmarks.fences = {
    name: 'fences',
    label: 'Wooden Fences',
    position: fencePositions[0],
    count: fencePositions.length,
    positions: fencePositions,
  };

  // --- Barrels -----------------------------------------------------------
  const barrelPositions = [];
  const barrelDefs = [
    [-7.6, -18], [-7.6, 2], [-7.6, 14], [-7.6, 28],
    [7.6, -18], [7.6, 2], [7.6, 14], [7.6, 28],
  ];
  barrelDefs.forEach(([bx, bz], i) => {
    addCylinder(group, 'barrel-' + i, 0.5, 1.15, bx, 0.58, bz, mats.wood);
    addCylinder(group, 'barrel-band-' + i, 0.53, 0.12, bx, 0.35, bz, mats.metal);
    addCylinder(group, 'barrel-band-top-' + i, 0.53, 0.12, bx, 0.85, bz, mats.metal);
    addCollider('barrel-' + i, bx - 0.5, bx + 0.5, 0, 1.15, bz - 0.5, bz + 0.5);
    barrelPositions.push(vec(bx, 0, bz));
  });
  landmarks.barrels = {
    name: 'barrels',
    label: 'Barrels',
    position: barrelPositions[0],
    count: barrelPositions.length,
    positions: barrelPositions,
  };

  // --- Crates ------------------------------------------------------------
  const cratePositions = [];
  const crateDefs = [
    [-7.4, -24], [-8.2, -25], [-7.4, 8], [-8.2, 9],
    [7.4, -24], [8.2, -25], [7.4, 8], [8.2, 9],
  ];
  crateDefs.forEach(([cx, cz], i) => {
    addBox(group, 'crate-' + i, 1.0, 1.0, 1.0, cx, 0.5, cz, mats.woodLight);
    addBox(group, 'crate-lid-' + i, 1.06, 0.1, 1.06, cx, 1.02, cz, mats.woodDark);
    addCollider('crate-' + i, cx - 0.5, cx + 0.5, 0, 1.0, cz - 0.5, cz + 0.5);
    cratePositions.push(vec(cx, 0, cz));
  });
  landmarks.crates = {
    name: 'crates',
    label: 'Crates',
    position: cratePositions[0],
    count: cratePositions.length,
    positions: cratePositions,
  };

  // --- Hitching posts ----------------------------------------------------
  const hitchingPositions = [];
  const hitchDefs = [
    [-5.2, -22], [-5.2, -2], [-5.2, 16],
    [5.2, -22], [5.2, -2], [5.2, 16],
  ];
  hitchDefs.forEach(([hx, hz], i) => {
    addBox(group, 'hitching-post-' + i, 0.22, 1.5, 0.22, hx, 0.75, hz - 1.0, mats.woodDark);
    addBox(group, 'hitching-post-b-' + i, 0.22, 1.5, 0.22, hx, 0.75, hz + 1.0, mats.woodDark);
    addBox(group, 'hitching-rail-' + i, 0.16, 0.16, 2.2, hx, 1.25, hz, mats.wood);
    hitchingPositions.push(vec(hx, 0, hz));
  });
  landmarks.hitchingPosts = {
    name: 'hitchingPosts',
    label: 'Hitching Posts',
    position: hitchingPositions[0],
    count: hitchingPositions.length,
    positions: hitchingPositions,
  };

  // --- Rocks -------------------------------------------------------------
  let seed = 4242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const rockPositions = [];
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2 + rand() * 0.3;
    const radius = 24 + rand() * 12;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const s = 0.8 + rand() * 1.4;
    const rock = new THREE.Mesh(rockGeo, mats.mesa);
    rock.name = 'rock-' + i;
    rock.scale.set(s, s * 0.8, s);
    rock.position.set(x, s * 0.4, z);
    rock.rotation.set(rand() * 2, rand() * 2, rand() * 2);
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
    rockPositions.push(vec(x, 0, z));
  }
  landmarks.rocks = {
    name: 'rocks',
    label: 'Desert Rocks',
    position: rockPositions[0],
    count: rockPositions.length,
    positions: rockPositions,
  };

  // --- Cactus ------------------------------------------------------------
  const cactusPositions = [];
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2 + 0.4 + rand() * 0.2;
    const radius = 20 + rand() * 14;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const h = 2.2 + rand() * 1.6;
    addBox(group, 'cactus-trunk-' + i, 0.55, h, 0.55, x, h / 2, z, mats.cactus);
    addBox(group, 'cactus-arm-' + i, 0.4, 0.4, 1.1, x + 0.5, h * 0.62, z, mats.cactus);
    addBox(group, 'cactus-arm-up-' + i, 0.4, 0.9, 0.4, x + 1.0, h * 0.62 + 0.35, z, mats.cactus);
    cactusPositions.push(vec(x, 0, z));
  }
  landmarks.cactus = {
    name: 'cactus',
    label: 'Cactus',
    position: cactusPositions[0],
    count: cactusPositions.length,
    positions: cactusPositions,
  };

  // --- Distant mesas / mountains ----------------------------------------
  const mesaDefs = [
    { x: -80, z: -90, w: 36, h: 18, d: 24 },
    { x: 70, z: -100, w: 44, h: 22, d: 28 },
    { x: 0, z: -120, w: 58, h: 15, d: 26 },
    { x: 90, z: 60, w: 38, h: 16, d: 24 },
    { x: -95, z: 50, w: 40, h: 19, d: 26 },
  ];
  const mesaPositions = [];
  mesaDefs.forEach((m, i) => {
    addBox(group, 'mesa-' + i, m.w, m.h, m.d, m.x, m.h / 2 - 1, m.z, mats.mesa, { castShadow: false });
    addBox(group, 'mesa-top-' + i, m.w * 0.72, m.h * 0.35, m.d * 0.72, m.x, m.h - 0.5, m.z, mats.mesa, { castShadow: false });
    mesaPositions.push(vec(m.x, 0, m.z));
  });
  landmarks.mesas = {
    name: 'mesas',
    label: 'Distant Mesas',
    position: mesaPositions[0],
    count: mesaPositions.length,
    positions: mesaPositions,
  };

  // --- Spawn and duel positions -----------------------------------------
  const spawn = vec(0, 0, 26);

  const duelPositions = {};
  (config.opponents || []).forEach((def, i) => {
    const id = def.id;
    if (def.isBoss && def.position) {
      // The final gunslinger duels inside his own arena at the south end of
      // main street instead of the generic street spots.
      const bx = Number(def.position.x) || 0;
      const bz = Number(def.position.z) || 0;
      duelPositions[id] = {
        player: vec(bx, 0, bz + 4.5),
        opponent: vec(bx, 0, bz),
      };
      return;
    }
    const pz = 22 - i * 6;
    duelPositions[id] = {
      player: vec(0, 0, pz),
      opponent: vec(0, 0, pz - 4),
    };
  });

  function getDuelPositions(id) {
    const d = duelPositions[id];
    return d ? { player: { ...d.player }, opponent: { ...d.opponent } } : null;
  }

  function getSaloonInterior() {
    return saloonInterior;
  }

  scene.add(group);

  return {
    group,
    colliders,
    landmarks,
    bounds,
    spawn,
    ground: { width: groundWidth, depth: groundDepth, mesh: groundMesh },
    getDuelPositions,
    getSaloonInterior,
  };
}

export default buildWorld;

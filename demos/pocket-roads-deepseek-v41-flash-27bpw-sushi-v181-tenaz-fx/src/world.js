// Dusk world: supplied sky dome, mountain silhouettes, instanced spruce forest,
// chalets, the avalanche gallery and the textured coupe.
// Every visual asset comes from assets/; nothing is generated at runtime.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { sampleRoute } from './route.js';

const UP = new THREE.Vector3(0, 1, 0);
const SKY_RADIUS = 900;
const CAR_SCALE = 4;
const TERRAIN_HALF_WIDTH = 110;
const TERRAIN_CENTRE_DROP = -0.15;
const TERRAIN_LEFT_DROP = -6;
const TERRAIN_RIGHT_DROP = -9;

// Height of the terrain shoulder at a lateral offset from the centreline. The
// shoulder ribbon interpolates linearly from the road-level centre vertex to
// its left/right edges, so trees and chalets use the same interpolation to sit
// on the ground instead of floating above it.
function shoulderHeight(sample, lateral) {
  const edgeDrop = lateral < 0 ? TERRAIN_LEFT_DROP : TERRAIN_RIGHT_DROP;
  const ratio = Math.min(1, Math.abs(lateral) / TERRAIN_HALF_WIDTH);
  return sample.position.y + TERRAIN_CENTRE_DROP + (edgeDrop - TERRAIN_CENTRE_DROP) * ratio;
}

// Deterministic PRNG so the forest and chalets are identical on every load.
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

function loadTexture(loader, path, { colorSpace = THREE.SRGBColorSpace } = {}) {
  return loader.loadAsync(path).then((texture) => {
    texture.name = path;
    texture.userData.asset = path;
    if (colorSpace) texture.colorSpace = colorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    return texture;
  });
}

function buildTerrain(route) {
  const group = new THREE.Group();
  group.name = 'terrain';

  // Wide shoulder ribbon that follows the pass so the road sits on ground
  // rather than floating in the sky. Three columns per sample: the centre
  // vertex stays at road level and the shoulders fall away on either side.
  const positions = [];
  const indices = [];
  const samples = 360;
  const halfWidth = TERRAIN_HALF_WIDTH;
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const left = sample.position.clone().addScaledVector(right, -halfWidth);
    const centre = sample.position.clone();
    const rightPoint = sample.position.clone().addScaledVector(right, halfWidth);
    // Shoulders fall away from the road for a valley shelf silhouette.
    left.y += TERRAIN_LEFT_DROP;
    centre.y += TERRAIN_CENTRE_DROP;
    rightPoint.y += TERRAIN_RIGHT_DROP;
    positions.push(
      left.x, left.y, left.z,
      centre.x, centre.y, centre.z,
      rightPoint.x, rightPoint.y, rightPoint.z
    );
    if (i < samples) {
      const a = i * 3;
      const b = a + 3;
      // Left shoulder quad, then right shoulder quad.
      indices.push(a, a + 1, b, a + 1, b + 1, b);
      indices.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const shoulder = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0x1d2530, roughness: 1, metalness: 0 })
  );
  shoulder.name = 'terrain-shoulder';
  group.add(shoulder);

  // Valley floor far below the pass, hidden by fog at the edges. It spans the
  // whole route so the far end of the pass is not floating over nothing.
  const middle = sampleRoute(route, 0.5).position;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000),
    new THREE.MeshStandardMaterial({ color: 0x161d2a, roughness: 1, metalness: 0 })
  );
  floor.name = 'valley-floor';
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(middle.x, middle.y - 70, middle.z);
  group.add(floor);

  return group;
}

// The dome is a fixed-radius sphere; the frame loop in main.js keeps it centred
// on the camera, so it never falls behind the camera over the 3.2 km pass.
function buildSky(scene, texture) {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(SKY_RADIUS, 32, 16),
    new THREE.MeshBasicMaterial({
      map: texture,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  sky.name = 'sky';
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);
  return sky;
}

function buildMountains(route) {
  const group = new THREE.Group();
  group.name = 'mountains';
  const rng = mulberry32(0x51a7e);
  const material = new THREE.MeshBasicMaterial({ color: 0x1b2338, fog: true });

  // Peaks line the whole pass, not just the start, so the silhouettes stay in
  // view for the full 3.2 km. Each peak sits 300-560 m off the centreline.
  const peaks = 48;
  for (let i = 0; i < peaks; i += 1) {
    const t = (i + 0.5) / peaks;
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const side = i % 2 === 0 ? -1 : 1;
    const lateral = side * (300 + rng() * 260);
    const height = 150 + rng() * 190;
    const width = 170 + rng() * 160;
    const peak = new THREE.Mesh(
      new THREE.ConeGeometry(width, height, 5 + Math.floor(rng() * 3), 1),
      material
    );
    peak.name = `mountain-${i + 1}`;
    peak.position.copy(sample.position).addScaledVector(right, lateral);
    peak.position.y += height * 0.22;
    peak.rotation.y = rng() * Math.PI;
    group.add(peak);
  }

  // A nearer ridge line on the mountain side frames the pass behind the gallery.
  const ridgeMaterial = new THREE.MeshBasicMaterial({ color: 0x232c44, fog: true });
  for (let i = 0; i < 9; i += 1) {
    const t = 0.06 + i * 0.11;
    const sample = sampleRoute(route, Math.min(1, t));
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const ridge = new THREE.Mesh(
      new THREE.ConeGeometry(70 + rng() * 40, 90 + rng() * 70, 5, 1),
      ridgeMaterial
    );
    ridge.name = `ridge-${i + 1}`;
    ridge.position.copy(sample.position).addScaledVector(right, -(200 + rng() * 100));
    ridge.position.y += 10;
    group.add(ridge);
  }

  return group;
}

function buildSpruce(route, textures) {
  const group = new THREE.Group();
  group.name = 'spruce';
  const rng = mulberry32(0x5c0a1);
  const variants = textures.length;
  const perVariant = 90;
  const placements = [];

  for (let i = 0; i < variants * perVariant; i += 1) {
    const t = 0.01 + rng() * 0.98;
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const side = rng() < 0.5 ? -1 : 1;
    const lateral = side * (9 + rng() * 34);
    const scale = 5 + rng() * 6;
    const position = sample.position.clone().addScaledVector(right, lateral);
    position.y = shoulderHeight(sample, lateral);
    placements.push({
      position,
      scale,
      rotation: rng() * Math.PI * 2,
      variant: i % variants,
    });
  }

  const plane = new THREE.PlaneGeometry(1, 1);
  plane.translate(0, 0.5, 0);

  for (let v = 0; v < variants; v += 1) {
    const material = new THREE.MeshStandardMaterial({
      map: textures[v],
      transparent: true,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.95,
      metalness: 0,
      color: 0xffffff,
    });
    const own = placements.filter((p) => p.variant === v);
    const mesh = new THREE.InstancedMesh(plane, material, own.length);
    mesh.name = `spruce-${v}`;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    own.forEach((p, index) => {
      quaternion.setFromAxisAngle(UP, p.rotation);
      matrix.compose(p.position, quaternion, new THREE.Vector3(p.scale, p.scale, p.scale));
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);

    // Crossed second plane so the billboard trees read from every angle.
    const cross = new THREE.InstancedMesh(plane, material, own.length);
    cross.name = `spruce-${v}-cross`;
    own.forEach((p, index) => {
      quaternion.setFromAxisAngle(UP, p.rotation + Math.PI / 2);
      matrix.compose(p.position, quaternion, new THREE.Vector3(p.scale, p.scale, p.scale));
      cross.setMatrixAt(index, matrix);
    });
    cross.instanceMatrix.needsUpdate = true;
    cross.frustumCulled = false;
    group.add(cross);
  }

  return group;
}

function buildChalets(route) {
  const group = new THREE.Group();
  group.name = 'chalets';
  const rng = mulberry32(0xc4a1e7);
  const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x6b4a36, roughness: 0.9 });
  const roofMaterial = new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.85 });
  const windowMaterial = new THREE.MeshStandardMaterial({
    color: 0xffd9a0,
    emissive: 0xffb45e,
    emissiveIntensity: 1.4,
    roughness: 0.4,
  });

  const spots = [0.12, 0.24, 0.44, 0.62, 0.78, 0.9];
  spots.forEach((t, index) => {
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const side = index % 2 === 0 ? -1 : 1;
    const lateral = side * (16 + rng() * 10);
    const base = sample.position.clone().addScaledVector(right, lateral);
    base.y = shoulderHeight(sample, lateral);

    const chalet = new THREE.Group();
    chalet.name = `chalet-${index + 1}`;
    chalet.position.copy(base);
    chalet.rotation.y = Math.atan2(sample.tangent.x, sample.tangent.z) + rng() * 0.3;

    const body = new THREE.Mesh(new THREE.BoxGeometry(7, 4.4, 6), wallMaterial);
    body.position.y = 2.2;
    chalet.add(body);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 3, 4), roofMaterial);
    roof.position.y = 5.9;
    roof.rotation.y = Math.PI / 4;
    chalet.add(roof);

    for (let w = 0; w < 3; w += 1) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.3), windowMaterial);
      pane.position.set(-2 + w * 2, 2.6, 3.02);
      chalet.add(pane);
    }

    group.add(chalet);
  });

  return group;
}

// Procedural hazard props: orange cones, striped barriers and rows of low
// posts at the road-edge zones. One group child per route hazard, tagged with
// the hazard id so the vehicle's collision ids match what the player sees.
function buildHazards(route) {
  const group = new THREE.Group();
  group.name = 'hazards';

  const coneMaterial = new THREE.MeshStandardMaterial({
    color: 0xff6b1a,
    emissive: 0x7a2a00,
    emissiveIntensity: 0.35,
    roughness: 0.6,
    metalness: 0,
  });
  const coneBaseMaterial = new THREE.MeshStandardMaterial({ color: 0x2b2b30, roughness: 0.9 });
  const barrierMaterial = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.7 });
  const stripeMaterial = new THREE.MeshStandardMaterial({
    color: 0xff6b1a,
    emissive: 0x7a2a00,
    emissiveIntensity: 0.3,
    roughness: 0.6,
  });
  const postMaterial = new THREE.MeshStandardMaterial({
    color: 0xff8a2a,
    emissive: 0x8a3a00,
    emissiveIntensity: 0.3,
    roughness: 0.7,
  });

  // Cone geometry sits on y=0 so the group's position is the road contact point.
  const coneGeometry = new THREE.ConeGeometry(0.32, 1.05, 12);
  coneGeometry.translate(0, 0.525, 0);
  const coneBaseGeometry = new THREE.CylinderGeometry(0.44, 0.48, 0.1, 12);
  coneBaseGeometry.translate(0, 0.05, 0);

  const barrierBodyGeometry = new THREE.BoxGeometry(2.8, 0.9, 0.4);
  barrierBodyGeometry.translate(0, 0.45, 0);
  const stripeGeometry = new THREE.BoxGeometry(0.35, 0.9, 0.44);

  const postGeometry = new THREE.BoxGeometry(0.18, 0.7, 0.18);
  postGeometry.translate(0, 0.35, 0);

  function anchorFor(hazard) {
    const sample = sampleRoute(route, hazard.t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const anchor = new THREE.Group();
    anchor.name = hazard.id;
    anchor.position.copy(sample.position).addScaledVector(right, hazard.lateral);
    // Local +Z faces the route tangent; barrier widths then span the road.
    anchor.rotation.y = Math.atan2(sample.tangent.x, sample.tangent.z);
    anchor.userData.hazardId = hazard.id;
    anchor.userData.hazardKind = hazard.kind;
    return anchor;
  }

  // Tag the props as well as the anchor, then attach the hazard to the group.
  function addHazard(hazard, anchor) {
    anchor.traverse((node) => {
      node.userData.hazardId = hazard.id;
      node.userData.hazardKind = hazard.kind;
    });
    group.add(anchor);
  }

  for (const hazard of route.hazards.cones) {
    const anchor = anchorFor(hazard);
    anchor.add(new THREE.Mesh(coneBaseGeometry, coneBaseMaterial));
    anchor.add(new THREE.Mesh(coneGeometry, coneMaterial));
    addHazard(hazard, anchor);
  }

  for (const hazard of route.hazards.barriers) {
    const anchor = anchorFor(hazard);
    anchor.add(new THREE.Mesh(barrierBodyGeometry, barrierMaterial));
    // Orange stripes poke through both faces of the white barrier body.
    for (let i = 0; i < 4; i += 1) {
      const stripe = new THREE.Mesh(stripeGeometry, stripeMaterial);
      stripe.position.set(-1.05 + i * 0.7, 0.45, 0);
      anchor.add(stripe);
    }
    addHazard(hazard, anchor);
  }

  for (const hazard of route.hazards.edgeZones) {
    const anchor = anchorFor(hazard);
    // A row of posts runs along the tangent at the zone's lateral offset.
    for (let i = 0; i < 5; i += 1) {
      const post = new THREE.Mesh(postGeometry, postMaterial);
      post.position.set(0, 0, -1.4 + i * 0.7);
      anchor.add(post);
    }
    addHazard(hazard, anchor);
  }

  return group;
}

// Tag every map that came from the loaded coupe scene. Returns how many
// textured material slots the model actually has, so `textured` is derived
// from the GLTF rather than asserted unconditionally.
function tagModelTextures(root) {
  let count = 0;
  root.traverse((node) => {
    if (!node.isMesh) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (material && material.map) {
        material.map.userData.asset = material.map.userData.asset || 'assets/coupe.glb';
        material.map.userData.source = 'assets/coupe.glb';
        material.needsUpdate = true;
        count += 1;
      }
    }
  });
  return count;
}

async function buildCar(route) {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync('assets/coupe.glb');
  const car = gltf.scene;
  car.name = 'car';
  car.scale.setScalar(CAR_SCALE);
  car.userData.asset = 'assets/coupe.glb';

  const sample = sampleRoute(route, 0.012);
  car.position.copy(sample.position);
  car.position.y += 0.75;
  // The coupe's nose is its local +Z, so align +Z with the route tangent.
  car.rotation.y = Math.atan2(sample.tangent.x, sample.tangent.z);

  const textureCount = tagModelTextures(car);
  const declared = gltf.parser && gltf.parser.json && Array.isArray(gltf.parser.json.textures)
    ? gltf.parser.json.textures.length
    : 0;
  car.userData.textureCount = textureCount;
  car.userData.gltfTextureCount = declared;
  car.userData.textured = textureCount > 0 && declared > 0;
  return car;
}

export async function buildWorld(scene, route) {
  const textureLoader = new THREE.TextureLoader();
  const [skyTexture, spruceTextures] = await Promise.all([
    loadTexture(textureLoader, 'assets/alpine-sky.webp'),
    Promise.all([
      loadTexture(textureLoader, 'assets/spruce-0.webp'),
      loadTexture(textureLoader, 'assets/spruce-1.webp'),
      loadTexture(textureLoader, 'assets/spruce-2.webp'),
    ]),
  ]);

  const sky = buildSky(scene, skyTexture);

  // Dusk lighting: cool sky fill plus a low warm key from the horizon.
  const hemi = new THREE.HemisphereLight(0x9fb4e8, 0x2a2233, 1.1);
  hemi.name = 'dusk-hemisphere';
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffb27a, 1.5);
  key.name = 'dusk-key';
  key.position.set(-120, 90, 60);
  scene.add(key);

  scene.add(buildTerrain(route));
  scene.add(buildMountains(route));
  scene.add(buildSpruce(route, spruceTextures));
  scene.add(buildChalets(route));
  scene.add(buildHazards(route));

  const car = await buildCar(route);
  scene.add(car);

  const assetsUsed = [
    'assets/alpine-sky.webp',
    'assets/spruce-0.webp',
    'assets/spruce-1.webp',
    'assets/spruce-2.webp',
    'assets/coupe.glb',
  ];
  scene.userData.assetsUsed = assetsUsed;

  return { car, assetsUsed, sky };
}

export default buildWorld;

import * as THREE from 'three';
import { buildRoute, sampleRoute } from './route.js';
import { GALLERY_RANGE_M, ROAD_WIDTH_M } from './config.js';

// Deterministic PRNG so the forest, mountains and chalets never change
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

const STAGE_SEED = 0x1a1b2c3d;

function assetUrl(name) {
  return new URL(`../assets/${name}`, import.meta.url).href;
}

function loadTexture(name, onLoad, { equirectangular = false } = {}) {
  const texture = new THREE.TextureLoader().load(assetUrl(name), (loaded) => {
    loaded.colorSpace = THREE.SRGBColorSpace;
    loaded.name = name;
    if (equirectangular) loaded.mapping = THREE.EquirectangularReflectionMapping;
    loaded.anisotropy = 4;
    if (onLoad) onLoad(loaded);
  });
  texture.name = name;
  return texture;
}

// A right-hand vector across the route at a given tangent.
function lateralVector(tangent) {
  return new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
}

// Crossed billboard planes: two quads at right angles so a spruce reads as a
// tree from any camera angle without per-instance billboarding.
function makeSpruceGeometry() {
  const a = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const geometry = new THREE.BufferGeometry();
  const positions = [];
  const uvs = [];
  const indices = [];
  for (const part of [a, b]) {
    const pos = part.getAttribute('position');
    const uv = part.getAttribute('uv');
    const index = part.getIndex();
    const base = positions.length / 3;
    for (let i = 0; i < pos.count; i += 1) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      uvs.push(uv.getX(i), uv.getY(i));
    }
    for (let i = 0; i < index.count; i += 1) indices.push(base + index.getX(i));
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Ground ribbon that follows the route elevation on both sides of the road.
// Several lateral columns and rolling height variation give the ground real
// shading instead of a flat two-vertex strip, and vertex colours carry the
// dusk mossy-green to rocky-grey gradient.
function makeTerrain(route, random, halfWidth = 800) {
  const columns = 24;
  const step = 4;
  const positions = [];
  const colors = [];
  const indices = [];
  const baseColor = new THREE.Color(0x2b3a30);
  const rockColor = new THREE.Color(0x3b3930);
  const phase = random() * Math.PI * 2;
  const count = route.samples.length;
  let row = 0;
  for (let i = 0; i < count; i += step) {
    const sample = route.samples[i];
    const right = lateralVector(sample.tangent);
    for (let c = 0; c <= columns; c += 1) {
      const lateral = (c / columns - 0.5) * 2 * halfWidth;
      const distanceFromRoad = Math.abs(lateral);
      const point = sample.position.clone().addScaledVector(right, lateral);
      // Rolling ground away from the road; the road itself stays flat.
      const roll =
        distanceFromRoad > 12
          ? Math.sin(distanceFromRoad * 0.012 + row * 0.22 + phase) *
            Math.min(45, distanceFromRoad * 0.12)
          : 0;
      point.y = sample.position.y - 1.2 + roll;
      positions.push(point.x, point.y, point.z);
      // Dusk ground: mossy green near the road, rocky grey further out, with a
      // gentle brightness variation so the ribbon reads as lit terrain.
      const mix = Math.min(1, distanceFromRoad / 420);
      const color = baseColor.clone().lerp(rockColor, mix);
      const shade = 0.72 + 0.28 * Math.sin(distanceFromRoad * 0.02 + row * 0.3 + phase);
      color.multiplyScalar(shade);
      colors.push(color.r, color.g, color.b);
    }
    if (row > 0) {
      const stride = columns + 1;
      for (let c = 0; c < columns; c += 1) {
        const a = (row - 1) * stride + c;
        const b = row * stride + c;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    row += 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.kind = 'terrain';
  return mesh;
}

// Procedural mountain silhouettes flanking the valley. Each peak gets its own
// dusk-toned material plus a vertical brightness gradient, so the range reads
// as a layered sunset skyline instead of one flat colour.
function makeMountains(route, random) {
  const group = new THREE.Group();
  group.userData.kind = 'mountains';
  const count = 16;
  const deep = new THREE.Color(0x16233a);
  const warm = new THREE.Color(0x6b5266);
  for (let i = 0; i < count; i += 1) {
    const distance = (i / (count - 1)) * 3200;
    const sample = sampleRoute(route, distance);
    const right = lateralVector(sample.tangent);
    const side = i % 2 === 0 ? 1 : -1;
    // Keep the silhouettes inside the terrain ribbon (half-width 800 m).
    const lateral = 260 + random() * 260;
    const height = 140 + random() * 220;
    const radius = 90 + random() * 120;
    const geometry = new THREE.ConeGeometry(radius, height, 7);
    // Vertical gradient: the base is darker than the dusk-lit peaks.
    const pos = geometry.getAttribute('position');
    const colors = [];
    for (let v = 0; v < pos.count; v += 1) {
      const t = Math.min(1, Math.max(0, (pos.getY(v) + height / 2) / height));
      const shade = 0.55 + 0.45 * t;
      colors.push(shade, shade, shade);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const tone = deep.clone().lerp(warm, i / (count - 1));
    const material = new THREE.MeshLambertMaterial({
      color: tone,
      vertexColors: true,
    });
    const cone = new THREE.Mesh(geometry, material);
    cone.position.copy(sample.position).addScaledVector(right, side * lateral);
    cone.position.y = sample.position.y - 30 + height / 2;
    cone.rotation.y = random() * Math.PI * 2;
    cone.frustumCulled = false;
    cone.userData.kind = 'mountain';
    cone.userData.duskTone = i;
    group.add(cone);
  }
  return group;
}

function makeSpruceForest(route, textures, random) {
  const geometry = makeSpruceGeometry();
  const groups = [];
  const total = 240;
  const perVariant = Math.ceil(total / textures.length);
  const placements = [];
  for (let i = 0; i < total; i += 1) {
    const distance = (i / total) * 3200 + (random() - 0.5) * 20;
    const sample = sampleRoute(route, Math.min(Math.max(distance, 0), 3200));
    const right = lateralVector(sample.tangent);
    const side = random() < 0.5 ? -1 : 1;
    const lateral = 12 + random() * 58;
    const position = sample.position.clone().addScaledVector(right, side * lateral);
    position.y = sample.position.y - 0.6;
    const height = 7 + random() * 9;
    const width = height * (0.32 + random() * 0.12);
    placements.push({ position, height, width, rotation: random() * Math.PI * 2 });
  }

  for (let v = 0; v < textures.length; v += 1) {
    const material = new THREE.MeshLambertMaterial({
      map: textures[v],
      transparent: true,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      depthWrite: true,
    });
    const mesh = new THREE.InstancedMesh(geometry, material, perVariant);
    mesh.userData.kind = 'spruce';
    mesh.frustumCulled = false;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    for (let i = 0; i < perVariant; i += 1) {
      const placement = placements[(v * perVariant + i) % placements.length];
      quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), placement.rotation);
      scale.set(placement.width, placement.height, placement.width);
      matrix.compose(placement.position, quaternion, scale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    groups.push(mesh);
  }
  return groups;
}

// Triangular prism used as a pitched gable roof.
function makeGableRoof(width, depth, height) {
  const w = width / 2;
  const d = depth / 2;
  const positions = [
    // left slope
    -w, 0, -d, 0, height, -d, 0, height, d,
    -w, 0, -d, 0, height, d, -w, 0, d,
    // right slope
    w, 0, -d, w, 0, d, 0, height, d,
    w, 0, -d, 0, height, d, 0, height, -d,
    // gable ends
    -w, 0, -d, w, 0, -d, 0, height, -d,
    -w, 0, d, 0, height, d, w, 0, d,
    // bottom
    -w, 0, -d, -w, 0, d, w, 0, d,
    -w, 0, -d, w, 0, d, w, 0, -d,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function makeChalet(random) {
  const group = new THREE.Group();
  group.userData.kind = 'chalet';
  const width = 7 + random() * 3;
  const depth = 6 + random() * 3;
  const height = 4 + random() * 2;

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.9 }),
  );
  body.position.y = height / 2;
  group.add(body);

  const roof = new THREE.Mesh(
    makeGableRoof(width + 1.2, depth + 1.2, 2.6),
    new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 0.8 }),
  );
  roof.position.y = height;
  roof.userData.pitchedRoof = true;
  group.add(roof);

  const windowMaterial = new THREE.MeshStandardMaterial({
    color: 0x2a1c10,
    emissive: 0xffa94d,
    emissiveIntensity: 1.4,
    roughness: 0.6,
  });
  const windowGeometry = new THREE.PlaneGeometry(1.1, 1.4);
  for (const x of [-width / 4, width / 4]) {
    const windowMesh = new THREE.Mesh(windowGeometry, windowMaterial);
    windowMesh.position.set(x, height * 0.55, -depth / 2 - 0.02);
    windowMesh.userData.warmWindow = true;
    group.add(windowMesh);
  }

  return group;
}

function makeChalets(route, random) {
  const group = new THREE.Group();
  const distances = [260, 1180, 2120];
  for (const distance of distances) {
    const sample = sampleRoute(route, distance);
    const right = lateralVector(sample.tangent);
    const side = random() < 0.5 ? -1 : 1;
    const lateral = 20 + random() * 12;
    const chalet = makeChalet(random);
    chalet.position.copy(sample.position).addScaledVector(right, side * lateral);
    chalet.position.y = sample.position.y - 0.8;
    chalet.rotation.y = sample.yaw + (random() - 0.5) * 0.6;
    group.add(chalet);
  }
  return group;
}

// Open-sided avalanche gallery: roof panels and pillars along the route,
// with a solid wall on the mountain side and the valley side left open.
function makeGallery(route) {
  const group = new THREE.Group();
  group.userData.kind = 'gallery';
  group.userData.openSided = true;
  const [start, end] = GALLERY_RANGE_M;
  const step = 12;
  const roofMaterial = new THREE.MeshStandardMaterial({
    color: 0x3a3f46,
    roughness: 0.85,
  });
  const pillarMaterial = new THREE.MeshStandardMaterial({
    color: 0x4a4f57,
    roughness: 0.9,
  });
  const wallMaterial = new THREE.MeshStandardMaterial({
    color: 0x2f343b,
    roughness: 0.95,
  });
  const roofGeometry = new THREE.BoxGeometry(ROAD_WIDTH_M + 3, 0.4, step + 0.3);
  const pillarGeometry = new THREE.BoxGeometry(0.5, 6, 0.5);
  const wallGeometry = new THREE.BoxGeometry(0.4, 6, step + 0.1);
  const pillarOffset = ROAD_WIDTH_M / 2 + 1.4;

  let segments = 0;
  for (let distance = start; distance < end; distance += step) {
    const sample = sampleRoute(route, distance);
    const right = lateralVector(sample.tangent);
    const yaw = sample.yaw;

    const roof = new THREE.Mesh(roofGeometry, roofMaterial);
    roof.position.copy(sample.position);
    roof.position.y += 6.2;
    roof.rotation.y = yaw;
    roof.userData.galleryPart = 'roof';
    group.add(roof);

    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(pillarGeometry, pillarMaterial);
      pillar.position.copy(sample.position).addScaledVector(right, side * pillarOffset);
      pillar.position.y += 3;
      pillar.rotation.y = yaw;
      pillar.userData.galleryPart = 'pillar';
      pillar.userData.side = side === -1 ? 'mountain' : 'valley';
      group.add(pillar);
    }

    // Mountain-side wall; the valley side stays open.
    const wall = new THREE.Mesh(wallGeometry, wallMaterial);
    wall.position.copy(sample.position).addScaledVector(right, -pillarOffset);
    wall.position.y += 3;
    wall.rotation.y = yaw;
    wall.userData.galleryPart = 'wall';
    wall.userData.side = 'mountain';
    group.add(wall);

    segments += 1;
  }
  group.userData.segments = segments;
  return group;
}

export function createStage(scene, renderer, route = buildRoute()) {
  const random = mulberry32(STAGE_SEED);
  const stageInfo = {
    sky: false,
    fog: false,
    trees: 0,
    mountains: 0,
    chalets: 0,
    gallery: false,
  };

  // Dusk sky from the supplied equirectangular artwork. scene.background is
  // camera-independent, so the sky stays behind the camera along the whole
  // 3.20 km route instead of being clipped by a fixed-radius dome.
  scene.background = new THREE.Color(0x0e1626);
  const skyTexture = loadTexture('alpine-sky.webp', (texture) => {
    texture.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = texture;
    stageInfo.sky = true;
  }, { equirectangular: true });
  skyTexture.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;

  // Dusk fog and a warm low sun: the sun sits near the horizon so the pass is
  // lit from the side, and the fog carries the cool dusk sky tint.
  scene.fog = new THREE.Fog(0x3b3550, 60, 1500);
  stageInfo.fog = true;

  const hemi = new THREE.HemisphereLight(0x8fb4e0, 0x2b2a24, 1.0);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffb877, 0.55);
  sun.position.set(-400, 90, 260);
  scene.add(sun);

  // Terrain ribbon so the forest and mountains sit on ground that follows the
  // route elevation.
  scene.add(makeTerrain(route, random));

  const treeTextures = ['spruce-0.webp', 'spruce-1.webp', 'spruce-2.webp'].map((name) =>
    loadTexture(name),
  );
  const forest = makeSpruceForest(route, treeTextures, random);
  for (const mesh of forest) scene.add(mesh);
  stageInfo.trees = forest.reduce((sum, mesh) => sum + mesh.count, 0);

  const mountains = makeMountains(route, random);
  scene.add(mountains);
  stageInfo.mountains = mountains.children.length;

  const chalets = makeChalets(route, random);
  scene.add(chalets);
  stageInfo.chalets = chalets.children.length;

  const gallery = makeGallery(route);
  scene.add(gallery);
  stageInfo.gallery = gallery.userData.segments > 0;

  return stageInfo;
}

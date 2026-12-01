import * as THREE from 'three';
import { ROAD_WIDTH_M } from './config.js';
import { hazardPlacements, sampleRoute } from './route.js';

// Width of the asphalt ribbon in metres. Exported so the vehicle physics and
// checks share one source of truth.
export const roadWidth = ROAD_WIDTH_M;

// Hazard metadata (with collision radius) derived from the fixed placements.
// The meshes built in createRoad() use the same entries.
export const hazards = hazardPlacements.map((hazard) => ({
  id: hazard.id,
  distance: hazard.distance,
  lateral: hazard.lateral,
  type: hazard.type,
  radius: hazard.type === 'cone' ? 0.55 : 1.0,
}));

function assetUrl(name) {
  return new URL(`../assets/${name}`, import.meta.url).href;
}

// Right-hand vector across the route at a given tangent.
function lateralVector(tangent) {
  return new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
}

// A ribbon that follows the route. `leftOffset`/`rightOffset` are signed
// lateral offsets from the centerline; `vScale` is how many metres one
// texture tile spans along the route.
function makeRibbon(route, leftOffset, rightOffset, lift, step, vScale) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const samples = route.samples;
  let row = 0;

  for (let i = 0; i < samples.length; i += step) {
    const sample = samples[i];
    const right = lateralVector(sample.tangent);
    const left = sample.position.clone().addScaledVector(right, leftOffset);
    const rightPoint = sample.position.clone().addScaledVector(right, rightOffset);
    left.y += lift;
    rightPoint.y += lift;

    positions.push(left.x, left.y, left.z, rightPoint.x, rightPoint.y, rightPoint.z);
    const v = sample.distance / vScale;
    uvs.push(0, v, 1, v);

    if (row > 0) {
      const a = (row - 1) * 2;
      const b = row * 2;
      // Two triangles per quad, wound so the surface faces up.
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
    row += 1;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeGuardRails(scene, route) {
  const spacing = 16;
  const offset = roadWidth / 2 + 0.45;
  const group = new THREE.Group();
  group.name = 'guard-rails';
  group.userData.kind = 'guardRailGroup';

  const postGeometry = new THREE.CylinderGeometry(0.09, 0.11, 1.05, 6);
  const postMaterial = new THREE.MeshStandardMaterial({
    color: 0x8a8f99,
    roughness: 0.7,
    metalness: 0.35,
  });
  const railGeometry = new THREE.BoxGeometry(0.12, 0.16, spacing);
  const railMaterial = new THREE.MeshStandardMaterial({
    color: 0xcfd4dc,
    roughness: 0.55,
    metalness: 0.45,
  });

  const postDistances = [];
  for (let d = 0; d <= route.length; d += spacing) postDistances.push(d);

  const posts = new THREE.InstancedMesh(
    postGeometry,
    postMaterial,
    postDistances.length * 2,
  );
  posts.name = 'guard-rail-posts';
  posts.userData.kind = 'guardRail';
  posts.userData.part = 'post';

  const rails = new THREE.InstancedMesh(
    railGeometry,
    railMaterial,
    Math.max(0, postDistances.length - 1) * 2,
  );
  rails.name = 'guard-rail-rails';
  rails.userData.kind = 'guardRail';
  rails.userData.part = 'rail';

  const dummy = new THREE.Object3D();
  let index = 0;
  for (const side of [-1, 1]) {
    for (const distance of postDistances) {
      const sample = sampleRoute(route, distance);
      const right = lateralVector(sample.tangent);
      dummy.position.copy(sample.position).addScaledVector(right, side * offset);
      dummy.position.y += 0.5;
      dummy.rotation.set(0, sample.yaw, 0);
      dummy.updateMatrix();
      posts.setMatrixAt(index, dummy.matrix);
      index += 1;
    }
  }
  posts.instanceMatrix.needsUpdate = true;

  index = 0;
  for (const side of [-1, 1]) {
    for (let i = 0; i < postDistances.length - 1; i += 1) {
      const distance = postDistances[i] + spacing / 2;
      const sample = sampleRoute(route, distance);
      const right = lateralVector(sample.tangent);
      dummy.position.copy(sample.position).addScaledVector(right, side * offset);
      dummy.position.y += 0.9;
      dummy.rotation.set(0, sample.yaw, 0);
      dummy.updateMatrix();
      rails.setMatrixAt(index, dummy.matrix);
      index += 1;
    }
  }
  rails.instanceMatrix.needsUpdate = true;

  group.add(posts);
  group.add(rails);
  scene.add(group);
  return group;
}

function makeCone() {
  const group = new THREE.Group();
  const coneMaterial = new THREE.MeshStandardMaterial({
    color: 0xff6a1a,
    emissive: 0x6a1a00,
    emissiveIntensity: 0.3,
    roughness: 0.6,
  });
  const baseMaterial = new THREE.MeshStandardMaterial({
    color: 0x1b1b1b,
    roughness: 0.8,
  });
  const bandMaterial = new THREE.MeshStandardMaterial({
    color: 0xf7f7f7,
    emissive: 0xffffff,
    emissiveIntensity: 0.35,
    roughness: 0.5,
  });

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.9, 16), coneMaterial);
  cone.position.y = 0.45;
  group.add(cone);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.06, 16), baseMaterial);
  base.position.y = 0.03;
  group.add(base);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.14, 16), bandMaterial);
  band.position.y = 0.55;
  group.add(band);

  return group;
}

function makeBarrier() {
  const group = new THREE.Group();
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: 0xd9382b,
    roughness: 0.65,
  });
  const stripeMaterial = new THREE.MeshStandardMaterial({
    color: 0xf7f7f7,
    emissive: 0xffffff,
    emissiveIntensity: 0.3,
    roughness: 0.5,
  });
  const footMaterial = new THREE.MeshStandardMaterial({
    color: 0x2a2a2a,
    roughness: 0.8,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.8, 0.28), bodyMaterial);
  body.position.y = 0.4;
  group.add(body);

  for (const y of [0.18, 0.4, 0.62]) {
    for (const z of [-0.15, 0.15]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.02), stripeMaterial);
      stripe.position.set(0, y, z);
      group.add(stripe);
    }
  }

  for (const x of [-0.7, 0.7]) {
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.3, 0.5), footMaterial);
    foot.position.set(x, 0.15, 0);
    group.add(foot);
  }

  return group;
}

export function createRoad(scene, route) {
  const road = { asphaltLoaded: false };
  const asphaltTexture = new THREE.TextureLoader().load(assetUrl('road-grain.webp'), (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    texture.name = 'road-grain.webp';
    road.asphaltLoaded = true;
  });
  asphaltTexture.name = 'road-grain.webp';
  asphaltTexture.wrapS = THREE.RepeatWrapping;
  asphaltTexture.wrapT = THREE.RepeatWrapping;

  const roadGeometry = makeRibbon(route, -roadWidth / 2, roadWidth / 2, 0.02, 2, 8);
  // road-grain.webp is colourful noise; tinting it with a dark, low-saturation
  // grey keeps the supplied texture bound as the albedo map (T004.road) while
  // making the surface read as dusk asphalt instead of a rainbow.
  const roadMaterial = new THREE.MeshStandardMaterial({
    map: asphaltTexture,
    color: 0x2e3136,
    roughness: 0.92,
    metalness: 0.02,
  });
  const roadMesh = new THREE.Mesh(roadGeometry, roadMaterial);
  roadMesh.name = 'road';
  roadMesh.userData.kind = 'road';
  scene.add(roadMesh);

  // Painted white edge lines, inset slightly from the asphalt border.
  const edgeMaterial = new THREE.MeshStandardMaterial({
    color: 0xf4f4f4,
    emissive: 0xffffff,
    emissiveIntensity: 0.35,
    roughness: 0.6,
  });
  const edges = [];
  for (const [side, inner, outer] of [
    ['left', -roadWidth / 2 + 0.06, -roadWidth / 2 + 0.22],
    ['right', roadWidth / 2 - 0.22, roadWidth / 2 - 0.06],
  ]) {
    const mesh = new THREE.Mesh(makeRibbon(route, inner, outer, 0.04, 2, 4), edgeMaterial);
    mesh.name = `road-edge-${side}`;
    mesh.userData.kind = 'roadEdge';
    mesh.userData.side = side;
    scene.add(mesh);
    edges.push(mesh);
  }

  makeGuardRails(scene, route);

  const hazardGroup = new THREE.Group();
  hazardGroup.name = 'hazards';
  hazardGroup.userData.kind = 'hazards';
  for (const hazard of hazards) {
    const sample = sampleRoute(route, hazard.distance);
    const right = lateralVector(sample.tangent);
    const group = hazard.type === 'cone' ? makeCone() : makeBarrier();
    group.name = hazard.id;
    group.userData.kind = 'hazard';
    group.userData.hazardId = hazard.id;
    group.userData.hazardType = hazard.type;
    group.userData.distance = hazard.distance;
    group.userData.lateral = hazard.lateral;
    group.position.copy(sample.position).addScaledVector(right, hazard.lateral);
    group.rotation.y = sample.yaw;
    hazardGroup.add(group);
  }
  scene.add(hazardGroup);

  road.road = roadMesh;
  road.width = roadWidth;
  road.edges = edges;
  road.hazards = hazards;
  road.asphalt = asphaltTexture;
  road.asphaltMaterial = roadMaterial;
  return road;
}

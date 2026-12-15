// src/spruce.js — instanced spruce batches for the seeded R5 layout
// (stage.spruce, T011a). One InstancedMesh per supplied spruce texture
// (three total), all sharing one crossed-quad geometry: two unit quads
// whose bottom edges run along local X and Z with a centered base at
// local y = 0. Each instance matrix is composed once from a placement:
// translate to pointAt(s, lateral) lowered by the shared skirt drop,
// rotate about Y by the placement yaw, and scale the unit quad to the
// placement footprint (half-width footprint*2 wide, height tall).
// Instance order within a batch equals stage.spruce order filtered by
// that texture. src/scene.js owns texture loading and installs the
// maps; nothing here touches WebGL.

import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, InstancedMesh,
  Matrix4, MeshBasicMaterial, Quaternion, Vector3,
} from '../vendor/three.module.min.js';

// Resolved relative to this module (which is relative to the entry
// document), never absolute, so the page works under any prefix.
export const SPRUCE_TEXTURE_URLS = [
  new URL('../assets/spruce-0.webp', import.meta.url).href,
  new URL('../assets/spruce-1.webp', import.meta.url).href,
  new URL('../assets/spruce-2.webp', import.meta.url).href,
];

export const SPRUCE_BATCH_NAME = 'spruce-batch';

// Two crossed quads, base centered at local y = 0, spanning -0.5..0.5
// in X (quad A, in the z = 0 plane) and in Z (quad B, in the x = 0
// plane), rising to local y = 1. Instance scale maps this unit quad to
// the placement's footprint and height.
export function buildCrossedQuadGeometry() {
  const positions = new Float32Array([
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
    0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
  ]);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  geometry.computeBoundingSphere();
  return geometry;
}

const _pos = new Vector3();
const _quat = new Quaternion();
const _scale = new Vector3();
const _yAxis = new Vector3(0, 1, 0);
const _matrix = new Matrix4();

// Compose (into a reused Matrix4) the instance transform for one
// placement: T(pointAt(s, lateral) - drop on Y) * Ry(yaw) *
// S(2*footprint, height, 2*footprint).
export function spruceInstanceMatrix(stage, placement) {
  const p = stage.pointAt(placement.s, placement.lateral);
  _pos.set(p.x, p.y - placement.drop, p.z);
  _quat.setFromAxisAngle(_yAxis, placement.yaw);
  const width = placement.footprint * 2;
  _scale.set(width, placement.height, width);
  return _matrix.compose(_pos, _quat, _scale);
}

// Build the three texture batches from stage.spruce. Meshes start
// hidden with map-less materials; scene.js installs each supplied
// texture as the batch's material map and shows all three together
// before the artwork-ready redraw.
export function buildSpruceBatches(stage) {
  const geometry = buildCrossedQuadGeometry();
  const batches = [0, 1, 2].map((texture) => {
    const placements = stage.spruce.filter((p) => p.texture === texture);
    const material = new MeshBasicMaterial({
      color: 0xffffff,
      side: DoubleSide,
      alphaTest: 0.5,
    });
    const mesh = new InstancedMesh(geometry, material, placements.length);
    mesh.name = `${SPRUCE_BATCH_NAME}-${texture}`;
    // The shared geometry's bounding sphere covers only one unit quad
    // at the origin, so culling on it would drop whole batches.
    mesh.frustumCulled = false;
    mesh.visible = false;
    for (let i = 0; i < placements.length; i++) {
      mesh.setMatrixAt(i, spruceInstanceMatrix(stage, placements[i]));
    }
    mesh.instanceMatrix.needsUpdate = true;
    return { texture, url: SPRUCE_TEXTURE_URLS[texture], placements, material, mesh };
  });
  return { geometry, batches };
}

// Road ribbon, painted edge lines and the open-sided avalanche gallery.
// The ribbon follows the deterministic route from src/route.js and is UV-mapped
// with the supplied asphalt texture so the surface reads as tarmac at speed.

import * as THREE from 'three';
import { sampleRoute } from './route.js';

const ROAD_HALF_WIDTH = 4;
const EDGE_HALF_WIDTH = 0.09;
const ROAD_SAMPLES = 480;
const GALLERY_START = 0.34;
const GALLERY_END = 0.54;
const GALLERY_SAMPLES = 96;
// Tall enough that the chase camera (3.6 m above the road) keeps clear air
// under the roof instead of staring at a slab a metre above its lens.
const GALLERY_HEIGHT = 6.2;
const GALLERY_HALF_WIDTH = 5.6;
// Roof slab thickness: the underside sits this far below the top surface, so
// the ceiling reads as a structure with depth, not a single flat plane.
const GALLERY_SLAB = 0.55;
const GALLERY_ROOF_OFFSET = 0.1;
const GALLERY_ROOF_HALF = 5.7;
const GALLERY_PILLAR_LATERAL = 5.2;
const GALLERY_RIB_SPACING = 8;
const GALLERY_LIGHT_SPACING = 12;

const UP = new THREE.Vector3(0, 1, 0);

function textureFrom(loader, path) {
  return loader.loadAsync(path).then((texture) => {
    texture.name = path;
    texture.userData.asset = path;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    return texture;
  });
}

// road-grain.webp is a fine *coloured* grain. Asphalt is neutral grey, so
// collapse every pixel to luminance and squeeze it into a dark tarmac range.
// The result is still derived from the supplied texture (same asset tag) and
// keeps its speckle, but no longer reads as green/purple noise.
function asphaltFrom(texture) {
  const image = texture.image;
  if (!image || !image.width || !image.height) return texture;

  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const frame = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = frame.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const luma = pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
    const grey = Math.max(0, Math.min(255, 55 + luma * 0.42));
    pixels[i] = grey;
    pixels[i + 1] = grey;
    pixels[i + 2] = grey;
  }
  context.putImageData(frame, 0, 0);

  const asphalt = new THREE.CanvasTexture(canvas);
  asphalt.name = texture.name;
  asphalt.userData.asset = texture.userData.asset;
  asphalt.userData.derivedFrom = texture.userData.asset;
  asphalt.colorSpace = THREE.SRGBColorSpace;
  asphalt.wrapS = texture.wrapS;
  asphalt.wrapT = texture.wrapT;
  asphalt.anisotropy = texture.anisotropy;
  asphalt.needsUpdate = true;
  return asphalt;
}

// Build a ribbon that follows the route. `lateralOffset` shifts it across the
// road (positive = valley side), `yOffset` lifts it above the tarmac.
export function ribbonGeometry(route, {
  halfWidth,
  lateralOffset = 0,
  yOffset = 0,
  vScale = 8,
  samples = ROAD_SAMPLES,
  tStart = 0,
  tEnd = 1,
} = {}) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= samples; i += 1) {
    const t = tStart + (tEnd - tStart) * (i / samples);
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const centre = sample.position.clone().addScaledVector(right, lateralOffset);
    const left = centre.clone().addScaledVector(right, -halfWidth);
    const rightPoint = centre.clone().addScaledVector(right, halfWidth);
    left.y += yOffset;
    rightPoint.y += yOffset;

    positions.push(left.x, left.y, left.z, rightPoint.x, rightPoint.y, rightPoint.z);
    const v = sample.distance / vScale;
    uvs.push(0, v, 1, v);

    if (i < samples) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Vertical wall along one edge of the gallery (the mountain side), from
// `yBottom` to `yTop` above the road surface.
function wallGeometry(route, {
  lateral,
  yBottom = 0,
  yTop = GALLERY_HEIGHT,
  samples = GALLERY_SAMPLES,
  tStart = GALLERY_START,
  tEnd = GALLERY_END,
}) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= samples; i += 1) {
    const t = tStart + (tEnd - tStart) * (i / samples);
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const base = sample.position.clone().addScaledVector(right, lateral);
    positions.push(base.x, base.y + yBottom, base.z, base.x, base.y + yTop, base.z);
    const u = sample.distance / 6;
    uvs.push(u, 0, u, 1);

    if (i < samples) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildGallery(route) {
  const gallery = new THREE.Group();
  gallery.name = 'gallery';
  gallery.userData.openSide = true;
  gallery.userData.openSideDirection = 'valley';
  gallery.userData.span = [GALLERY_START, GALLERY_END];

  // Underside of the roof slab: the ceiling the player actually sees.
  const undersideY = GALLERY_HEIGHT - GALLERY_SLAB;
  const span = GALLERY_END - GALLERY_START;
  const spanDistance = span * 3200;

  const concrete = new THREE.MeshStandardMaterial({
    color: 0x4b505c,
    roughness: 0.92,
    metalness: 0.04,
  });
  const roofMaterial = new THREE.MeshStandardMaterial({
    color: 0x3a3f4a,
    roughness: 0.88,
    metalness: 0.08,
    emissive: 0x2b3446,
    emissiveIntensity: 1.6,
    side: THREE.DoubleSide,
  });
  // The ceiling is warmer and self-lit so the tunnel interior reads against
  // the dusk sky instead of collapsing into a dark slab.
  const ceilingMaterial = new THREE.MeshStandardMaterial({
    color: 0x6a6f78,
    roughness: 0.72,
    metalness: 0.05,
    emissive: 0x6b5a3a,
    emissiveIntensity: 1.15,
    side: THREE.DoubleSide,
  });
  const lightMaterial = new THREE.MeshStandardMaterial({
    color: 0xffe6b8,
    roughness: 0.4,
    metalness: 0.0,
    emissive: 0xffd9a0,
    emissiveIntensity: 2.6,
    side: THREE.DoubleSide,
  });
  // The wall band is a warm amber strip, not a blown-out white line.
  const wallLightMaterial = new THREE.MeshStandardMaterial({
    color: 0xffc27a,
    roughness: 0.5,
    metalness: 0.0,
    emissive: 0xff9d4d,
    emissiveIntensity: 1.5,
    side: THREE.DoubleSide,
  });

  const ribbon = (options) => ribbonGeometry(route, {
    vScale: 5,
    samples: GALLERY_SAMPLES,
    tStart: GALLERY_START,
    tEnd: GALLERY_END,
    ...options,
  });

  // Roof slab: top surface, underside and the fascia that closes the edge.
  const roof = new THREE.Mesh(
    ribbon({ halfWidth: GALLERY_ROOF_HALF, lateralOffset: GALLERY_ROOF_OFFSET, yOffset: GALLERY_HEIGHT }),
    roofMaterial
  );
  roof.name = 'gallery-roof';
  gallery.add(roof);

  const underside = new THREE.Mesh(
    ribbon({ halfWidth: GALLERY_ROOF_HALF, lateralOffset: GALLERY_ROOF_OFFSET, yOffset: undersideY }),
    ceilingMaterial
  );
  underside.name = 'gallery-roof-underside';
  gallery.add(underside);

  const fasciaValley = new THREE.Mesh(
    wallGeometry(route, {
      lateral: GALLERY_ROOF_OFFSET + GALLERY_ROOF_HALF,
      yBottom: undersideY,
      yTop: GALLERY_HEIGHT,
    }),
    concrete
  );
  fasciaValley.name = 'gallery-fascia-valley';
  gallery.add(fasciaValley);

  const fasciaMountain = new THREE.Mesh(
    wallGeometry(route, {
      lateral: GALLERY_ROOF_OFFSET - GALLERY_ROOF_HALF,
      yBottom: undersideY,
      yTop: GALLERY_HEIGHT,
    }),
    concrete
  );
  fasciaMountain.name = 'gallery-fascia-mountain';
  gallery.add(fasciaMountain);

  // Mountain-side wall reaches the ceiling underside.
  const wall = new THREE.Mesh(
    wallGeometry(route, { lateral: -GALLERY_HALF_WIDTH, yBottom: 0, yTop: undersideY }),
    concrete
  );
  wall.name = 'gallery-wall';
  gallery.add(wall);

  // Warm light band on the wall face at driver height: a vertical strip
  // (0.8 m tall) so it reads as a band, not a thin horizontal line.
  const wallLight = new THREE.Mesh(
    wallGeometry(route, {
      lateral: -GALLERY_HALF_WIDTH + 0.03,
      yBottom: 2.9,
      yTop: 3.7,
    }),
    wallLightMaterial
  );
  wallLight.name = 'gallery-wall-light';
  gallery.add(wallLight);

  // Two ceiling light strips down the length of the tunnel.
  for (const [index, lateral] of [[1, -1.8], [2, 1.8]]) {
    const strip = new THREE.Mesh(
      ribbon({ halfWidth: 0.16, lateralOffset: lateral, yOffset: undersideY - 0.04 }),
      lightMaterial
    );
    strip.name = `gallery-ceiling-light-${index}`;
    gallery.add(strip);
  }

  // Ribs hang under the ceiling at a regular spacing and tie the roof to the
  // wall, so the interior has depth cues as the player drives through.
  const ribGeometry = new THREE.BoxGeometry(GALLERY_ROOF_HALF * 2, 0.3, 0.45);
  const ribCount = Math.max(2, Math.round(spanDistance / GALLERY_RIB_SPACING));
  for (let i = 0; i <= ribCount; i += 1) {
    const t = GALLERY_START + span * (i / ribCount);
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const rib = new THREE.Mesh(ribGeometry, concrete);
    rib.name = `gallery-rib-${i + 1}`;
    rib.position.copy(sample.position).addScaledVector(right, GALLERY_ROOF_OFFSET);
    rib.position.y += undersideY - 0.15;
    rib.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), right);
    gallery.add(rib);
  }

  // Pillars stand on the valley edge only: the valley side stays open.
  const pillarGeometry = new THREE.BoxGeometry(0.55, undersideY, 0.55);
  const pillarCount = Math.max(2, Math.round(spanDistance / GALLERY_RIB_SPACING));
  for (let i = 0; i <= pillarCount; i += 1) {
    const t = GALLERY_START + span * (i / pillarCount);
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const pillar = new THREE.Mesh(pillarGeometry, concrete);
    pillar.name = `gallery-pillar-${i + 1}`;
    pillar.position.copy(sample.position).addScaledVector(right, GALLERY_PILLAR_LATERAL);
    pillar.position.y += undersideY / 2;
    gallery.add(pillar);
  }

  // Portal ribs at both ends frame the tunnel mouth without closing the
  // valley side: a cross beam plus a post on the mountain side only.
  const portalBeamGeometry = new THREE.BoxGeometry(GALLERY_ROOF_HALF * 2, 0.4, 0.5);
  const portalPostGeometry = new THREE.BoxGeometry(0.5, undersideY, 0.5);
  for (const [index, t] of [[1, GALLERY_START], [2, GALLERY_END]]) {
    const sample = sampleRoute(route, t);
    const right = new THREE.Vector3().crossVectors(sample.tangent, UP).normalize();
    const beam = new THREE.Mesh(portalBeamGeometry, concrete);
    beam.name = `gallery-portal-beam-${index}`;
    beam.position.copy(sample.position).addScaledVector(right, GALLERY_ROOF_OFFSET);
    beam.position.y += undersideY - 0.2;
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), right);
    gallery.add(beam);

    const post = new THREE.Mesh(portalPostGeometry, concrete);
    post.name = `gallery-portal-post-${index}`;
    post.position.copy(sample.position).addScaledVector(right, -GALLERY_HALF_WIDTH + 0.25);
    post.position.y += undersideY / 2;
    gallery.add(post);
  }

  return gallery;
}

export async function buildRoad(route) {
  const loader = new THREE.TextureLoader();
  const grainTexture = await textureFrom(loader, 'assets/road-grain.webp');
  const roadTexture = asphaltFrom(grainTexture);

  const group = new THREE.Group();
  group.name = 'road';

  const surface = new THREE.Mesh(
    ribbonGeometry(route, { halfWidth: ROAD_HALF_WIDTH, yOffset: 0.02, vScale: 7 }),
    new THREE.MeshStandardMaterial({
      // Neutral grey grain, tinted to a dark tarmac tone.
      map: roadTexture,
      color: 0x7d838c,
      roughnessMap: roadTexture,
      roughness: 0.95,
      metalness: 0.02,
    })
  );
  surface.name = 'road-surface';
  group.add(surface);

  const paint = new THREE.MeshStandardMaterial({
    color: 0xe7edf5,
    emissive: 0x2a3446,
    roughness: 0.55,
    metalness: 0.0,
  });

  for (const side of [-1, 1]) {
    const edge = new THREE.Mesh(
      ribbonGeometry(route, {
        halfWidth: EDGE_HALF_WIDTH,
        lateralOffset: side * (ROAD_HALF_WIDTH - EDGE_HALF_WIDTH),
        yOffset: 0.045,
        vScale: 4,
      }),
      paint
    );
    edge.name = side < 0 ? 'road-edge-left' : 'road-edge-right';
    group.add(edge);
  }

  group.add(buildGallery(route));
  return group;
}

export default buildRoad;

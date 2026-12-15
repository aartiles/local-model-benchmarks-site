// src/scenery.js — alpine dusk landmarks (R3): layered mountain
// silhouettes and roadside chalets, built from procedural meshes in
// meters. Everything shares one dusk material palette (defined here so
// src/scene.js can unify the road, terrain and fog with the same
// colors): the mountains are unlit dark bands that fade into the dusk
// fog, the chalets are warm-lit huts with dark gable roofs.
//
// Geometry and material reuse: the mountain rings are three meshes
// (one per depth layer) sharing one material; the chalets share one
// body geometry, one roof geometry and two materials, each placed by
// scaling/rotating from its stage.chalets entry (same route-frame
// convention as the hazard meshes in src/scene.js).

import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, FrontSide, Group, Mesh,
  MeshBasicMaterial, Vector3,
} from '../vendor/three.module.min.js';

// Dusk palette (R3). The sky artwork carries the bright horizon (dimmed
// by scene.js's backgroundIntensity); these are the colors every
// landmark shares so the whole stage reads as one dusk.
export const DUSK = {
  fogColor: 0x1a2036,     // dusk haze the landmarks fade into
  fogNear: 120,
  fogFar: 620,
  roadColor: 0x6b7280,    // asphalt tinted by the low light (pre-texture fallback)
  terrainColor: 0x161d2a, // spruce-dark slopes, dusk-slate so they meet the fog (T049)
  groundColor: 0x080c14,  // valley floor in shadow
  mountainColors: [0x2c3554, 0x1e2742, 0x131a30], // far -> near layers
  chaletWallColor: 0x8a6a48,
  chaletRoofColor: 0x23283a,
  chaletWindowColor: 0xffb45e, // lit windows against the dusk
  galleryRoofColor: 0x1c2233,   // dark snow-shed slab against the dusk sky
  gallerySupportColor: 0x5c5a52, // weathered concrete portals at low light
};

// Mountain rings (R3): jagged silhouette bands around the viewer.
// buildMountainRings(stage) returns { group, layers } where `group`
// holds one mesh per layer (far to near) and `layers[i]` is
// { color, minRadius, maxRadius, mesh } for the T012 check. Each ring
// is a closed ribbon: a fixed base height at its bottom edge and a
// jagged, seeded skyline at its top, so the layers overlap and read as
// receding mountain ranges. Rings are built around the origin and
// scene.js keeps group.position tracking the camera in x/z, so the
// ranges always surround the road; radii (230-640 m) sit inside
// CAMERA_FAR and spread across the fog range for layered depth. The
// base y stays below the valley floor plane (minY - 12).
const RING_SEGMENTS = 160;
const RING_BASE_Y = -30; // below the valley floor plane (minY - 12)

function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RING_LAYERS = [
  { seed: 4401, minRadius: 520, maxRadius: 640, baseHeight: 120, peaks: 9, jag: 0.5 },
  { seed: 5502, minRadius: 360, maxRadius: 450, baseHeight: 85, peaks: 13, jag: 0.7 },
  { seed: 6603, minRadius: 230, maxRadius: 300, baseHeight: 55, peaks: 17, jag: 0.9 },
];

function buildRingGeometry(layer) {
  const rand = mulberry32(layer.seed);
  // Skyline: a sum of seeded sine harmonics plus per-vertex noise, so
  // the crest has a handful of dominant peaks and jagged shoulders.
  const phases = [];
  for (let k = 0; k < 3; k++) {
    phases.push({ freq: layer.peaks * (1 + k), phase: rand() * Math.PI * 2, amp: 1 / (k + 1) });
  }
  const positions = [];
  const indices = [];
  for (let i = 0; i <= RING_SEGMENTS; i++) {
    const theta = (i / RING_SEGMENTS) * Math.PI * 2;
    const radius = layer.minRadius
      + (layer.maxRadius - layer.minRadius) * (0.5 + 0.5 * Math.cos(theta * 2 + phases[0].phase));
    let crest = 0;
    for (const p of phases) crest += Math.sin(theta * p.freq + p.phase) * p.amp;
    crest = crest / (1 + 1 / 2 + 1 / 3); // normalize to [-1, 1]
    const height = layer.baseHeight * (1 + layer.jag * 0.45 * crest)
      + layer.baseHeight * layer.jag * 0.12 * rand();
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    positions.push(x, RING_BASE_Y, z, x, height, z);
  }
  for (let i = 0; i < RING_SEGMENTS; i++) {
    const a = i * 2, b = i * 2 + 1, c = i * 2 + 3, d = i * 2 + 2;
    // Outward-facing quads (viewed from inside the ring, the route
    // side, this is CCW).
    indices.push(a, b, c, a, c, d);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export function buildMountainRings(stage) {
  const group = new Group();
  group.name = 'mountain-rings';
  const layers = [];
  for (const spec of RING_LAYERS) {
    const layerMaterial = new MeshBasicMaterial({
      side: DoubleSide, fog: true, color: DUSK.mountainColors[layers.length],
    });
    const mesh = new Mesh(buildRingGeometry(spec), layerMaterial);
    mesh.name = `mountain-layer-${layers.length}`;
    mesh.frustumCulled = false; // the camera always sits inside every ring
    group.add(mesh);
    layers.push({
      color: DUSK.mountainColors[layers.length],
      minRadius: spec.minRadius,
      maxRadius: spec.maxRadius,
      mesh,
    });
  }
  return { group, layers };
}

// Chalets (R3): one Group per stage.chalets entry, named by its id.
// The body is a unit box (x/z span +/-1, base at y=0) scaled to the
// footprint; the roof is a triangular prism (unit span/height) scaled
// to the gable; two lit windows are a shared thin box scaled into the
// road-facing wall. Geometry and materials are built once and reused.
const chaletParts = {
  bodyGeometry: null,
  roofGeometry: null,
  windowGeometry: null,
  wallMaterial: null,
  roofMaterial: null,
  windowMaterial: null,
};

function ensureChaletParts() {
  if (chaletParts.bodyGeometry) return chaletParts;
  const body = new BufferGeometry();
  {
    // Unit box, x/z spanning +/-1, base at y=0. Winding is CCW seen
    // from OUTSIDE each face (outward normals), so FrontSide materials
    // show the near wall to a viewer on the road — a ray from the road
    // hits the road-facing wall first, not the far one.
    const v = [
      -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, // bottom ring
      -1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, 1, // top ring
    ];
    const idx = [
      0, 1, 2, 0, 2, 3,        // bottom (normal -y)
      4, 6, 5, 4, 7, 6,        // top (normal +y)
      0, 5, 1, 0, 4, 5,        // -z face
      1, 6, 2, 1, 5, 6,        // +x face
      2, 7, 3, 2, 6, 7,        // +z face
      3, 4, 0, 3, 7, 4,        // -x face
    ];
    body.setAttribute('position', new Float32BufferAttribute(v, 3));
    body.setIndex(idx);
    body.computeBoundingSphere();
  }
  const roof = new BufferGeometry();
  {
    // Triangular prism: base x/z spanning +/-1, y from 0 to 1. The
    // ridge runs along local x (so scaling z by width/2 makes the
    // gable slope across the chalet's short axis).
    const v = [
      -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, // base ring
      -1, 1, 0, 1, 1, 0,                       // ridge
    ];
    const idx = [
      0, 1, 2, 0, 2, 3,   // base
      0, 4, 5, 0, 5, 1,   // -z slope
      2, 5, 4, 2, 4, 3,   // +z slope
      0, 3, 4, 1, 5, 2,   // gable ends (winding irrelevant, DoubleSide)
    ];
    roof.setAttribute('position', new Float32BufferAttribute(v, 3));
    roof.setIndex(idx);
    roof.computeBoundingSphere();
  }
  chaletParts.bodyGeometry = body;
  chaletParts.roofGeometry = roof;
  // Windows reuse the body box, scaled thin and lifted off the wall.
  chaletParts.windowGeometry = body;
  chaletParts.wallMaterial = new MeshBasicMaterial({ color: DUSK.chaletWallColor, side: FrontSide, fog: true });
  chaletParts.roofMaterial = new MeshBasicMaterial({ color: DUSK.chaletRoofColor, side: DoubleSide, fog: true });
  chaletParts.windowMaterial = new MeshBasicMaterial({ color: DUSK.chaletWindowColor, side: FrontSide, fog: false });
  return chaletParts;
}

// The route-frame transform used for a chalet part: with rotation.y =
// -heading the mesh's local +x maps to the route forward and local +z
// to -right (same convention as the hazard meshes in src/scene.js).
export function chaletTransform(stage, chalet) {
  const pose = stage.poseAt(chalet.s);
  const at = stage.pointAt(chalet.s, chalet.lateral);
  return {
    position: new Vector3(at.x, at.y - chalet.drop, at.z),
    heading: pose.heading,
  };
}

// Foundation box for one chalet: the base plane sits at the skirt drop
// of the ROAD-SIDE (inner) edge, but the ground keeps falling to
// `outerDrop` across the footprint, so the walls would hang above the
// terrain on the downhill side. The foundation is the same unit box
// (reused geometry) scaled down from the base plane to below the
// lowest terrain across the footprint: the outer-edge drop plus a
// burial margin covering the route grade over half the chalet length
// (max grade 0.09 * max half-length ~4.5 m < 0.45 m).
export function chaletFoundationHeight(chalet) {
  return Math.max(0, chalet.outerDrop - chalet.drop) + 0.6; // buried
}

export function buildChaletMeshes(stage) {
  const parts = ensureChaletParts();
  const meshes = [];
  for (const chalet of stage.chalets) {
    const { position, heading } = chaletTransform(stage, chalet);
    const group = new Group();
    group.name = chalet.id;
    group.position.copy(position);
    group.rotation.y = -heading;

    const body = new Mesh(parts.bodyGeometry, parts.wallMaterial);
    body.scale.set(chalet.length / 2, chalet.wallHeight, chalet.width / 2);
    const roof = new Mesh(parts.roofGeometry, parts.roofMaterial);
    roof.position.y = chalet.wallHeight;
    roof.scale.set(chalet.length / 2 + 0.3, chalet.roofRise, chalet.width / 2 + 0.3);
    // Foundation: fills from the base plane down to the terrain under
    // the downhill (outer) edge so no corner hangs above the slope.
    const foundationH = chaletFoundationHeight(chalet);
    const foundation = new Mesh(parts.bodyGeometry, parts.wallMaterial);
    foundation.position.y = -foundationH;
    foundation.scale.set(chalet.length / 2, foundationH, chalet.width / 2);
    group.add(body, roof, foundation);

    // Two lit windows on the road-facing wall. With rotation.y =
    // -heading, local +z maps to -right: for a positive-lateral
    // chalet (right of the road) the centerline lies toward -right,
    // so the road-facing wall is local +z; for a negative-lateral
    // chalet it is local -z. The group rotation keeps them road-side
    // either way.
    const side = Math.sign(chalet.lateral) || 1;
    for (const offset of [-0.3, 0.3]) {
      const win = new Mesh(parts.windowGeometry, parts.windowMaterial);
      const wallZ = (side > 0 ? 1 : -1) * (chalet.width / 2 + 0.02);
      win.position.set(offset * chalet.length, chalet.wallHeight * 0.55, wallZ);
      win.scale.set(chalet.length * 0.12, chalet.wallHeight * 0.22, 0.05);
      group.add(win);
    }
    group.userData.chalet = chalet;
    meshes.push(group);
  }
  return meshes;
}

// Avalanche gallery (R3, T034): an open-sided snow shed the road
// passes under, built from stage.gallery in the same route-frame
// convention as the chalets (rotation.y = -heading, local +x = route
// forward, local +z = -right). The roof is one closed slab ribbon
// whose underside tracks centerline elevation + roofClearance, so it
// follows the route's actual grade and direction; columns and
// cross-beams reuse the chalet unit box. Columns stand outside the
// pavement on the skirt (base buried 0.2 m below the local terrain
// height), the sides between them stay open, and the beams sit under
// the roof well above the lane. One material pair, built once.
const galleryParts = {
  columnGeometry: null, // reused chalet unit box (base at y=0)
  roofMaterial: null,
  supportMaterial: null,
};

function ensureGalleryParts() {
  if (galleryParts.roofMaterial) return galleryParts;
  galleryParts.columnGeometry = ensureChaletParts().bodyGeometry;
  galleryParts.roofMaterial = new MeshBasicMaterial({
    color: DUSK.galleryRoofColor, side: DoubleSide, fog: true,
  });
  galleryParts.supportMaterial = new MeshBasicMaterial({
    color: DUSK.gallerySupportColor, side: FrontSide, fog: true,
  });
  return galleryParts;
}

// Closed roof slab along the gallery: one 4-vertex ring per sampled s
// (top-left, top-right, bottom-right, bottom-left in (lateral, y)),
// lofted between consecutive rings and capped at both ends. Heights
// come from poseAt(s).y, so the slab rides the route elevation.
function buildGalleryRoofGeometry(stage) {
  const g = stage.gallery;
  const positions = [];
  const indices = [];
  const rings = [];
  let ringIndex = 0;
  for (let s = g.sStart; s <= g.sEnd + 0.01; s += 2) {
    const ss = Math.min(s, g.sEnd);
    const yTop = stage.poseAt(ss).y + g.roofClearance + g.roofThickness;
    const yBot = stage.poseAt(ss).y + g.roofClearance;
    const outer = stage.pointAt(ss, g.roofHalfWidth);
    const inner = stage.pointAt(ss, -g.roofHalfWidth);
    const base = ringIndex * 4;
    positions.push(
      inner.x, yTop, inner.z,
      outer.x, yTop, outer.z,
      outer.x, yBot, outer.z,
      inner.x, yBot, inner.z,
    );
    rings.push(base);
    if (rings.length > 1) {
      const p = rings[rings.length - 2]; // previous ring
      // Four side quads between the rings (DoubleSide material, so
      // winding only affects normals, not visibility).
      for (let e = 0; e < 4; e++) {
        const a = p + e, b = p + (e + 1) % 4;
        const c = base + (e + 1) % 4, d = base + e;
        indices.push(a, b, c, a, c, d);
      }
    }
    ringIndex++;
  }
  // End caps.
  const first = rings[0];
  indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  const last = rings[rings.length - 1];
  indices.push(last, last + 2, last + 1, last, last + 3, last + 2);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export function buildGalleryMeshes(stage) {
  const parts = ensureGalleryParts();
  const g = stage.gallery;
  const group = new Group();
  group.name = 'avalanche-gallery';

  const roof = new Mesh(buildGalleryRoofGeometry(stage), parts.roofMaterial);
  roof.name = 'gallery-roof';
  group.add(roof);

  // Column stations every supportSpacing meters, sStart..sEnd.
  let station = 0;
  for (let s = g.sStart; s <= g.sEnd + 0.01; s += g.supportSpacing) {
    const ss = Math.min(s, g.sEnd);
    const pose = stage.poseAt(ss);
    const roofY = pose.y + g.roofClearance; // slab underside
    for (const side of [-1, 1]) {
      const lateral = side * g.supportLateral;
      const at = stage.pointAt(ss, lateral);
      const baseY = pose.y - stage.skirt.dropAt(lateral) - 0.2; // buried
      const column = new Mesh(parts.columnGeometry, parts.supportMaterial);
      column.name = `gallery-column-${station}-${side > 0 ? 'right' : 'left'}`;
      column.position.set(at.x, baseY, at.z);
      column.rotation.y = -pose.heading;
      column.scale.set(g.supportHalfLength, roofY - baseY, g.supportHalfWidth);
      group.add(column);
    }
    // Cross-beam under the roof, spanning between the column centers.
    const beam = new Mesh(parts.columnGeometry, parts.supportMaterial);
    beam.name = `gallery-beam-${station}`;
    const center = stage.pointAt(ss, 0);
    beam.position.set(center.x, roofY - g.beamDepth, center.z);
    beam.rotation.y = -pose.heading;
    beam.scale.set(g.supportHalfLength, g.beamDepth,
      g.supportLateral + g.supportHalfWidth + 0.2);
    group.add(beam);
    station++;
  }
  group.userData.gallery = g;
  return group;
}

// src/stage.js — the playable scene: asphalt ribbon, dusk sky dome, lights,
// and the alpine scenery of R2 (spruce forest, mountain silhouettes, chalets,
// open-sided avalanche gallery).
//
// buildStage(scene, road, assets) adds the named groups "road", "sky",
// "lighting", "spruce", "mountains", "chalets" and "avalanche-gallery" under
// one "stage" group and returns them. Hazards (T009) are filled in later.
import * as THREE from "../vendor/three.module.min.js";
import { mergeGeometries } from "../vendor/BufferGeometryUtils.js";
import { CFG } from "./config.js";
import { checkpointPositions } from "./timing.js";

/** Metres of road per ribbon row: 3.2 km -> ~1280 rows, one mesh. */
const ROW_STEP_M = 2.5;
/** Metres of road one grain tile covers (the texture is 512px square). */
const GRAIN_TILE_M = 4.5;
/** Dusk asphalt tint: the grain is bright, so the road is darkened to read as tarmac. */
const ASPHALT_TINT = 0x5c6478;

// ---- scenery (R2) ----------------------------------------------------------
/** Half the road width; nothing is planted closer than this to the centerline. */
const ROAD_HALF_M = CFG.ROAD_WIDTH_M / 2;
/** Spruce billboards start this far from the centerline (shoulder + verge). */
const SPRUCE_MIN_LATERAL_M = 5.5;
const SPRUCE_MAX_LATERAL_M = 26;
/** Chalets are set back past the trees so they read as a hamlet on the verge. */
const CHALET_MIN_LATERAL_M = 12;
const CHALET_MAX_LATERAL_M = 30;
/** Ridge silhouettes: metres of route each ridge straddles, and its setback. */
const MOUNTAIN_STEP_S = 400;
const MOUNTAIN_SETBACK_M = 230;
/** Underside of the gallery roof, metres above the local road surface. */
const GALLERY_CLEARANCE_M = 5.6;
/** Gallery roof reaches this far past each shoulder (the sides stay open). */
const GALLERY_ROOF_OVERHANG_M = 1.6;
const GALLERY_COLUMN_LATERAL_M = ROAD_HALF_M + 0.9;
const GALLERY_COLUMN_STEP_M = 12;
/** Lit chalet windows: warm lamp glow, bright enough to read as lit. */
const WINDOW_GLOW = 0xffc46b;

/** Deterministic PRNG (mulberry32) so every boot plants the same pass. */
function rng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shortest signed angle from a to b (radians). */
function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * One ribbon of triangles swept along the centerline, UVs repeating the grain.
 * @param {import("./road.js").Road} road
 */
function buildRoadGeometry(road) {
  const rows = Math.max(2, Math.ceil(road.length / ROW_STEP_M) + 1);
  const half = CFG.ROAD_WIDTH_M / 2;
  const positions = new Float32Array(rows * 2 * 3);
  const uvs = new Float32Array(rows * 2 * 2);
  const indices = new Uint32Array((rows - 1) * 6);

  for (let i = 0; i < rows; i++) {
    const s = Math.min(i * ROW_STEP_M, road.length);
    const p = road.sample(s);
    // left of travel = up x ground direction (same convention as road.pointAt)
    const lx = p.dirZ;
    const lz = -p.dirX;
    const o = i * 6;
    positions[o] = p.x + lx * half;
    positions[o + 1] = p.y;
    positions[o + 2] = p.z + lz * half;
    positions[o + 3] = p.x - lx * half;
    positions[o + 4] = p.y;
    positions[o + 5] = p.z - lz * half;

    const u = i * 4;
    const tileU = CFG.ROAD_WIDTH_M / GRAIN_TILE_M;
    uvs[u] = 0;
    uvs[u + 1] = s / GRAIN_TILE_M;
    uvs[u + 2] = tileU;
    uvs[u + 3] = s / GRAIN_TILE_M;
  }

  for (let i = 0; i < rows - 1; i++) {
    const a = i * 2;
    const o = i * 6;
    indices[o] = a;
    indices[o + 1] = a + 1;
    indices[o + 2] = a + 2;
    indices[o + 3] = a + 1;
    indices[o + 4] = a + 3;
    indices[o + 5] = a + 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Spruce forest: one `InstancedMesh` per supplied texture (3 draw calls for
 * the whole forest). Each instance is a single quad billboarded to face the
 * camera plane at build time, planted only outside the road shoulder.
 * @param {import("./road.js").Road} road
 * @param {THREE.Texture[]} textures the three spruce-*.webp maps
 * @param {THREE.Vector3} eye camera position the billboards are squared to
 */
function buildSpruce(road, textures, eye) {
  const group = new THREE.Group();
  group.name = "spruce";
  const count = Math.max(CFG.SPRUCE_COUNT, 200);
  const rand = rng(0x507275);
  const perTexture = Math.ceil(count / textures.length);

  const meshes = textures.map((tex, ti) => {
    const material = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      map: tex || null,
      transparent: false,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    material.name = `spruce-material-${ti}`;
    // one quad, its bottom edge on the local origin so scaling grows the tree up
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(geometry, material, perTexture);
    mesh.name = `spruce-billboards-${ti}`;
    mesh.frustumCulled = false; // instances span the whole route
    return mesh;
  });

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const jitter = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const plusZ = new THREE.Vector3(0, 0, 1);
  const dir = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const used = meshes.map(() => 0);
  const span = SPRUCE_MAX_LATERAL_M - SPRUCE_MIN_LATERAL_M;
  // spread the forest over the whole route, whatever the count is tuned to
  const first = 40;
  const last = Math.max(first + 20, road.length - 40);
  const step = Math.max(1, (last - first) / count);

  let placed = 0;
  for (let i = 0; i < count; i++) {
    const s = Math.min(last, first + i * step + rand() * step * 1.2);
    const side = rand() < 0.5 ? -1 : 1;
    const lateral = side * (SPRUCE_MIN_LATERAL_M + rand() * span);
    const at = road.pointAt(s, lateral);
    pos.set(at.x, at.y, at.z);

    // billboard: the plane's +z normal points at the camera, tree up stays up
    dir.set(eye.x - pos.x, 0, eye.z - pos.z);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    q.setFromUnitVectors(plusZ, dir);
    jitter.setFromAxisAngle(up, (rand() - 0.5) * 0.3);
    q.multiply(jitter);

    const height = 7 + rand() * 9;
    scale.set(height * (0.45 + rand() * 0.15), height, 1);
    const mesh = meshes[i % meshes.length];
    m4.compose(pos, q, scale);
    mesh.setMatrixAt(used[i % meshes.length], m4);
    used[i % meshes.length] += 1;
    placed += 1;
  }

  meshes.forEach((mesh, mi) => {
    mesh.count = used[mi];
    mesh.instanceMatrix.needsUpdate = true;
    mesh.updateMatrixWorld(true);
    group.add(mesh);
  });
  return { group, count: placed };
}

/**
 * Mountain silhouettes: large unlit dark ridges far off the route, against the
 * sky. `fog: false` keeps them readable through the dusk fog, which is what a
 * silhouette needs (they are the horizon, not nearby geometry).
 * @param {import("./road.js").Road} road
 */
function buildMountains(road) {
  const group = new THREE.Group();
  group.name = "mountains";
  const rand = rng(0x4f756e);
  const material = new THREE.MeshBasicMaterial({ color: 0x2a3454, fog: false });
  material.name = "mountain-silhouette";

  const ridges = Math.max(3, Math.round(road.length / MOUNTAIN_STEP_S));
  for (let r = 0; r < ridges; r++) {
    const s = (r + 0.5) * MOUNTAIN_STEP_S;
    const anchor = road.sample(Math.min(s, road.length));
    const side = r % 2 === 0 ? 1 : -1;
    // ground frame of the road at s: forward, left, up
    const fx = anchor.dirX;
    const fz = anchor.dirZ;
    const lx = anchor.dirZ;
    const lz = -anchor.dirX;
    const along = (rand() - 0.5) * 260;
    const back = MOUNTAIN_SETBACK_M + rand() * 190;
    const ox = anchor.x + fx * along + lx * side * back;
    const oz = anchor.z + fz * along + lz * side * back;
    const baseY = anchor.y - 30 - rand() * 25;
    const width = 380 + rand() * 260;
    const depth = 150 + rand() * 120;
    const height = 190 + rand() * 150;

    const positions = [];
    const apexes = [];
    const peaks = 3 + Math.floor(rand() * 3);
    for (let p = 0; p <= peaks; p++) {
      const t = p / peaks;
      const x = (t - 0.5) * width;
      const isEdge = p === 0 || p === peaks;
      const h = isEdge ? height * (0.25 + rand() * 0.15) : height * (0.6 + rand() * 0.4);
      apexes.push([x, h, (rand() - 0.5) * depth * 0.4]);
    }
    // two rows of triangles: front slope from a ground edge to the ridge line
    const halfD = depth / 2;
    for (let p = 0; p < peaks; p++) {
      const a = apexes[p];
      const b = apexes[p + 1];
      const push = (v) => positions.push(v[0], v[1], v[2]);
      push([a[0], 0, -halfD]);
      push([b[0], 0, -halfD]);
      push([a[0], a[1], a[2]]);
      push([b[0], 0, -halfD]);
      push([b[0], b[1], b[2]]);
      push([a[0], a[1], a[2]]);
      // a back slope so the ridge has volume when the road bends to look at it
      push([a[0], a[1], a[2]]);
      push([b[0], b[1], b[2]]);
      push([a[0], 0, halfD]);
      push([b[0], b[1], b[2]]);
      push([b[0], 0, halfD]);
      push([a[0], 0, halfD]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `mountain-ridge-${r}`;
    mesh.position.set(ox, baseY, oz);
    // the ridge front (local -z) looks back at the road, so local +z points out
    mesh.rotation.y = Math.atan2(side * lx, side * lz) + (rand() - 0.5) * 0.4;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return { group, count: group.children.length };
}

/**
 * Chalets: procedural body + roof prism + a few glowing windows, merged into
 * one geometry per chalet (one draw call each) plus one shared window mesh.
 * @param {import("./road.js").Road} road
 */
function buildChalets(road) {
  const group = new THREE.Group();
  group.name = "chalets";
  const rand = rng(0x636861);
  const wallMat = new THREE.MeshLambertMaterial({ color: 0x4b3a2c });
  wallMat.name = "chalet-walls";
  const roofMat = new THREE.MeshLambertMaterial({ color: 0x232a3d });
  roofMat.name = "chalet-roof";
  const windowMat = new THREE.MeshBasicMaterial({ color: WINDOW_GLOW, fog: false });
  windowMat.name = "chalet-window";

  const count = Math.max(CFG.CHALET_COUNT, 4);
  const step = (road.length - 240) / count;
  for (let i = 0; i < count; i++) {
    const s = 120 + i * step + rand() * step * 0.6;
    const side = rand() < 0.5 ? -1 : 1;
    const lateral = side * (CHALET_MIN_LATERAL_M + rand() * (CHALET_MAX_LATERAL_M - CHALET_MIN_LATERAL_M));
    const at = road.pointAt(s, lateral);

    const w = 5 + rand() * 3.5;
    const d = 4 + rand() * 2.5;
    const h = 3 + rand() * 1.6;
    const roofH = 2 + rand() * 0.8;
    const body = new THREE.BoxGeometry(w, h, d);
    body.translate(0, h / 2, 0);
    // roof prism: a 4-sided cone (pyramid) sat on top of the body. Kept as its
    // own mesh (its own colour) and NOT merged into the body, or the two would
    // draw the same faces on top of each other and z-fight.
    const roof = new THREE.ConeGeometry(1, 1, 4);
    roof.rotateY(Math.PI / 4);
    roof.scale(w * 0.85, roofH, d * 0.95);
    roof.translate(0, h + roofH / 2 - 0.1, 0);

    const chalet = new THREE.Group();
    chalet.name = `chalet-${String(i).padStart(2, "0")}`;
    const walls = new THREE.Mesh(body, wallMat);
    walls.name = "chalet-body";
    const roofMesh = new THREE.Mesh(roof, roofMat);
    roofMesh.name = "chalet-roof";
    chalet.add(walls, roofMesh);

    // lit windows on the road-facing wall
    const faces = [];
    const rows = [1.1, h - 1.0];
    const cols = 2 + (rand() < 0.5 ? 1 : 0);
    for (const y of rows) {
      for (let c = 0; c < cols; c++) {
        const gx = (c - (cols - 1) / 2) * (w / (cols + 0.5));
        const pane = new THREE.PlaneGeometry(0.7, 0.8);
        faces.push(pane.translate(gx, y, d / 2 + 0.03));
      }
    }
    const windows = new THREE.Mesh(mergeGeometries(faces, false), windowMat);
    windows.name = "chalet-windows";
    faces.forEach((g) => g.dispose());
    chalet.add(windows);

    chalet.position.set(at.x, at.y, at.z);
    // local +z (the windowed wall) looks back at the centerline
    const line = road.sample(s);
    chalet.rotation.y = Math.atan2(line.x - at.x, line.z - at.z);
    group.add(chalet);
  }
  return { group, count: group.children.length };
}

/**
 * Open-sided avalanche gallery: a snow-shed roof on two rows of columns over
 * an arc-length window of the centerline. Deliberately no `gallery-wall*`
 * children — the sides are open (R2).
 * @param {import("./road.js").Road} road
 */
function buildGallery(road) {
  const group = new THREE.Group();
  group.name = "avalanche-gallery";
  const startS = Math.min(CFG.GALLERY_START_S, road.length - 120);
  const endS = Math.min(CFG.GALLERY_END_S, road.length);

  const roofMat = new THREE.MeshLambertMaterial({ color: 0x39435e });
  roofMat.name = "gallery-roof-material";
  const beamMat = new THREE.MeshLambertMaterial({ color: 0x6b5236 });
  beamMat.name = "gallery-timber-material";

  // ---- roof: one slab per 10 m of arc, merged into a single mesh ----------
  const roofParts = [];
  const stepS = 10;
  for (let s = startS; s < endS - 0.01; s += stepS) {
    const a = road.sample(s);
    const b = road.sample(Math.min(s + stepS, endS));
    const mid = road.sample((s + Math.min(s + stepS, endS)) / 2);
    const len = Math.hypot(b.x - a.x, b.z - a.z) * 1.06;
    const width = CFG.ROAD_WIDTH_M + 2 * GALLERY_ROOF_OVERHANG_M;
    const slab = new THREE.BoxGeometry(width, 0.55, len);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    slab.rotateY(yaw);
    roofParts.push(slab.translate(mid.x, mid.y + GALLERY_CLEARANCE_M, mid.z));
  }
  const roof = new THREE.Mesh(mergeGeometries(roofParts, false), roofMat);
  roof.name = "gallery-roof";
  roofParts.forEach((g) => g.dispose());
  group.add(roof);

  // ---- columns + eave beams: one InstancedMesh each -----------------------
  const spots = [];
  for (let s = startS; s <= endS + 0.01; s += GALLERY_COLUMN_STEP_M) {
    const at = road.pointAt(Math.min(s, road.length), GALLERY_COLUMN_LATERAL_M);
    const bt = road.pointAt(Math.min(s, road.length), -GALLERY_COLUMN_LATERAL_M);
    spots.push(at, bt);
  }

  const columnGeo = new THREE.CylinderGeometry(0.34, 0.44, GALLERY_CLEARANCE_M, 8);
  columnGeo.translate(0, GALLERY_CLEARANCE_M / 2, 0);
  const columns = new THREE.InstancedMesh(columnGeo, beamMat, spots.length);
  columns.name = "gallery-columns";
  columns.frustumCulled = false;

  const beamGeo = new THREE.BoxGeometry(0.4, 0.5, CFG.ROAD_WIDTH_M + 2 * GALLERY_ROOF_OVERHANG_M);
  const beams = new THREE.InstancedMesh(beamGeo, beamMat, spots.length / 2);
  beams.name = "gallery-beams";
  beams.frustumCulled = false;

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const plusZ = new THREE.Vector3(0, 0, 1);
  const one = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < spots.length; i++) {
    const at = spots[i];
    p.set(at.x, at.y, at.z);
    q.setFromAxisAngle(up, at.heading);
    m4.compose(p, q, one);
    columns.setMatrixAt(i, m4);
    if (i % 2 === 0) {
      const other = spots[i + 1];
      fwd.set(other.x - at.x, 0, other.z - at.z).normalize();
      q.setFromUnitVectors(plusZ, fwd);
      m4.compose(
        p.set((at.x + other.x) / 2, at.y + GALLERY_CLEARANCE_M - 0.35, (at.z + other.z) / 2),
        q,
        one
      );
      beams.setMatrixAt(i / 2, m4);
    }
  }
  columns.instanceMatrix.needsUpdate = true;
  beams.instanceMatrix.needsUpdate = true;
  group.add(columns, beams);

  return {
    group,
    window: { startS, endS },
    children: group.children.map((c) => c.name),
  };
}

/** Gate posts stand outside the painted edge and clear of the gallery columns. */
const GATE_POST_LATERAL_M = ROAD_HALF_M + 1.5;
/** Metres above the local road surface the banner hangs. */
const GATE_HEIGHT_M = 5.0;
/** Banner height; the finish banner is taller so it reads as the line. */
const GATE_BANNER_H_M = 1.15;

/**
 * The four checkpoint gates of R15: a pair of posts and a banner across the
 * road at each gate, the last one being the finish. They live in their own
 * "checkpoints" group so the road, spruce and chalet mesh counts stay put.
 *
 * @param {import("./road.js").Road} road
 * @param {number[]} positions arc lengths, increasing, last = the route end
 */
function buildCheckpoints(road, positions) {
  const group = new THREE.Group();
  group.name = "checkpoints";

  const postMat = new THREE.MeshLambertMaterial({ color: 0x2b3452 });
  postMat.name = "gate-post-material";
  const splitMat = new THREE.MeshLambertMaterial({ color: 0xffb44a, side: THREE.DoubleSide });
  splitMat.name = "gate-split-material";
  const finishMat = new THREE.MeshLambertMaterial({ color: 0xf3f5fa, side: THREE.DoubleSide });
  finishMat.name = "gate-finish-material";

  const postGeo = new THREE.CylinderGeometry(0.17, 0.22, GATE_HEIGHT_M, 8);
  postGeo.translate(0, GATE_HEIGHT_M / 2, 0);
  const last = positions.length - 1;

  positions.forEach((s, i) => {
    const isFinish = i === last;
    const gate = new THREE.Group();
    gate.name = isFinish ? "gate-finish" : `gate-${i + 1}`;
    gate.userData.s = s;
    gate.userData.index = i + 1;
    gate.userData.finish = isFinish;

    for (const side of [GATE_POST_LATERAL_M, -GATE_POST_LATERAL_M]) {
      const p = road.pointAt(s, side);
      const post = new THREE.Mesh(postGeo, postMat);
      post.name = "gate-post";
      post.position.set(p.x, p.y, p.z);
      gate.add(post);
    }

    // the banner spans across the road, facing the oncoming car
    const mid = road.sample(s);
    const h = isFinish ? GATE_BANNER_H_M * 1.6 : GATE_BANNER_H_M;
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(2 * GATE_POST_LATERAL_M, h),
      isFinish ? finishMat : splitMat
    );
    banner.name = isFinish ? "finish-banner" : "gate-banner";
    banner.position.set(mid.x, mid.y + GATE_HEIGHT_M - h / 2, mid.z);
    banner.rotation.y = mid.heading;
    gate.add(banner);

    group.add(gate);
  });

  return { group, count: group.children.length, positions: positions.slice() };
}

// ---- hazards (R16) ----------------------------------------------------------
// Cones and barriers live in their own "hazards" group: the road, spruce and
// chalet mesh counts are pinned by the T004/T005 checks, so nothing here may
// join those groups. The layout is a fixed table, not a random one, so every
// run of the pass has the same hazards and the timed checks stay meaningful.
// Nothing is placed before HAZARD_START_S (the launch straight, which T008
// starts the clock on) or after road.length - HAZARD_END_MARGIN_M.
const HAZARD_START_S = 340;
const HAZARD_END_MARGIN_M = 80;
/** Four cones per cluster, stepping out of the racing line like a real taper. */
const CONE_CLUSTER_COUNT = 4;
const CONE_CLUSTER_SPACING_M = 7;
const CONE_INNER_LATERAL_M = 2.2;
const CONE_CLUSTER_TAPER_M = 0.35;
/** Diagonal tarmac tapers, all in the straights so a cone is never beside a barrier. */
const CONE_CLUSTERS = [
  { s: 520, side: 1 }, { s: 640, side: -1 },
  { s: 1050, side: -1 }, { s: 1180, side: 1 },
  { s: 1560, side: 1 }, { s: 1700, side: -1 },
  { s: 2100, side: -1 }, { s: 2250, side: 1 },
  { s: 2600, side: 1 }, { s: 2760, side: -1 }, { s: 3000, side: 1 },
];
/** Solo cones on the straights, well clear of every other hazard. */
const SOLO_CONES = [
  { s: 700, lateral: 2.2 }, { s: 1250, lateral: -2.3 },
  { s: 1780, lateral: 2.4 }, { s: 2320, lateral: -2.2 },
];
/** Verge cones mark the inside apex of each corner. */
const VERGE_CONE_LATERAL_M = 4.9;
/** A barrier segment every 10 m along the outside of a real corner. */
const BARRIER_MIN_CURVATURE = 0.008;
const BARRIER_SPACING_M = 10;
const BARRIER_LATERAL_M = 3.75;

/**
 * The corner spans of the pass: runs of arc length where |curvature| stays over
 * `minK`. Returns `{ start, end, curvature }` with the strongest curvature in
 * the run, whose sign says which way the road turns.
 */
function cornerRuns(road, minK = BARRIER_MIN_CURVATURE, step = 10) {
  const runs = [];
  let open = null;
  for (let s = 0; s <= road.length + step; s += step) {
    const k = s > road.length ? 0 : road.curvatureAt(s);
    if (Math.abs(k) >= minK) {
      if (!open) open = { start: s, end: s, curvature: k };
      else {
        open.end = s;
        if (Math.abs(k) > Math.abs(open.curvature)) open.curvature = k;
      }
    } else if (open) {
      runs.push(open);
      open = null;
    }
  }
  return runs.filter((r) => r.end - r.start >= 40);
}

/**
 * The cones, barriers and their collision data (R16). `items` is the plain list
 * `CollisionSystem` (src/collision.js) and `__PR.debug.hazards` consume:
 * `{ id, kind, s, lateral, radius }` in the road's own coordinate frame.
 *
 * @param {import("./road.js").Road} road
 */
function buildHazards(road) {
  const items = [];
  const limit = road.length - HAZARD_END_MARGIN_M;
  const push = (kind, s, lateral, radius) => {
    if (s < HAZARD_START_S || s > limit) return;
    items.push({ kind, s, lateral, radius });
  };

  for (const cluster of CONE_CLUSTERS) {
    for (let i = 0; i < CONE_CLUSTER_COUNT; i++) {
      push(
        "cone",
        cluster.s + i * CONE_CLUSTER_SPACING_M,
        cluster.side * (CONE_INNER_LATERAL_M + i * CONE_CLUSTER_TAPER_M),
        CFG.CONE_RADIUS_M
      );
    }
  }

  for (const solo of SOLO_CONES) push("cone", solo.s, solo.lateral, CFG.CONE_RADIUS_M);

  for (const run of cornerRuns(road)) {
    // +curvature turns left, which pushes the car to negative lateral, so the
    // outside of the corner — where the car ends up — is the other way round.
    const outside = -Math.sign(run.curvature);
    for (let s = run.start; s <= run.end; s += BARRIER_SPACING_M) {
      push("barrier", s, outside * BARRIER_LATERAL_M, CFG.BARRIER_RADIUS_M);
    }
    for (const s of [run.start - 12, run.end + 12]) {
      push("cone", s, -outside * VERGE_CONE_LATERAL_M, CFG.CONE_RADIUS_M);
    }
  }

  const cones = items.filter((h) => h.kind === "cone");
  const barriers = items.filter((h) => h.kind === "barrier");
  cones.forEach((h, i) => (h.id = `cone-${i + 1}`));
  barriers.forEach((h, i) => (h.id = `barrier-${i + 1}`));

  const group = new THREE.Group();
  group.name = "hazards";

  const coneGeo = new THREE.ConeGeometry(0.34, 0.72, 12);
  coneGeo.translate(0, 0.36, 0);
  const coneMat = new THREE.MeshLambertMaterial({ color: 0xff7a2f });
  coneMat.name = "hazard-cone-material";
  const barrierGeo = new THREE.BoxGeometry(0.44, 0.95, 2.6);
  barrierGeo.translate(0, 0.475, 0);
  const barrierMat = new THREE.MeshLambertMaterial({ color: 0xc8402f });
  barrierMat.name = "hazard-barrier-material";

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const place = (mesh, list) => {
    list.forEach((h, i) => {
      const at = road.pointAt(h.s, h.lateral);
      p.set(at.x, at.y, at.z);
      q.setFromAxisAngle(up, road.headingAt(h.s));
      m4.compose(p, q, one);
      mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = list.length;
  };

  const coneMesh = new THREE.InstancedMesh(coneGeo, coneMat, Math.max(1, cones.length));
  coneMesh.name = "hazard-cones";
  place(coneMesh, cones);
  const barrierMesh = new THREE.InstancedMesh(barrierGeo, barrierMat, Math.max(1, barriers.length));
  barrierMesh.name = "hazard-barriers";
  place(barrierMesh, barriers);
  group.add(coneMesh, barrierMesh);

  return { group, items, counts: { cones: cones.length, barriers: barriers.length } };
}

/**
 * Assemble the stage and add it to the scene.
 * @param {THREE.Scene} scene
 * @param {import("./road.js").Road} road
 * @param {{textures:{sky?:THREE.Texture, road?:THREE.Texture, spruce?:THREE.Texture[]}}|null} [assets]
 *        resolved loadAssets(); pass null/undefined for an untextured fallback.
 * @param {THREE.WebGLRenderer} [renderer] used only to raise texture anisotropy
 * @returns {{root:THREE.Group, groups:Object<string,THREE.Group>,
 *            meshes:Object, counts:Object, gallery:{startS:number,endS:number,children:string[]},
 *            hazards:Array, update:(pos:{x:number,y:number,z:number})=>void}}
 */
export function buildStage(scene, road, assets = null, renderer = null) {
  const textures = (assets && assets.textures) || {};
  const root = new THREE.Group();
  root.name = "stage";

  // ---- asphalt ribbon ------------------------------------------------------
  const roadGroup = new THREE.Group();
  roadGroup.name = "road";
  const grain = textures.road || null;
  if (grain) {
    grain.wrapS = THREE.RepeatWrapping;
    grain.wrapT = THREE.RepeatWrapping;
    if (renderer) grain.anisotropy = renderer.capabilities.getMaxAnisotropy();
  }
  const surface = new THREE.Mesh(
    buildRoadGeometry(road),
    new THREE.MeshLambertMaterial({
      color: grain ? ASPHALT_TINT : 0x3a4258,
      map: grain,
    })
  );
  surface.name = "road-surface";
  roadGroup.add(surface);
  root.add(roadGroup);

  // ---- dusk sky dome -------------------------------------------------------
  const skyGroup = new THREE.Group();
  skyGroup.name = "sky";
  const skyTex = textures.sky || null;
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(900, 32, 18),
    new THREE.MeshBasicMaterial({
      color: skyTex ? 0xffffff : CFG.DUSK_SKY_COLOR,
      map: skyTex,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  dome.name = "sky-dome";
  dome.renderOrder = -1;
  skyGroup.add(dome);
  root.add(skyGroup);

  // ---- dusk lighting -------------------------------------------------------
  const lighting = new THREE.Group();
  lighting.name = "lighting";
  const hemi = new THREE.HemisphereLight(0x7089c9, 0x141c30, 1.5);
  hemi.name = "dusk-hemisphere";
  const sun = new THREE.DirectionalLight(0xffb46b, 2.1);
  sun.name = "dusk-sun";
  sun.position.set(-140, 52, 300);
  const fill = new THREE.AmbientLight(CFG.DUSK_FOG_COLOR, 0.55);
  fill.name = "dusk-fill";
  lighting.add(hemi, sun, fill);
  root.add(lighting);

  // ---- alpine scenery (R2): spruce, mountains, chalets, gallery -----------
  // Billboards are squared to wherever the camera starts; the sky dome follows
  // the viewer, so the forest keeps facing the road as the pass curves.
  const eye = new THREE.Vector3(0, 3.4, -10);
  const spruceTex =
    Array.isArray(textures.spruce) && textures.spruce.length === 3
      ? textures.spruce
      : [null, null, null]; // untextured fallback: still three billboard meshes
  const spruce = buildSpruce(road, spruceTex, eye);
  root.add(spruce.group);

  const mountains = buildMountains(road);
  root.add(mountains.group);

  const chalets = buildChalets(road);
  root.add(chalets.group);

  const gallery = buildGallery(road);
  root.add(gallery.group);

  // ---- the four checkpoint gates (R15): splits + the finish line -----------
  const gates = buildCheckpoints(road, checkpointPositions(road));
  root.add(gates.group);

  // ---- hazards (R16): cones on the tarmac, barriers out of the corners -----
  const hazards = buildHazards(road);
  root.add(hazards.group);

  scene.add(root);

  return {
    root,
    groups: {
      road: roadGroup,
      sky: skyGroup,
      lighting,
      spruce: spruce.group,
      mountains: mountains.group,
      chalets: chalets.group,
      "avalanche-gallery": gallery.group,
      checkpoints: gates.group,
      hazards: hazards.group,
    },
    meshes: { surface, dome },
    /** R2 counts, for __PR.debug.scene. */
    counts: {
      spruce: spruce.count,
      spruceMeshes: spruce.group.children.length,
      mountains: mountains.count,
      chalets: chalets.count,
      galleryColumns: gallery.group.getObjectByName("gallery-columns").count,
    },
    /** Arc-length window the gallery covers, for __PR.debug.gallery. */
    gallery: { startS: gallery.window.startS, endS: gallery.window.endS, children: gallery.children },
    /** Arc-length gates drawn in this stage, the same list RaceClock uses (R15). */
    checkpoints: { positions: gates.positions, gates: gates.count },
    /** R16: the cone/barrier list CollisionSystem and __PR.debug.hazards use. */
    hazards: hazards.items,
    hazardCounts: hazards.counts,
    /** Keep the sky dome centred on the viewer as the car crosses the pass. */
    update(position) {
      if (!position) return;
      skyGroup.position.set(position.x, position.y, position.z);
      // re-billboard the forest so the trees keep facing the viewer's plane
      spruce.group.children.forEach((mesh) => {
        const arr = mesh.instanceMatrix.array;
        for (let i = 0; i < mesh.count; i++) {
          const o = i * 16;
          _m.fromArray(arr, o);
          _p.setFromMatrixPosition(_m);
          _s.setFromMatrixScale(_m);
          _d.set(position.x - _p.x, 0, position.z - _p.z);
          if (_d.lengthSq() < 1e-6) _d.set(0, 0, 1);
          _d.normalize();
          _q.setFromUnitVectors(_z, _d);
          _m.compose(_p, _q, _s);
          mesh.instanceMatrix.array.set(_m.elements, o);
        }
        mesh.instanceMatrix.needsUpdate = true;
      });
    },
  };
}

// scratch objects for the per-frame billboard pass (no allocation in the loop)
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _z = new THREE.Vector3(0, 0, 1);

export default buildStage;

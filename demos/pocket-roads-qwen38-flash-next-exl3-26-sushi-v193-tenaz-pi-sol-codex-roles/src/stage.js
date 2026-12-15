// Midnight Pass route definition (R1).
//
// Conventions (shared by simulation and rendering):
// - Units are meters. +y is up; x/z is the horizontal plane.
// - s is arc length along the 3D centerline, from the start (s = 0) to the
//   finish (s = stage.length = 3200).
// - heading is the unwrapped yaw of the forward direction in the x/z plane
//   (radians); forward = (cos h * sqrt(1-g^2), g, sin h * sqrt(1-g^2))
//   where g is the grade (dy/ds). right = (sin h, 0, -cos h) is the stable
//   horizontal lateral axis; positive lateral offsets lie to the right.
//
// The route is built from piecewise-constant curvature and grade profiles
// integrated into an arc-length table, so poseAt(s) is deterministic and
// shared by every consumer. Later cards add checkpoints, hazards and
// scenery locations to this module.

const LENGTH = 3200;
const ROAD_WIDTH = 7; // meters, full paved width between road edges.

// [segmentLength, value]; the final segment absorbs the remainder so the
// profiles always sum to LENGTH exactly.
//
// The curvature profile is a serpentine: alternating left/right corners of
// 15-31 m radius separated by short straights, with a slow baseline drift.
// The unwrapped heading is deliberately kept within about +/-0.9 rad so the
// route keeps progressing along +x without folding back on itself; no two
// sections of the 7 m-wide road ever occupy the same space (the closest
// horizontal approach between separated sections is ~19.6 m). Later cards
// must keep this property when editing the profile.
const CURVATURE_SEGMENTS = [
  [200, 0],
  [50, 0.018], [110, -0.0164], [100, 0.018], [60, 0],
  [120, -0.015], [80, 0.0225], [40, 0], [110, -0.0164], [90, 0.02],
  [70, 0], [100, -0.018], [55, 0.0327], [45, 0], [115, -0.0157],
  [95, 0.019], [60, 0], [105, -0.0171], [85, 0.0212], [50, 0],
  [110, -0.0164], [75, 0.024], [45, 0], [100, -0.018], [90, 0.02],
  [55, 0], [108, -0.0167], [88, 0.0205], [60, 0],
  [100, -0.018], [92, 0.0196], [60, 0], [118, -0.0153], [86, 0.0209],
  [50, 0], [283, 0],
];
const GRADE_SEGMENTS = [
  [250, 0], [300, 0.06], [200, -0.04], [400, 0.08], [250, -0.07],
  [350, 0.05], [300, -0.09], [400, 0.03], [250, -0.05],
];

function piecewise(segments) {
  const table = [];
  let at = 0;
  for (const [len, value] of segments) {
    table.push({ from: at, to: at + len, value });
    at += len;
  }
  table.push({ from: at, to: LENGTH, value: 0 });
  return (s) => {
    for (const seg of table) if (s >= seg.from && s < seg.to) return seg.value;
    return table[table.length - 1].value;
  };
}

const NODE_STEP = 0.5; // meters between table nodes
const SUB_STEP = 0.25; // integration step (2 substeps per node)

function buildTable() {
  const curvatureAt = piecewise(CURVATURE_SEGMENTS);
  const gradeAt = piecewise(GRADE_SEGMENTS);
  const nodes = [];
  let x = 0, y = 0, z = 0, heading = 0;
  nodes.push({ x, y, z, heading, curvature: curvatureAt(0), grade: gradeAt(0) });
  const steps = Math.round(LENGTH / SUB_STEP);
  for (let k = 0; k < steps; k++) {
    const sMid = (k + 0.5) * SUB_STEP;
    heading += curvatureAt(sMid) * SUB_STEP;
    const grade = gradeAt(sMid);
    const horizontal = Math.sqrt(Math.max(0, 1 - grade * grade));
    x += Math.cos(heading) * SUB_STEP * horizontal;
    z += Math.sin(heading) * SUB_STEP * horizontal;
    y += grade * SUB_STEP;
    if ((k + 1) % Math.round(NODE_STEP / SUB_STEP) === 0) {
      nodes.push({ x, y, z, heading, curvature: curvatureAt(sMid), grade });
    }
  }
  return nodes;
}

const nodes = buildTable();

// poseAt(s): centerline pose at arc length s, clamped to [0, LENGTH].
// Returns { x, y, z, heading, curvature, grade, forward, right }.
function poseAt(s) {
  const clamped = Math.min(Math.max(s, 0), LENGTH);
  const raw = clamped / NODE_STEP;
  const i = Math.min(Math.floor(raw), nodes.length - 2);
  const t = raw - i;
  const a = nodes[i];
  const b = nodes[i + 1];
  const heading = a.heading + (b.heading - a.heading) * t;
  const grade = a.grade + (b.grade - a.grade) * t;
  const horizontal = Math.sqrt(Math.max(0, 1 - grade * grade));
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    heading,
    curvature: b.curvature,
    grade,
    forward: { x: Math.cos(heading) * horizontal, y: grade, z: Math.sin(heading) * horizontal },
    right: { x: Math.sin(heading), y: 0, z: -Math.cos(heading) },
  };
}

// pointAt(s, lateral): world point at arc length s offset lateral meters to
// the right of the centerline (stays at the centerline elevation).
function pointAt(s, lateral) {
  const p = poseAt(s);
  return { x: p.x + p.right.x * lateral, y: p.y, z: p.z + p.right.z * lateral };
}

// Hazards (R20): cones and barriers placed in the route frame. Each entry
// is {id, type, s, lateral, halfLength, halfWidth}: a rectangle centered
// at pointAt(s, lateral), aligned to the route frame, extending halfLength
// meters along s and halfWidth meters across it. IDs are stable so the
// renderer (T027) and the impact model (T009c) share one layout.
//
// cone-1 and barrier-1 sit on the centerline (lateral 0) so a
// deterministic centerline drive encounters both kinds. cone-1's footprint
// is compatible with the contact bounds measured in T009c: with the car's
// 1.2 m half-width the lateral contact boundary is 1.650 m, and the
// inflated along-s bound (298.3 m) reproduces the measured 60 Hz corner
// crossing of the step from (298.076, 1.579) to (298.627, 1.695).
const HAZARDS = [
  { id: 'cone-1', type: 'cone', s: 300, lateral: 0, halfLength: 0.5, halfWidth: 0.45 },
  { id: 'cone-2', type: 'cone', s: 640, lateral: 2.0, halfLength: 0.5, halfWidth: 0.45 },
  { id: 'cone-3', type: 'cone', s: 1180, lateral: -2.0, halfLength: 0.5, halfWidth: 0.45 },
  { id: 'cone-4', type: 'cone', s: 2450, lateral: 1.6, halfLength: 0.5, halfWidth: 0.45 },
  { id: 'barrier-1', type: 'barrier', s: 1500, lateral: 0, halfLength: 1.5, halfWidth: 0.5 },
  { id: 'barrier-2', type: 'barrier', s: 2050, lateral: -2.4, halfLength: 1.5, halfWidth: 0.5 },
];

// Skirt profile (R5): the terrain shoulders beside the road fall away
// from the pavement. This is the single shared definition: the terrain
// builder in src/scene.js draws the skirt with these numbers, and tree
// placements below sit on the same slope, so the two cannot drift.
const SKIRT_WIDTH = 30; // meters of terrain out from each road edge
const SKIRT_DROP = 8; // meters the terrain falls at the skirt's outer edge

// skirtDropAt(lateral): meters below the centerline (pavement) elevation
// of the terrain surface at a point `lateral` meters right of the
// centerline. Level over the carriageway, falling linearly across each
// skirt, clamped at the outer drop beyond the skirt.
function skirtDropAt(lateral) {
  const edge = Math.abs(lateral) - ROAD_WIDTH / 2;
  if (edge <= 0) return 0;
  return SKIRT_DROP * Math.min(edge, SKIRT_WIDTH) / SKIRT_WIDTH;
}

// Spruce stands (R5): deterministic, varied trees placed in the route
// frame on the terrain skirts. A fixed-seed generator scatters clusters
// of 3-9 trees along the whole route on both sides; each tree is
// {id, s, lateral, height, footprint, yaw, texture, drop} with:
// - lateral offset far enough past the road edge that its sprite
//   footprint (half-width `footprint` meters) clears the carriageway
//   and stays inside the skirt,
// - drop = skirtDropAt(lateral), so a base planted at
//   pointAt(s, lateral).y - drop sits on the local slope height,
// - texture 0-2 selecting one of the three supplied spruce sprites.
// The seed and layout are fixed so every module instance produces the
// identical list; src/spruce.js (T011b) turns these into instances.
function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPRUCE_SEED = 20261212;
const SPRUCE_CLUSTER_COUNT = 70;

function buildSpruce() {
  const rand = mulberry32(SPRUCE_SEED);
  const w = ROAD_WIDTH / 2;
  const trees = [];
  let nextId = 1;
  for (let c = 0; c < SPRUCE_CLUSTER_COUNT; c++) {
    // Stratified cluster centers cover the route from end to end.
    const sCenter = 30 + ((c + rand()) * (LENGTH - 60)) / SPRUCE_CLUSTER_COUNT;
    const side = rand() < 0.5 ? -1 : 1;
    const size = 3 + Math.floor(rand() * 7); // 3..9 trees
    const baseEdge = 4 + rand() * 20; // cluster band, meters past the edge
    for (let i = 0; i < size; i++) {
      const height = 4 + rand() * 6; // 4..10 m tall
      const footprint = height * 0.25; // sprite canopy half-width, meters
      let edge = baseEdge + (rand() - 0.5) * 8;
      edge = Math.min(Math.max(edge, footprint + 0.5),
        SKIRT_WIDTH - footprint - 0.5);
      const s = Math.min(Math.max(sCenter + (rand() - 0.5) * 24, 5), LENGTH - 5);
      const lateral = side * (w + edge);
      trees.push({
        id: `spruce-${nextId++}`,
        s,
        lateral,
        height,
        footprint,
        yaw: rand() * Math.PI * 2,
        texture: Math.floor(rand() * 3),
        drop: skirtDropAt(lateral),
      });
    }
  }
  return trees;
}

const SPRUCE = buildSpruce();

// Chalets (R3): roadside mountain huts in the route frame, on the terrain
// skirts well clear of the lane. Each entry is
// {id, s, lateral, length, width, wallHeight, roofRise, drop}: a hut
// whose footprint spans `length` meters along the route and `width`
// across it, with walls `wallHeight` tall and a gable roof rising
// `roofRise` above them. Placement follows the spruce convention (base
// at pointAt(s, lateral) offset down by `drop`), except that `drop` is
// the skirt drop at the chalet's ROAD-SIDE edge: the flat base rests on
// the slope at the inner edge, and `outerDrop` is the skirt drop at the
// DOWNSLOPE (outer) edge of the footprint — the ground falls away
// outward across the footprint, so src/scenery.js extends a foundation
// from the base down to `outerDrop` and no corner hangs above the
// rendered terrain. The layout is deterministic (fixed seed) so
// src/scenery.js and the checks share one list.
const CHALET_SEED = 90210;
const CHALET_COUNT = 14;
const CHALET_LANE_CLEARANCE = 3; // meters from pavement edge to chalet wall

function buildChalets() {
  const rand = mulberry32(CHALET_SEED);
  const w = ROAD_WIDTH / 2;
  const chalets = [];
  for (let c = 0; c < CHALET_COUNT; c++) {
    const side = c === 0 ? 1 : (rand() < 0.5 ? -1 : 1);
    // chalet-1 anchors the start-line view (the first 200 m are
    // straight); the rest are stratified along the whole route.
    let s = c === 0 ? 160 : 80 + ((c + rand()) * (LENGTH - 160)) / CHALET_COUNT;
    s = Math.min(Math.max(s, 40), LENGTH - 40);
    const length = 5 + rand() * 4;   // along the route, meters
    const width = 4 + rand() * 3;    // across the route, meters
    const wallHeight = 3 + rand() * 1.6;
    const roofRise = 1.6 + rand() * 1.4;
    // Centre of the footprint, meters right of the centerline: far
    // enough out that the whole wall clears the pavement by
    // CHALET_LANE_CLEARANCE, and inside the skirt bench.
    const minLateral = w + width / 2 + CHALET_LANE_CLEARANCE;
    const maxLateral = w + SKIRT_WIDTH - 1;
    const lateral = side * Math.min(Math.max(minLateral + rand() * 12,
      minLateral), maxLateral);
    const innerEdge = Math.abs(lateral) - width / 2;
    chalets.push({
      id: `chalet-${c + 1}`,
      s,
      lateral,
      length,
      width,
      wallHeight,
      roofRise,
      drop: skirtDropAt(side * innerEdge),
      outerDrop: skirtDropAt(side * (innerEdge + width)),
    });
  }
  return chalets;
}

const CHALETS = buildChalets();

// Avalanche gallery (R3): an open-sided snow shed the road passes
// under, laid out in the route frame so it follows the route's actual
// direction and elevation. The gallery spans [sStart, sEnd]; a roof
// slab spans the carriageway (and the columns) with its UNDERSIDE at
// centerline elevation + roofClearance at every point, so the roof
// climbs and falls with the grade. Paired columns stand just outside
// the pavement at +/- supportLateral every supportSpacing meters; the
// sides between columns are open (no walls), and a cross-beam sits
// under the roof at each column station, clear of the lane. Each
// support is {id, s, lateral, drop} with drop = skirtDropAt(lateral),
// so src/scenery.js bases every column on the rendered terrain.
const GALLERY = buildGallery();

function buildGallery() {
  const sStart = 1250;
  const sEnd = 1550;
  const roofClearance = 6.2;  // meters, centerline elevation to roof underside
  const roofThickness = 0.5;  // roof slab depth
  const roofHalfWidth = ROAD_WIDTH / 2 + 2.5; // slab reaches past the columns
  const supportLateral = ROAD_WIDTH / 2 + 1.6; // column center, both sides
  const supportHalfWidth = 0.35; // column half-extent across the route
  const supportHalfLength = 0.5; // column half-extent along the route
  const supportSpacing = 15;     // meters between column stations
  const beamDepth = 0.5;         // cross-beam height under the roof
  const supports = [];
  let station = 0;
  for (let s = sStart; s <= sEnd + 0.01; s += supportSpacing) {
    const ss = Math.min(s, sEnd);
    for (const side of [-1, 1]) {
      const lateral = side * supportLateral;
      supports.push({
        id: `gallery-column-${station}-${side > 0 ? 'right' : 'left'}`,
        s: ss,
        lateral,
        drop: skirtDropAt(lateral),
      });
    }
    station++;
  }
  return {
    sStart, sEnd, roofClearance, roofThickness, roofHalfWidth,
    supportLateral, supportHalfWidth, supportHalfLength, supportSpacing,
    beamDepth, supports,
  };
}

// Checkpoints (R19): four ordered arc-length gates, the last of which is
// the finish at s = LENGTH (3,200 m). The first three are evenly spaced
// intermediate gates. race.js counts a checkpoint passed once distance
// reaches its s; the finish triggers the terminal result (T023).
const CHECKPOINTS = [800, 1600, 2400, LENGTH];

export const stage = {
  length: LENGTH,
  roadWidth: ROAD_WIDTH,
  poseAt,
  pointAt,
  hazards: HAZARDS,
  checkpoints: CHECKPOINTS,
  spruce: SPRUCE,
  chalets: CHALETS,
  gallery: GALLERY,
  skirt: { width: SKIRT_WIDTH, drop: SKIRT_DROP, dropAt: skirtDropAt },
};

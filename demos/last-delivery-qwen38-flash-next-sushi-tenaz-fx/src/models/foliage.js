/**
 * src/models/foliage.js — the palm and the tree (R18, R19).
 *
 * Two models in one file, because they are the same shape of code: a trunk
 * ramped dark at the base to light at the top, and a crown whose colour
 * changes with height, so each stack reads as a solid object lit from above
 * rather than a flat green box (R19).
 *
 * - `palm`: 8 x 8 footprint, 12 slices. A flared base, a four-tone trunk, a
 *   collar and two crown slices of fronds reaching out to all four corners.
 * - `tree`: 8 x 8 footprint, 10 slices. A short trunk under a canopy that
 *   starts as a wide dark disc, lightens as it rises and closes to a small
 *   lit top, with a lit south face and a dark north face on every canopy
 *   slice (R19 both ways).
 *
 * Both are placed by `src/world/town.js` (T010) as hill and street furniture;
 * neither has doors.
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, cylinder, fill, model, setCell, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

/* ------------------------------------------------------------------ *
 * palm
 * ------------------------------------------------------------------ */

export const PALM_ID = 'palm';
const P = 8;
const PH = 12;

/** The trunk column: 2 x 2 in the middle of the footprint. */
const TRUNK = { x: 3, y: 3, w: 2, h: 2 };

/**
 * Frond cells of one crown slice: a rib out of the collar along each of the
 * four diagonals, with two side leaflets on each rib. `spread` is how far the
 * tips reach, so the top slice is the smaller, tighter crown.
 */
function frondCells(spread) {
  const cells = [];
  const push = (x, y) => {
    if (x >= 0 && y >= 0 && x < P && y < P) cells.push([x, y]);
  };
  for (const [dx, dy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ]) {
    for (let k = 1; k <= spread; k += 1) {
      const x = 3 + dx * k;
      const y = 3 + dy * k;
      push(x, y); // rib
      if (k > 1) {
        push(x - dx, y); // leaflets, so a frond is 2 cells wide at its outer end
        push(x, y - dy);
      }
    }
  }
  return cells;
}

function buildPalm() {
  const v = volume(P, P, PH);

  cylinder(v, 3, 3, 0, 2, 1, C.wood_dark); // flared base
  fill(v, 2, 2, 0, 4, 4, 1, C.wood_dark);
  /* trunk: dark at the ground, lighter as it rises (R19) */
  const trunkRamp = [C.wood_dark, C.wood_dark, C.wood_light, C.wood_light];
  for (let z = 1; z <= 8; z += 1) {
    fill(v, TRUNK.x, TRUNK.y, z, TRUNK.w, TRUNK.h, 1, trunkRamp[Math.floor(((z - 1) / 8) * 4)]);
  }
  slab(v, 2, 2, 9, 4, 4, 1, C.wood_light); // collar under the crown
  fill(v, 3, 3, 9, 2, 2, 1, C.foliage_dark); // heart of the crown
  /* two crown slices: the lower fronds dark, the top ones lit (R19) */
  for (const [x, y] of frondCells(3)) {
    fill(v, x, y, 10, 1, 1, 1, C.foliage_dark);
  }
  fill(v, 2, 2, 10, 4, 4, 1, C.foliage_dark);
  for (const [x, y] of frondCells(2)) {
    fill(v, x, y, 11, 1, 1, 1, C.foliage_light);
  }
  fill(v, 3, 3, 11, 2, 2, 1, C.foliage_light);
  /* coconuts at the collar, so the crown has a third colour */
  box(v, 2, 4, 9, 1, 1, 1, C.accent_yellow);
  box(v, 4, 2, 9, 1, 1, 1, C.accent_yellow);

  return model({ id: PALM_ID, volume: v, contact: { x: 4, y: 4, z: 0 }, height: PH });
}

/* ------------------------------------------------------------------ *
 * tree
 * ------------------------------------------------------------------ */

export const TREE_ID = 'tree';
const T = 8;
const TH = 10;

/** Canopy discs, lowest first: radius walks up the tree, colour walks to light. */
const CANOPY = [
  { z: 3, r: 3, south: C.foliage_light, north: C.foliage_dark },
  { z: 4, r: 3, south: C.foliage_light, north: C.foliage_dark },
  { z: 5, r: 3, south: C.foliage_light, north: C.foliage_dark },
  { z: 6, r: 2, south: C.foliage_light, north: C.foliage_dark },
  { z: 7, r: 2, south: C.foliage_light, north: C.foliage_dark },
  { z: 8, r: 2, south: C.foliage_light, north: C.foliage_dark },
  { z: 9, r: 1, south: C.foliage_light, north: C.foliage_dark },
];

function buildTree() {
  const v = volume(T, T, TH);

  cylinder(v, 3, 3, 0, 2, 1, C.ground_dark); // earth mound at the roots
  /* trunk: dark at the ground, lit where the canopy parts (R19) */
  fill(v, 3, 3, 1, 2, 2, 1, C.wood_dark);
  fill(v, 3, 3, 2, 2, 2, 1, C.wood_light);
  /* canopy: each slice lit on the camera-facing south side, dark to the north */
  for (const { z, r, south, north } of CANOPY) {
    cylinder(v, 3, 3, z, r, 1, north);
    const rr = (r + 0.5) * (r + 0.5);
    for (let dy = -r; dy <= -Math.ceil(r / 2); dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (dx * dx + dy * dy <= rr) setCell(v, 3 + dx, 3 + dy, z, south);
      }
    }
  }
  /* a few lit tips on the top slice, so the crown is not a flat disc */
  fill(v, 2, 4, 9, 1, 1, 1, C.foliage_dark);
  fill(v, 4, 3, 8, 1, 1, 1, C.foliage_dark);

  return model({ id: TREE_ID, volume: v, contact: { x: 4, y: 4, z: 0 }, height: TH });
}

export const palm = buildPalm();
export const tree = buildTree();

export default { palm, tree };

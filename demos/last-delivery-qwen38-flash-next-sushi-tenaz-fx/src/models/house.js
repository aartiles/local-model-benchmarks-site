/**
 * src/models/house.js — a small house, the shortest building (R18, R19, R21).
 *
 * 10 x 10 footprint, 8 slices: four wall slices with a front door, windows and
 * a porch, then a four-step hip roof with a chimney and a garden shed at the
 * back. Shaded by side and by height (R19).
 *
 * One delivery door on the south face, the anchor `src/world/town.js` (T010)
 * turns into a delivery zone (R21).
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, roof, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'house';
const W = 10;
const L = 10;
const H = 8;
const WALLS = 4;

export const DOOR_INDEX = C.wood_dark;

/** The front door: 2 cells wide, 2 deep, on the ground and first slice. */
const DOOR = { x: 4, y: 1, w: 2, h: 2 };

function sideWall(v, z) {
  const upper = z >= 3;
  fill(v, 0, 0, z, W, L, 1, C.wall_mid);
  fill(v, 0, 0, z, W, 1, 1, upper ? C.wall_light : C.wall_mid);
  fill(v, 0, L - 1, z, W, 1, 1, C.wall_dark);
  fill(v, 0, 1, z, 1, L - 2, 1, upper ? C.wall_mid : C.wall_dark);
  fill(v, W - 1, 1, z, 1, L - 2, 1, upper ? C.wall_mid : C.wall_dark);
}

function build() {
  const v = volume(W, L, H);

  for (let z = 0; z < WALLS; z += 1) sideWall(v, z);

  /* ground floor: porch slab, front door, one window */
  slab(v, 3, 0, 0, 4, 1, 1, C.wood_light); // porch, on the outlined edge row
  fill(v, DOOR.x, DOOR.y, 0, DOOR.w, DOOR.h, 1, DOOR_INDEX);
  fill(v, DOOR.x, DOOR.y, 1, DOOR.w, DOOR.h, 1, DOOR_INDEX);
  fill(v, DOOR.x, 0, 0, DOOR.w, 1, 1, C.metal_dark); // door step
  fill(v, 7, 0, 0, 2, 2, 1, C.sky_mid); // window
  slab(v, 7, 0, 1, 2, 1, 1, C.metal_light); // sill

  /* porch roof over the door, and the upper storey's two windows */
  slab(v, 3, 0, 2, 4, 2, 1, C.roof_dark);
  fill(v, 2, 0, 3, 2, 2, 1, C.sky_mid);
  fill(v, 6, 0, 3, 2, 2, 1, C.sky_mid);

  /* hip roof: eave, two lit decks, dark ridge (R19) */
  roof(v, 0, 0, 4, W, L, 1, C.roof_dark);
  roof(v, 1, 1, 5, W - 2, L - 2, 1, C.roof_light);
  roof(v, 2, 2, 6, W - 4, L - 4, 1, C.roof_light);
  roof(v, 3, 3, 7, W - 6, L - 6, 1, C.roof_dark);
  box(v, 7, 6, 4, 1, 1, 4, C.wall_dark); // chimney through the roof
  slab(v, 7, 6, 7, 1, 1, 1, C.metal_dark); // chimney cap
  box(v, 1, 7, 0, 2, 2, 2, C.wood_dark); // garden shed at the back
  slab(v, 1, 7, 2, 2, 2, 1, C.wood_light); // shed roof

  const def = model({
    id: ID,
    volume: v,
    height: H,
    doors: [{ x: DOOR.x, y: DOOR.y, z: 0, side: 'south', kind: 'delivery' }],
  });
  def.doorIndex = DOOR_INDEX;
  return def;
}

export const house = build();

export default house;

/**
 * src/models/shop.js — a corner shop with a delivery door (R18, R19, R21).
 *
 * 12 x 12 footprint, 9 slices: six wall slices with a display window and a
 * striped awning, then a flat parapet roof carrying a sign board and a rooftop
 * water tank. Shaded by side and by height (R19), so it reads as a low
 * commercial building rather than a box.
 *
 * Two doors on the south face: the shop door and a side service door, both
 * anchors `src/world/town.js` (T010) turns into delivery zones (R21).
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'shop';
const W = 12;
const L = 12;
const H = 9;
const WALLS = 6;

export const DOOR_INDEX = C.wood_dark;

/** The shop door and the service door, both 2 cells deep on the south face. */
const DOORS = [
  { x: 2, y: 1, w: 2, h: 2, slices: [0, 1], kind: 'delivery' },
  { x: 9, y: 1, w: 2, h: 2, slices: [0, 1], kind: 'delivery' },
];

function sideWall(v, z) {
  const upper = z >= 4;
  fill(v, 0, 0, z, W, L, 1, C.wall_mid);
  fill(v, 0, 0, z, W, 1, 1, upper ? C.wall_light : C.wall_mid);
  fill(v, 0, L - 1, z, W, 1, 1, C.wall_dark);
  fill(v, 0, 1, z, 1, L - 2, 1, upper ? C.wall_mid : C.wall_dark);
  fill(v, W - 1, 1, z, 1, L - 2, 1, upper ? C.wall_mid : C.wall_dark);
}

function build() {
  const v = volume(W, L, H);

  for (let z = 0; z < WALLS; z += 1) sideWall(v, z);

  /* ground floor: the shop door, its step, and a wide display window */
  for (const door of DOORS) {
    fill(v, door.x, door.y, 0, door.w, door.h, 1, DOOR_INDEX);
    fill(v, door.x, door.y, 1, door.w, door.h, 1, DOOR_INDEX);
    fill(v, door.x, 0, 0, door.w, 1, 1, C.metal_dark); // door step, edge row
  }
  fill(v, 5, 0, 0, 3, 2, 1, C.sky_mid); // display window between the doors
  slab(v, 5, 0, 1, 3, 1, 1, C.metal_light); // sill

  /* awning across the whole front (z 2), green and cream stripes */
  for (let x = 1; x <= 10; x += 1) {
    fill(v, x, 0, 2, 1, 2, 1, x % 2 === 0 ? C.foliage_dark : C.wall_light);
  }

  /* upper storey: three windows (z 4 and 5) */
  for (const x0 of [2, 5, 8]) {
    fill(v, x0, 0, 4, 2, 2, 1, C.sky_mid);
    fill(v, x0, 0, 5, 2, 2, 1, C.sky_mid);
  }

  /* flat parapet roof, sign board, water tank */
  slab(v, 0, 0, 6, W, L, 1, C.roof_dark);
  slab(v, 1, 1, 7, W - 2, L - 2, 1, C.roof_light);
  fill(v, 2, 0, 7, 8, 1, 1, C.accent_yellow); // sign board on the parapet
  fill(v, 3, 0, 8, 6, 1, 1, C.accent_red); // sign lettering row
  box(v, 8, 8, 7, 3, 3, 2, C.metal_light); // rooftop tank
  slab(v, 8, 8, 8, 3, 3, 1, C.metal_dark); // tank lid

  const def = model({
    id: ID,
    volume: v,
    height: H,
    doors: DOORS.map((door) => ({ x: door.x, y: door.y, z: 0, side: 'south', kind: door.kind })),
  });
  def.doorIndex = DOOR_INDEX;
  return def;
}

export const shop = build();

export default shop;

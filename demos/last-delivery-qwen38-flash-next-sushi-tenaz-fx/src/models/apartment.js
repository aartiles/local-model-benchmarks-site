/**
 * src/models/apartment.js — the tallest building, a walk-up block of flats
 * (R18, R19, R21).
 *
 * 14 x 12 footprint, 12 slices: nine wall slices with two stair entrances and
 * rows of windows and balconies, then a roof deck with a parapet, a stair box
 * and an aerial. Shaded by side and by height, and each storey's south face is
 * lighter than its north face, so the stack reads as a solid block of flats
 * rather than a tall coloured box (R19).
 *
 * Three delivery doors on the south face — two stair entrances and the
 * superintendent's door — which `src/world/town.js` (T010) turns into the most
 * delivery zones per tile of any building (R21).
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'apartment';
const W = 14;
const L = 12;
const H = 12;
const WALLS = 9;

export const DOOR_INDEX = C.wood_dark;

/** The three entrances: two stair doors and the superintendent's door. */
const DOORS = [
  { x: 2, y: 1, w: 2, h: 2 },
  { x: 7, y: 1, w: 2, h: 2 },
  { x: 11, y: 1, w: 2, h: 2 },
];

/** Storey bands: each storey is three slices, and gets lighter as it rises. */
const STOREYS = [
  { z: 0, wall: C.wall_dark, face: C.wall_mid },
  { z: 3, wall: C.wall_mid, face: C.wall_light },
  { z: 6, wall: C.wall_mid, face: C.wall_light },
];

function sideWall(v, storey, z) {
  const lit = z - storey.z >= 2; // top slice of each storey catches the sun
  fill(v, 0, 0, z, W, L, 1, storey.wall);
  fill(v, 0, 0, z, W, 1, 1, lit ? C.wall_light : storey.face);
  fill(v, 0, L - 1, z, W, 1, 1, C.wall_dark);
  fill(v, 0, 1, z, 1, L - 2, 1, lit ? storey.face : C.wall_dark);
  fill(v, W - 1, 1, z, 1, L - 2, 1, lit ? storey.face : C.wall_dark);
}

function build() {
  const v = volume(W, L, H);

  for (const storey of STOREYS) {
    for (let k = 0; k < 3; k += 1) sideWall(v, storey, storey.z + k);
  }

  /* ground storey: three doors, each 2 x 2 and two slices tall, with steps */
  for (const door of DOORS) {
    fill(v, door.x, door.y, 0, door.w, door.h, 1, DOOR_INDEX);
    fill(v, door.x, door.y, 1, door.w, door.h, 1, DOOR_INDEX);
    fill(v, door.x, 0, 0, door.w, 1, 1, C.metal_dark); // door step, edge row
  }
  slab(v, 0, 0, 2, W, 1, 1, C.sidewalk); // stoop band along the front

  /* windows on the two upper bands of each storey, balconies on the top one */
  for (const storey of STOREYS) {
    if (storey.z === 0) continue;
    for (const x0 of [1, 5, 10, 12]) {
      fill(v, x0, 0, storey.z + 1, 2, 2, 1, C.sky_mid);
      fill(v, x0, 0, storey.z + 2, 2, 2, 1, C.sky_mid);
    }
    slab(v, 1, 0, storey.z + 2, 4, 1, 1, C.metal_light); // balcony rail
    slab(v, 9, 0, storey.z + 2, 4, 1, 1, C.metal_light);
  }

  /* roof: dark deck, lit parapet ring, stair box, water tank, aerial */
  slab(v, 0, 0, 9, W, L, 1, C.roof_dark);
  fill(v, 0, 0, 10, W, 1, 1, C.roof_light);
  fill(v, 0, L - 1, 10, W, 1, 1, C.roof_light);
  fill(v, 0, 1, 10, 1, L - 2, 1, C.roof_light);
  fill(v, W - 1, 1, 10, 1, L - 2, 1, C.roof_light);
  box(v, 5, 6, 10, 3, 3, 2, C.wall_mid); // stair box
  slab(v, 5, 6, 11, 3, 3, 1, C.metal_dark); // stair box lid
  box(v, 10, 8, 10, 2, 2, 1, C.metal_light); // vent
  slab(v, 2, 3, 11, 1, 1, 1, C.metal_light); // aerial mast

  const def = model({
    id: ID,
    volume: v,
    height: H,
    doors: DOORS.map((door) => ({ x: door.x, y: door.y, z: 0, side: 'south', kind: 'delivery' })),
  });
  def.doorIndex = DOOR_INDEX;
  return def;
}

export const apartment = build();

export default apartment;

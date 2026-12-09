/**
 * src/models/pizzeria.js — the pizzeria you ride out from (R18, R19, R21).
 *
 * 16 x 14 footprint, 10 slices: seven wall slices with a shopfront, a striped
 * awning, a lit oven sign and an upper storey of windows, then a three-step hip
 * roof with a brick chimney. Shaded by side (the south face catches the sun,
 * the north face is dark) and by height (upper storeys lighter), so the stack
 * reads as a solid building rather than a coloured box (R19).
 *
 * The oven door on the south face is the order-pickup point (R21): this is the
 * one model flagged `pickup: true`, and `def.pickupDoor` is the anchor
 * `src/world/town.js` (T010) parks the scooter at and `orders.js` fills from.
 *
 * Doors sit at y = 1..2, not on the y = 0 edge row: the renderer's outline pass
 * (R9) paints the bottom row of the finished stack, so a door drawn on the edge
 * row would be invisible from the road.
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, roof, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'pizzeria';
const W = 16;
const L = 14;
const H = 10;
const WALLS = 7; // slices 0..6 are wall, 7..9 are the hip roof

/** The palette index every door cell is painted with (R21). */
export const DOOR_INDEX = C.wood_dark;

/** The oven door: 2 cells wide, 2 deep, on the ground and first slice. */
const DOOR = { x: 6, y: 1, w: 2, h: 2, slices: [0, 1] };

/** Window columns on the south face, and the shopfront's wider span. */
const UPPER_WINDOWS = [
  [2, 3],
  [6, 7],
  [10, 11],
  [13, 14],
];
const SHOPFRONT = [9, 13];

function sideWall(v, z) {
  const upper = z >= 5; // the top storey catches the sun (R19)
  fill(v, 0, 0, z, W, L, 1, C.wall_mid);
  fill(v, 0, 0, z, W, 1, 1, upper ? C.wall_light : C.wall_mid);
  fill(v, 0, L - 1, z, W, 1, 1, C.wall_dark);
  fill(v, 0, 1, z, 1, L - 2, 1, upper ? C.wall_mid : C.wall_dark);
  fill(v, W - 1, 1, z, 1, L - 2, 1, upper ? C.wall_mid : C.wall_dark);
}

function windowBand(v, z, x0, x1) {
  fill(v, x0, 0, z, x1 - x0 + 1, 2, 1, C.sky_mid);
}

function build() {
  const v = volume(W, L, H);

  for (let z = 0; z < WALLS; z += 1) sideWall(v, z);

  /* ground floor: stoop, oven door, shopfront window */
  slab(v, 5, 0, 0, 4, 1, 1, C.sidewalk); // stoop, on the outlined edge row
  fill(v, DOOR.x, DOOR.y, 0, DOOR.w, DOOR.h, 1, DOOR_INDEX);
  fill(v, DOOR.x, DOOR.y, 1, DOOR.w, DOOR.h, 1, DOOR_INDEX);
  fill(v, DOOR.x, 0, 0, DOOR.w, 1, 1, C.metal_dark); // door step
  windowBand(v, 0, SHOPFRONT[0], SHOPFRONT[1]);
  windowBand(v, 1, SHOPFRONT[0], SHOPFRONT[1]);
  slab(v, SHOPFRONT[0], 0, 1, SHOPFRONT[1] - SHOPFRONT[0] + 1, 1, 1, C.metal_light); // window sill

  /* awning over the shopfront: red and white stripes (z 2) */
  for (let x = 4; x <= 14; x += 1) {
    const stripe = x % 2 === 0 ? C.accent_red : C.wall_light;
    fill(v, x, 0, 2, 1, 2, 1, stripe);
  }

  /* the oven sign: a red board with a yellow oven mouth (z 3 and 4) */
  fill(v, 2, 0, 3, 12, 2, 1, C.accent_red);
  fill(v, 5, 0, 4, 6, 2, 1, C.accent_yellow);
  fill(v, 7, 0, 4, 2, 2, 1, C.accent_red); // the mouth of the oven

  /* upper storey: four windows on two slices (z 5 and 6) */
  for (const [x0, x1] of UPPER_WINDOWS) {
    windowBand(v, 5, x0, x1);
    windowBand(v, 6, x0, x1);
  }

  /* three-step hip roof, dark eave, lit deck, dark ridge (R19) */
  roof(v, 0, 0, 7, W, L, 1, C.roof_dark);
  roof(v, 1, 1, 8, W - 2, L - 2, 1, C.roof_light);
  roof(v, 2, 2, 9, W - 4, L - 4, 1, C.roof_dark);
  box(v, 12, 9, 7, 2, 2, 3, C.wall_dark); // brick chimney
  slab(v, 12, 9, 9, 2, 2, 1, C.metal_dark); // chimney cap

  const def = model({
    id: ID,
    volume: v,
    height: H,
    doors: [{ x: DOOR.x, y: DOOR.y, z: 0, side: 'south', kind: 'pickup' }],
  });
  def.doorIndex = DOOR_INDEX;
  def.pickup = true; // the one model the shift starts and refills at (R21)
  def.pickupDoor = def.doors[0];
  return def;
}

export const pizzeria = build();

export default pizzeria;

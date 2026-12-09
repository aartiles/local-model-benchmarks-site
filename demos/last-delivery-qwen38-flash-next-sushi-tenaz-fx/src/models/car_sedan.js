/**
 * src/models/car_sedan.js — traffic car type 1 (R13, R18, R19, R24).
 *
 * 8 x 16 footprint, 9 slices. A sprite stack shows each slice's south (low y)
 * band, so the FRONT of the car is at y = 0 and its rear at y = 15; instance
 * angle 0 faces south. The body shell is shaded by height and the cabin by
 * side, so the stack reads as a solid car rather than a flat coloured box
 * (R19). The two headlight blocks are the emissive cell set that switches on
 * at dusk (R24); they sit one cell inboard of the front edge so the outline
 * pass (R9) cannot paint over them.
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'car_sedan';
const W = 8;
const L = 16;
const H = 9;

/** Headlights: front of the shell, one cell inboard, two cells each side. */
const LENS = { y: 2, h: 1, z: 4, blocks: [[1, 2], [5, 2]] };

function rampBox(v, x, y, z, w, h, ramp) {
  for (let k = 0; k < ramp.length; k += 1) fill(v, x, y, z + k, w, h, 1, ramp[k]);
}

function lensCells() {
  const cells = [];
  for (const [x, w] of LENS.blocks) {
    for (let dy = 0; dy < LENS.h; dy += 1) {
      for (let dx = 0; dx < w; dx += 1) cells.push({ x: x + dx, y: LENS.y + dy, z: LENS.z });
    }
  }
  return cells;
}

export const LIGHTS = {
  kind: 'headlight',
  index: C.accent_yellow,
  offIndex: C.metal_dark,
  slices: [LENS.z],
  cells: lensCells(),
  litId: `${ID}_lit`,
};

function build(id, lit) {
  const lens = lit ? LIGHTS.index : LIGHTS.offIndex;
  const v = volume(W, L, H);

  /* wheels */
  box(v, 1, 2, 0, 2, 3, 2, C.metal_dark); // front
  box(v, 5, 2, 0, 2, 3, 2, C.metal_dark);
  box(v, 1, 11, 0, 2, 3, 2, C.metal_dark); // rear
  box(v, 5, 11, 0, 2, 3, 2, C.metal_dark);

  /* body shell, dark at the sill and light along the beltline (R19) */
  rampBox(v, 0, 0, 1, W, L, [C.wall_dark, C.wall_mid, C.wall_mid, C.wall_light]);

  /* cabin and roof */
  rampBox(v, 1, 4, 5, 6, 8, [C.wall_mid, C.wall_light, C.wall_light]);
  slab(v, 1, 4, 8, 6, 8, 1, C.roof_light);

  /* glazing: windscreen at the front, rear screen, side windows */
  slab(v, 2, 4, 5, 4, 2, 1, C.water);
  slab(v, 2, 10, 5, 4, 2, 1, C.water_dark);
  fill(v, 1, 6, 5, 1, 4, 1, C.water_dark);
  fill(v, 6, 6, 5, 1, 4, 1, C.water_dark);

  /* bumpers and tail lamps at the rear */
  slab(v, 0, 0, 2, W, 1, 1, C.metal_light);
  slab(v, 0, 15, 2, W, 1, 1, C.metal_light);
  fill(v, 1, 15, 3, 2, 1, 1, C.accent_red);
  fill(v, 5, 15, 3, 2, 1, 1, C.accent_red);

  /* headlights */
  for (const [x, w] of LENS.blocks) fill(v, x, LENS.y, LENS.z, w, LENS.h, 1, lens);

  const def = model({ id, volume: v, contact: { x: 4, y: 8, z: 0 }, height: H });
  def.lights = { ...LIGHTS };
  return def;
}

export const carSedan = build(ID, false);
export const carSedanLit = build(LIGHTS.litId, true);

export default carSedan;

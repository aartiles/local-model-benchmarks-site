/**
 * src/models/car_van.js — traffic car type 2, a panel van (R13, R18, R19, R24).
 *
 * 8 x 18 footprint, 10 slices, FRONT at y = 0 (a sprite stack shows each
 * slice's south band, so the camera sees the front; instance angle 0 faces
 * south). Taller and boxier than the sedan, with a flat roof, a rear loading
 * door and a side stripe; the shell is shaded by height so it reads as a solid
 * rather than a flat coloured box (R19). Headlights are the emissive cell set
 * that switches on at dusk (R24), one cell inboard of the front edge so the
 * outline pass (R9) cannot paint over them.
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'car_van';
const W = 8;
const L = 18;
const H = 10;

/** Headlights on the front band of slice 7, the top of the shell. */
const LENS = { y: 2, h: 1, z: 7, blocks: [[1, 2], [5, 2]] };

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
  box(v, 1, 13, 0, 2, 3, 2, C.metal_dark); // rear
  box(v, 5, 13, 0, 2, 3, 2, C.metal_dark);

  /* cargo box and cab, shaded bottom → top (R19) */
  rampBox(v, 0, 0, 1, W, L, [
    C.wall_dark,
    C.wall_mid,
    C.wall_mid,
    C.wall_mid,
    C.wall_mid,
    C.wall_light,
    C.wall_light,
  ]);
  slab(v, 0, 3, 8, W, 15, 2, C.roof_light); // flat roof, short of the front

  /* cab glazing: windscreen across the front, windows down each side */
  slab(v, 2, 1, 7, 4, 1, 1, C.water);
  fill(v, 0, 1, 7, 1, 4, 1, C.water_dark);
  fill(v, 7, 1, 7, 1, 4, 1, C.water_dark);

  /* rear loading door, side stripes, bumpers, tail lamps */
  slab(v, 2, 16, 3, 4, 1, 3, C.wood_dark);
  fill(v, 0, 5, 4, 1, 10, 1, C.accent_red);
  fill(v, 7, 5, 4, 1, 10, 1, C.accent_red);
  slab(v, 0, 0, 2, W, 1, 1, C.metal_light);
  slab(v, 0, 17, 2, W, 1, 1, C.metal_light);
  fill(v, 1, 17, 3, 1, 1, 1, C.accent_red);
  fill(v, 6, 17, 3, 1, 1, 1, C.accent_red);

  /* headlights */
  for (const [x, w] of LENS.blocks) fill(v, x, LENS.y, LENS.z, w, LENS.h, 1, lens);

  const def = model({ id, volume: v, contact: { x: 4, y: 9, z: 0 }, height: H });
  def.lights = { ...LIGHTS };
  return def;
}

export const carVan = build(ID, false);
export const carVanLit = build(LIGHTS.litId, true);

export default carVan;

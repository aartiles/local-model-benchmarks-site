/**
 * src/models/lamp.js — street lamp with an emissive head (R18, R19, R24).
 *
 * 6 x 6 footprint, 12 slices: a pavement pad, a pole shaded dark at the base
 * to light at the top (R19), an arm reaching out over the pavement, and a
 * hooded lens on the two top slices. The lens cells are the emissive set:
 * `accent_yellow` in the `_lit` variant, dark metal in the base, so lamps come
 * on at dusk (R24).
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'lamp';
const W = 6;
const L = 6;
const H = 12;

/**
 * The lens: a 2 x 2 patch in the middle of the 4 x 4 hood, on the hood slice
 * and the one below it. Inboard of the hood's own edge, so the outline pass
 * (R9) cannot paint over the lit cells.
 */
const LENS = { x: 2, y: 2, w: 2, h: 2, slices: [10, 11] };

function rampBox(v, x, y, z, w, h, ramp) {
  for (let k = 0; k < ramp.length; k += 1) fill(v, x, y, z + k, w, h, 1, ramp[k]);
}

function lensCells() {
  const cells = [];
  for (const z of LENS.slices) {
    for (let dy = 0; dy < LENS.h; dy += 1) {
      for (let dx = 0; dx < LENS.w; dx += 1) {
        cells.push({ x: LENS.x + dx, y: LENS.y + dy, z });
      }
    }
  }
  return cells;
}

export const LIGHTS = {
  kind: 'lamp',
  index: C.accent_yellow,
  offIndex: C.metal_dark,
  slices: LENS.slices.slice(),
  cells: lensCells(),
  litId: `${ID}_lit`,
};

function build(id, lit) {
  const lens = lit ? LIGHTS.index : LIGHTS.offIndex;
  const v = volume(W, L, H);

  slab(v, 0, 0, 0, W, L, 1, C.sidewalk); // pavement pad
  box(v, 2, 2, 1, 2, 2, 1, C.metal_dark); // base
  rampBox(v, 2, 2, 2, 2, 2, [
    C.metal_dark,
    C.metal_dark,
    C.metal_dark,
    C.metal_dark,
    C.metal_light,
    C.metal_light,
  ]); // pole, lit from above (R19)
  slab(v, 2, 2, 8, 2, 2, 1, C.metal_light);
  slab(v, 2, 2, 9, 4, 2, 1, C.metal_light); // arm out over the pavement
  slab(v, 1, 1, 10, 4, 4, 1, C.metal_dark); // hood ring, lens inset
  slab(v, LENS.x, LENS.y, 10, LENS.w, LENS.h, 1, lens); // lens
  slab(v, 1, 1, 11, 4, 4, 1, C.metal_dark); // hood cap
  slab(v, LENS.x, LENS.y, 11, LENS.w, LENS.h, 1, lens); // lens seen under the hood

  const def = model({ id, volume: v, contact: { x: 3, y: 3, z: 0 }, height: H });
  def.lights = { ...LIGHTS };
  return def;
}

export const lamp = build(ID, false);
export const lampLit = build(LIGHTS.litId, true);

export default lamp;

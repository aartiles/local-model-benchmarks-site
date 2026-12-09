/**
 * src/models/scooter.js — the delivery scooter (R13, R18, R19, R24).
 *
 * Voxel code in a 6 x 12 footprint, 10 slices tall. The footprint is a plan
 * view (kit.js): x is width (west → east), y is length, z is height, and a
 * sprite stack shows each slice's south (low y) band, so the scooter's FRONT
 * is at y = 0 and its rear delivery box at y = 11. `stacks.js` rotation turns
 * that plan into the screen at any heading; instance angle 0 faces south.
 *
 * The headlight lens is a named emissive cell set (`lights`): the same cells
 * are dark metal in the base model and `accent_yellow` in the `_lit` variant
 * registered beside it, so the renderer switches lamps and headlights on at
 * dusk by swapping the model id (R24). The lens sits one cell inboard of the
 * front edge so the outline pass (R9) cannot paint over it.
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'scooter';
const W = 6;
const L = 12;
const H = 10;

/** Headlight lens: front of the fairing, one cell inboard, two slices tall. */
const LENS = { x: 2, y: 2, w: 2, h: 1, slices: [4, 5] };

/** Fill one plate per slice, walking `ramp` from the ground up (R19). */
function rampBox(v, x, y, z, w, h, ramp) {
  for (let k = 0; k < ramp.length; k += 1) fill(v, x, y, z + k, w, h, 1, ramp[k]);
}

function lensCells() {
  const cells = [];
  for (const z of LENS.slices) {
    for (let dy = 0; dy < LENS.h; dy += 1) {
      for (let dx = 0; dx < LENS.w; dx += 1) cells.push({ x: LENS.x + dx, y: LENS.y + dy, z });
    }
  }
  return cells;
}

/** Emissive slice set the renderer switches on at dusk (R24). */
export const LIGHTS = {
  kind: 'headlight',
  index: C.accent_yellow,
  offIndex: C.metal_dark,
  slices: LENS.slices.slice(),
  cells: lensCells(),
  litId: `${ID}_lit`,
};

function build(id, lit) {
  const lens = lit ? LIGHTS.index : LIGHTS.offIndex;
  const v = volume(W, L, H);

  /* wheels and frame — the contact anchor sits between them */
  box(v, 2, 1, 0, 2, 2, 2, C.metal_dark); // front wheel
  box(v, 2, 9, 0, 2, 2, 2, C.metal_dark); // rear wheel
  rampBox(v, 2, 3, 1, 2, 6, [C.metal_dark, C.metal_dark, C.metal_light]); // spine
  slab(v, 1, 4, 2, 4, 4, 1, C.metal_light); // floorboard

  /* front fairing and leg shield */
  rampBox(v, 1, 0, 3, 4, 4, [C.wall_dark, C.accent_red, C.accent_red]);

  /* rear rack and delivery box */
  slab(v, 1, 9, 3, 4, 3, 1, C.metal_dark);
  rampBox(v, 1, 9, 4, 4, 3, [C.wood_dark, C.wood_light, C.wood_light]);
  slab(v, 1, 9, 7, 4, 3, 1, C.wood_light); // lid

  /* handlebar and seat */
  slab(v, 0, 4, 4, 6, 1, 1, C.metal_light);
  slab(v, 1, 5, 4, 4, 4, 1, C.wood_dark);

  /* rider: legs, high-vis jacket, arms forward to the bars, helmet */
  slab(v, 2, 5, 5, 2, 3, 1, C.metal_dark);
  rampBox(v, 1, 6, 6, 4, 2, [C.accent_yellow, C.accent_yellow, C.wall_light]);
  slab(v, 1, 5, 7, 4, 1, 1, C.metal_dark);
  slab(v, 2, 6, 9, 2, 2, 1, C.accent_red);

  /* headlight lens */
  for (const z of LENS.slices) fill(v, LENS.x, LENS.y, z, LENS.w, LENS.h, 1, lens);

  const def = model({ id, volume: v, contact: { x: 3, y: 6, z: 0 }, height: H });
  def.lights = { ...LIGHTS };
  return def;
}

/** The scooter as the town draws it by day. */
export const scooter = build(ID, false);
/** The same scooter with its headlight on (R24). */
export const scooterLit = build(LIGHTS.litId, true);

export default scooter;

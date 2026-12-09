/**
 * src/models/warehouse.js — the harbour warehouse, the fifth building (R18, R19, R21).
 *
 * 14 x 10 footprint, 9 slices: a concrete apron, five corrugated wall slices
 * with a roll-up loading door, a personnel door and a clerestory strip of
 * windows, then a three-step hip roof with two vents. The walls are shaded by
 * side (south lit, north dark) and by height (the lower storey darker), so the
 * stack reads as a big shed and not a flat box (R19).
 *
 * Two doors on the south face — the loading bay and the personnel door — the
 * anchors `src/world/town.js` (T010) turns into delivery zones (R21).
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, fill, model, roof, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'warehouse';
const W = 14;
const L = 10;
const H = 9;
const WALLS = 6; // slices 0..5 are apron and wall, 6..8 are the roof

export const DOOR_INDEX = C.wood_dark;

/** The roll-up loading bay (4 x 2) and the side personnel door (2 x 2). */
const DOORS = [
  { x: 3, y: 1, w: 4, h: 2, slices: [1, 2, 3], kind: 'delivery' },
  { x: 10, y: 1, w: 2, h: 2, slices: [1, 2], kind: 'delivery' },
];

/**
 * One wall slice: mid tone everywhere, lit along the south row, dark along the
 * north row and on the east/west columns, and a darker band on the three
 * lowest wall slices so the base of the shed reads as shadowed (R19).
 */
function wallSlice(v, z) {
  const lower = z <= 2;
  fill(v, 0, 0, z, W, L, 1, lower ? C.wall_mid : C.wall_light);
  fill(v, 0, 0, z, W, 1, 1, lower ? C.wall_mid : C.wall_light);
  fill(v, 0, L - 1, z, W, 1, 1, C.wall_dark);
  fill(v, 0, 1, z, 1, L - 2, 1, lower ? C.wall_dark : C.wall_mid);
  fill(v, W - 1, 1, z, 1, L - 2, 1, lower ? C.wall_dark : C.wall_mid);
  /* corrugation: one darker rib every other cell across the front */
  for (let x = 1; x < W - 1; x += 2) {
    fill(v, x, 0, z, 1, 1, 1, lower ? C.wall_dark : C.wall_mid);
  }
}

function build() {
  const v = volume(W, L, H);

  slab(v, 0, 0, 0, W, L, 1, C.sidewalk); // concrete apron, on the outlined edge row
  for (let z = 1; z < WALLS; z += 1) wallSlice(v, z);

  /* loading bay and personnel door, both painted on their own slices */
  for (const door of DOORS) {
    for (const z of door.slices) {
      fill(v, door.x, door.y, z, door.w, door.h, 1, DOOR_INDEX);
    }
    fill(v, door.x, 0, 0, door.w, 1, 1, C.metal_dark); // threshold on the apron
  }
  slab(v, 3, 0, 4, 4, 1, 1, C.metal_light); // lintel over the roll-up door
  fill(v, 3, 0, 5, 4, 1, 1, C.accent_yellow); // sign board above the bay

  /* clerestory windows along the front of the upper wall */
  for (const x of [1, 2, 8, 9, 11, 12]) fill(v, x, 0, 5, 1, 1, 1, C.sky_mid);
  /* two high windows on the north face, so the side shading has a second tone */
  for (const x of [4, 8]) fill(v, x, L - 1, 4, 2, 1, 1, C.sky_mid);

  /* hip roof: dark eave, two lighter decks, then the vents (R19) */
  roof(v, 0, 0, 6, W, L, 1, C.roof_dark);
  roof(v, 1, 1, 7, W - 2, L - 2, 1, C.roof_light);
  roof(v, 2, 2, 8, W - 4, L - 4, 1, C.roof_light);
  box(v, 4, 4, 8, 1, 1, 1, C.metal_dark); // roof vent
  box(v, 8, 4, 8, 1, 1, 1, C.metal_dark); // roof vent

  /* harbour-side detail: a bollard and a low pallet stack at the east end */
  box(v, W - 2, 7, 1, 1, 1, 3, C.metal_dark);
  slab(v, W - 2, 7, 4, 1, 1, 1, C.accent_yellow); // bollard cap
  box(v, 11, 6, 1, 2, 2, 1, C.wood_light);
  box(v, 11, 6, 2, 2, 2, 1, C.wood_dark);

  const def = model({
    id: ID,
    volume: v,
    height: H,
    doors: DOORS.map((door) => ({ x: door.x, y: door.y, z: door.slices[0], side: 'south', kind: door.kind })),
  });
  def.doorIndex = DOOR_INDEX;
  return def;
}

export const warehouse = build();

export default warehouse;

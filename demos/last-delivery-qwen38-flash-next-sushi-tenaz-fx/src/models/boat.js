/**
 * src/models/boat.js — a harbour mooring, the sixth building-scale prop (R18, R19).
 *
 * 8 x 16 footprint, 10 slices, bow at high y (north) in its own plan. The hull
 * is built row by row from a beam that tapers towards the bow and the stern, so
 * the stack reads as a boat and not a box; the waterline slice is dark, the
 * hull is red, the gunwale is lit wood and the cabin is shaded south-lit /
 * north-dark (R19). The south face of the cabin carries the windows.
 *
 * The boat is harbour furniture placed by `src/world/town.js` (T010) beside the
 * pier; it has no doors.
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { fill, model, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

export const ID = 'boat';
const W = 8;
const L = 16;
const H = 10;

/** Half-beam of the hull at length position `y`, in cells either side of x = 4. */
function beam(y) {
  if (y >= 13) return Math.max(1, 4 - (y - 12)); // bow taper
  if (y <= 1) return 3; // rounded stern
  return 4; // full beam amidships
}

/**
 * One hull slice: every row drawn from its beam, inset by `inset` so the stack
 * narrows as it rises. `lit` colours the two stern rows and `dark` the bow
 * rows, which is the side shading (R19) seen from the road.
 */
function hullSlice(v, z, inset, base, lit, dark) {
  for (let y = 0; y < L; y += 1) {
    const half = Math.max(1, beam(y) - inset);
    const index = y <= 1 ? lit : y >= 13 ? dark : base;
    fill(v, 4 - half, y, z, half * 2, 1, 1, index);
  }
}

/** The deck and cabin footprint, one cell inside the gunwale. */
function insetSlice(v, z, inset, base, lit, dark) {
  hullSlice(v, z, inset, base, lit, dark);
}

function build() {
  const v = volume(W, L, H);

  hullSlice(v, 0, 0, C.metal_dark, C.metal_dark, C.metal_dark); // waterline shadow
  hullSlice(v, 1, 0, C.accent_red, C.accent_yellow, C.accent_red);
  hullSlice(v, 2, 0, C.accent_red, C.accent_yellow, C.accent_red);
  hullSlice(v, 3, 1, C.accent_red, C.accent_yellow, C.accent_red);
  hullSlice(v, 4, 1, C.wood_light, C.wood_light, C.wood_dark); // gunwale

  /* deck: dark planks with a lit centre line, and a foredeck hatch */
  insetSlice(v, 5, 2, C.wood_dark, C.wood_dark, C.wood_dark);
  fill(v, 3, 2, 5, 2, 10, 1, C.wood_light);
  slab(v, 3, 12, 5, 2, 2, 1, C.metal_light); // fore hatch

  /* cabin: south face lit, north face dark (R19), windows on the lit side */
  insetSlice(v, 6, 3, C.wall_mid, C.wall_light, C.wall_dark);
  fill(v, 2, 4, 6, 4, 7, 1, C.wall_mid);
  fill(v, 2, 4, 6, 4, 1, 1, C.wall_light);
  fill(v, 2, 10, 6, 4, 1, 1, C.wall_dark);
  insetSlice(v, 7, 3, C.wall_mid, C.wall_light, C.wall_dark);
  fill(v, 2, 4, 7, 4, 1, 1, C.wall_light);
  fill(v, 2, 10, 7, 4, 1, 1, C.wall_dark);
  for (const x of [2, 4]) fill(v, x, 4, 7, 1, 1, 1, C.sky_mid); // cabin windows
  fill(v, 3, 6, 7, 2, 3, 1, C.wall_light); // companionway

  insetSlice(v, 8, 3, C.wall_mid, C.wall_light, C.wall_dark);
  fill(v, 2, 4, 8, 4, 7, 1, C.wall_mid);
  fill(v, 2, 4, 8, 4, 1, 1, C.wall_light);
  fill(v, 2, 10, 8, 4, 1, 1, C.wall_dark);

  /* roof, mast and a small flag */
  fill(v, 2, 4, 9, 4, 7, 1, C.roof_dark);
  fill(v, 3, 5, 9, 2, 2, 1, C.roof_light);
  slab(v, 3, 11, 9, 1, 1, 1, C.metal_light); // mast step
  slab(v, 3, 12, 9, 1, 1, 1, C.accent_yellow); // flag

  return model({ id: ID, volume: v, contact: { x: 4, y: 8, z: 0 }, height: H });
}

export const boat = build();

export default boat;

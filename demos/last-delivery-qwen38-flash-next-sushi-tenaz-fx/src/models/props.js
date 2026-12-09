/**
 * src/models/props.js — harbour and street props: crate, bench, hydrant (R18, R19).
 *
 * Three small models in one file, because they are the town's furniture and
 * share the same footprint budget (8 x 8 cells, at least 8 slices).
 *
 * The crate and the bench are authored as **text grids**, the shortcut
 * `kit.js` `model({slice, key, slices})` provides — one grid per face, cycled
 * over the stack — which is how a prop that is the same shape at every height
 * should be written (this is the path `notes/T004` left unexercised). The
 * bench's grids are painted with one colour and then shaded by side with
 * `shadeSliceBySide`, so a flat text picture still reads as a solid object
 * (R19). The hydrant is a small voxel stack, shaded by height.
 *
 * None of the three has doors: they are placed by `src/world/town.js` (T010)
 * as quayside, pavement and hill clutter.
 */
import { COLOUR_INDEX } from '../render/palette.js';
import { box, cylinder, grid, model, shadeSliceBySide, slab, volume } from './kit.js';

const C = COLOUR_INDEX;

/* ------------------------------------------------------------------ *
 * crate — text grids, the `model({slice, key, slices})` path
 * ------------------------------------------------------------------ */

export const CRATE_ID = 'crate';
const CRATE_SIZE = 8;
const CRATE_SLICES = 8;

/**
 * Two faces of one wooden crate, drawn as pictures: `CRATE_TOP` is the lid
 * with its diagonal brace, `CRATE_BODY` is a plank side. `d` is the dark metal
 * frame, `l` the plank shadow and `L` the lit plank (`l` is always the north
 * rim, so the top-down grid reads as lit from the camera side), and `.`
 * transparent. The palette has two wood tones, so the frame carries the third.
 */
const CRATE_TOP = [
  'dddddddd',
  'dlLLLLld',
  'dLLddLLd',
  'dLdLLdLd',
  'dLdLLdLd',
  'dLLddLLd',
  'dlLLLLld',
  'llllllll',
];

const CRATE_BODY = [
  'dddddddd',
  'dlLLLLld',
  'dlLddLld',
  'dlLddLld',
  'dlLddLld',
  'dlLLLLld',
  'dlLLLLld',
  'llllllll',
];

const CRATE_KEY = { d: 'metal_dark', l: 'wood_dark', L: 'wood_light' };

/** The crate's faces and key, exported so a check can rebuild its sheet from
 *  the text-grid path (`kit.js` `grid`) and prove that is how it is authored. */
export const CRATE_GRIDS = [CRATE_BODY, CRATE_TOP];
export const CRATE_KEY_MAP = CRATE_KEY;

function buildCrate() {
  return model({
    id: CRATE_ID,
    slice: CRATE_GRIDS,
    key: CRATE_KEY,
    slices: CRATE_SLICES,
    contact: { x: CRATE_SIZE / 2, y: CRATE_SIZE / 2, z: 0 },
    height: CRATE_SLICES,
  });
}

/* ------------------------------------------------------------------ *
 * bench — text grids shaded by side
 * ------------------------------------------------------------------ */

export const BENCH_ID = 'bench';
const BENCH_W = 8;
const BENCH_H = 8;
const BENCH_SLICES = 8;

/** Legs: four posts under the seat, at the ends of the bench. */
const BENCH_LEGS = [
  '........',
  '........',
  '.#....#.',
  '.#....#.',
  '.#....#.',
  '.#....#.',
  '........',
  '........',
];

/** The seat: a full-width plate of slats. */
const BENCH_SEAT = [
  '########',
  '########',
  '########',
  '########',
  '########',
  '########',
  '########',
  '########',
];

/** The backrest: the two north rows only, so it rises at the back. */
const BENCH_BACK = [
  '########',
  '########',
  '........',
  '........',
  '........',
  '........',
  '........',
  '........',
];

const BENCH_KEY = { '#': 'wood_light' };

/**
 * The bench's faces, in slice order, plus the side ramp each is painted with:
 * one colour in the rows, then `shadeSliceBySide` walks it dark at the north
 * edge to sunlit at the south, so a flat text picture reads as a solid object
 * (R19). Exported so a check can rebuild the sheet from `kit.js` `grid` and
 * prove that is how this model is authored.
 */
export const BENCH_ORDER = [
  BENCH_LEGS,
  BENCH_LEGS,
  BENCH_SEAT,
  BENCH_SEAT,
  BENCH_SEAT,
  BENCH_SEAT,
  BENCH_BACK,
  BENCH_BACK,
];
export const BENCH_KEY_MAP = BENCH_KEY;
export const BENCH_RAMP = ['wood_dark', 'wood_light', 'sand'];

/** One text grid, painted in one colour, shaded north-dark to south-lit. */
function shaded(rows) {
  return shadeSliceBySide(grid(rows, BENCH_KEY), BENCH_W, BENCH_H, BENCH_RAMP);
}

function buildBench() {
  return model({
    id: BENCH_ID,
    slices: BENCH_ORDER.map(shaded),
    sliceW: BENCH_W,
    sliceH: BENCH_H,
    contact: { x: BENCH_W / 2, y: BENCH_H / 2, z: 0 },
    height: BENCH_SLICES,
  });
}

/* ------------------------------------------------------------------ *
 * hydrant — voxel stack, shaded by height
 * ------------------------------------------------------------------ */

export const HYDRANT_ID = 'hydrant';
const Y = 8;
const YH = 10;

function buildHydrant() {
  const v = volume(Y, Y, YH);

  cylinder(v, 3, 3, 0, 2, 1, C.metal_dark); // base flange on the pavement
  cylinder(v, 3, 3, 1, 1, 1, C.metal_dark); // shoe
  /* barrel: red body, lit from above, with two side nozzle caps (R19) */
  for (let z = 2; z <= 6; z += 1) {
    cylinder(v, 3, 3, z, 1, 1, C.accent_red);
  }
  box(v, 1, 3, 3, 1, 1, 1, C.metal_dark); // west nozzle
  box(v, 6, 3, 3, 1, 1, 1, C.metal_dark); // east nozzle
  box(v, 3, 1, 4, 1, 1, 1, C.metal_dark); // south nozzle
  slab(v, 2, 2, 7, 3, 3, 1, C.metal_light); // bonnet
  slab(v, 3, 3, 8, 1, 1, 1, C.accent_yellow); // operating nut
  slab(v, 3, 3, 9, 1, 1, 1, C.metal_light); // nut cap

  return model({ id: HYDRANT_ID, volume: v, contact: { x: 4, y: 4, z: 0 }, height: YH });
}

export const crate = buildCrate();
export const bench = buildBench();
export const hydrant = buildHydrant();

export default { crate, bench, hydrant };

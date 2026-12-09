/**
 * src/render/sheets.js — model definitions to slice sheets.
 *
 * A sheet is the sprite-stack asset the renderer samples: one row of equal
 * top-down slices, the ground slice (index 0) at the left end (R1). Pixels
 * are palette indices, never RGB (D2), so a time-of-day change swaps the
 * index -> colour table and no sheet is rebuilt (R17).
 *
 * The build is deterministic (R14): the same definition always gives the
 * same bytes, in the same process and in a fresh one, because the layout is
 * a plain copy into a fixed-size buffer with no clock, no randomness and no
 * floating-point rounding. Sheets are cached by id, since a frame draws
 * dozens of stacks; `buildSheet(def, { cache: false })` skips the cache.
 *
 * DOM-free (D1): no canvas here, so Node checks and `evidence/` writers can
 * build the very same sheets the browser draws.
 */

import { PALETTE_SIZE } from './palette.js';

const TRANSPARENT = 0;

/** id -> sheet. Cleared by `clearSheetCache()`. */
const cache = new Map();

function fail(msg) {
  throw new Error(`sheets: ${msg}`);
}

function normaliseDefinition(def) {
  if (typeof def !== 'object' || def === null) fail('needs a model definition object');
  const { id } = def;
  if (typeof id !== 'string' || id.length === 0) fail('a model definition needs a string id');
  const sliceW = def.sliceW ?? def.w;
  const sliceH = def.sliceH ?? def.h;
  if (!Number.isInteger(sliceW) || sliceW < 1) fail(`model "${id}" needs an integer sliceW, got ${sliceW}`);
  if (!Number.isInteger(sliceH) || sliceH < 1) fail(`model "${id}" needs an integer sliceH, got ${sliceH}`);
  const slices = def.slices;
  if (!Array.isArray(slices) || slices.length === 0) fail(`model "${id}" needs a non-empty array of slices`);
  return { id, sliceW, sliceH, slices };
}

/**
 * Build a model's slice sheet: `{pixels, w, h, slices, sliceW, sliceH,
 * height, contact, doors, id}`. `pixels` is a `Uint8Array` of palette
 * indices, row-major, `w === sliceW * slices` and `h === sliceH`, i.e. one
 * row of equal slices with slice 0 on the left (R1).
 *
 * Every slice must be exactly `sliceW * sliceH` pixels and every pixel a
 * palette index, or the build throws: a sheet that is not one row of equal
 * slices cannot be sampled by the renderer (R77).
 *
 * @param {object} def model definition, as `src/models/kit.js` `model()` returns
 * @param {{cache?: boolean}} [options] `cache: false` builds without touching the cache
 */
export function buildSheet(def, options = {}) {
  const { id, sliceW, sliceH, slices } = normaliseDefinition(def);
  const useCache = options.cache !== false;
  if (useCache) {
    const hit = cache.get(id);
    if (hit) return hit;
  }

  const count = slices.length;
  const w = sliceW * count;
  const h = sliceH;
  const pixels = new Uint8Array(w * h);
  const perSlice = sliceW * sliceH;

  for (let z = 0; z < count; z += 1) {
    const slice = slices[z];
    if (!(slice instanceof Uint8Array)) {
      fail(`model "${id}" slice ${z} is not a Uint8Array of palette indices`);
    }
    if (slice.length !== perSlice) {
      fail(
        `model "${id}" slice ${z} is ${slice.length} pixels, ` +
          `but every slice must be ${sliceW}x${sliceH} = ${perSlice}`,
      );
    }
    /* Copy row by row: the sheet's row stride is `w`, not `sliceW`. */
    for (let y = 0; y < sliceH; y += 1) {
      pixels.set(slice.subarray(y * sliceW, (y + 1) * sliceW), y * w + z * sliceW);
    }
  }

  /* One pass over the buffer, so validation cannot depend on slice order. */
  for (let i = 0; i < pixels.length; i += 1) {
    const p = pixels[i];
    if (p !== TRANSPARENT && (p < 1 || p >= PALETTE_SIZE)) {
      fail(`model "${id}" pixel ${i} is ${p}, outside the palette 0..${PALETTE_SIZE - 1}`);
    }
  }

  const sheet = Object.freeze({
    id,
    pixels,
    w,
    h,
    slices: count,
    sliceW,
    sliceH,
    height: Number.isInteger(def.height) && def.height > 0 ? def.height : count,
    contact: Object.freeze({
      x: def.contact?.x ?? sliceW / 2,
      y: def.contact?.y ?? sliceH / 2,
      z: def.contact?.z ?? 0,
    }),
    doors: Object.freeze((def.doors ?? []).map((door) => Object.freeze({ ...door }))),
  });

  if (useCache) cache.set(id, sheet);
  return sheet;
}

/** The sheet of a model id already built, or `undefined`. */
export function sheetFor(id) {
  return cache.get(id);
}

/** Every sheet built so far, in build order. */
export function builtSheets() {
  return [...cache.values()];
}

/** Drop the cache, so a rebuild goes through the builder again. */
export function clearSheetCache() {
  cache.clear();
}

/**
 * A copy of one slice of a sheet, top-down, `sliceW x sliceH`. The renderer
 * samples the sheet directly; this is for checks and for `evidence/` dumps.
 */
export function sheetSlice(sheet, z) {
  if (!Number.isInteger(z) || z < 0 || z >= sheet.slices) {
    throw new RangeError(`sheet "${sheet.id}" has no slice ${z} (0..${sheet.slices - 1})`);
  }
  const out = new Uint8Array(sheet.sliceW * sheet.sliceH);
  for (let y = 0; y < sheet.h; y += 1) {
    out.set(sheet.pixels.subarray(y * sheet.w + z * sheet.sliceW, y * sheet.w + (z + 1) * sheet.sliceW), y * sheet.sliceW);
  }
  return out;
}

export default { buildSheet, sheetFor, builtSheets, clearSheetCache, sheetSlice };

/**
 * src/models/kit.js — voxel helpers that write palette indices into slice grids.
 *
 * A model is authored here as code (R13): a `volume` is a plain
 * `Uint8Array` of `width * height * depth` cells holding palette indices
 * (0 = transparent), and `box`, `cylinder`, `steps`, `slab` and `roof` fill
 * cells in it. `volumeToSlices` turns that into one grid per height level,
 * top-down, and `grid(textRows)` lets a model carry per-slice text art.
 * `model()` puts the slices into the definition `src/render/sheets.js`
 * builds into a sheet.
 *
 * Coordinates: x is width (west → east), y is height (south → north), z is
 * depth (ground → up). A slice is the z = constant plane read top-down with
 * row 0 = max y = north, so the sheet's slices are top-down grids and the
 * renderer's rotation (R3) turns them into the screen.
 *
 * DOM-free and palette-only (D1, D2): nothing here imports a canvas, and
 * every value written is an index from `COLOUR_INDEX`.
 */

import { COLOUR_INDEX, PALETTE_SIZE } from '../render/palette.js';
import CONFIG from '../config.js';

const TRANSPARENT = 0;

/* ------------------------------------------------------------------ *
 * volumes
 * ------------------------------------------------------------------ */

/**
 * An empty (fully transparent) voxel volume of `width x height x depth`
 * cells, `depth` slices tall.
 */
export function volume(width, height, depth) {
  for (const [name, value] of [['width', width], ['height', height], ['depth', depth]]) {
    if (!Number.isInteger(value) || value < 1) {
      throw new TypeError(`volume ${name} must be an integer >= 1, got ${value}`);
    }
  }
  return {
    width,
    height,
    depth,
    cells: new Uint8Array(width * height * depth),
    default: TRANSPARENT,
  };
}

function checkIndex(index, what) {
  if (!Number.isInteger(index) || index < 0 || index >= PALETTE_SIZE) {
    throw new RangeError(`${what} is ${index}, not a palette index 0..${PALETTE_SIZE - 1}`);
  }
  return index;
}

/** Read one cell. Out of bounds is transparent, so callers need no guards. */
export function cellAt(v, x, y, z) {
  if (x < 0 || y < 0 || z < 0 || x >= v.width || y >= v.height || z >= v.depth) {
    return TRANSPARENT;
  }
  return v.cells[(z * v.height + y) * v.width + x];
}

/** Write one cell; out-of-bounds writes are clipped. */
export function setCell(v, x, y, z, index) {
  if (x < 0 || y < 0 || z < 0 || x >= v.width || y >= v.height || z >= v.depth) return v;
  v.cells[(z * v.height + y) * v.width + x] = checkIndex(index, 'index');
  return v;
}

/** Fill the box `[x, x+w) x [y, y+h) x [z, z+d)` with one index. */
export function fill(v, x, y, z, w, h, d, index) {
  checkIndex(index, 'fill index');
  for (let cz = z; cz < z + d; cz += 1) {
    for (let cy = y; cy < y + h; cy += 1) {
      for (let cx = x; cx < x + w; cx += 1) setCell(v, cx, cy, cz, index);
    }
  }
  return v;
}

/** Paint one index onto the cells of `v` that currently hold `from`. */
export function paint(v, from, to) {
  checkIndex(from, 'paint from');
  checkIndex(to, 'paint to');
  const { cells } = v;
  for (let i = 0; i < cells.length; i += 1) if (cells[i] === from) cells[i] = to;
  return v;
}

/**
 * The volume's own footprint: every cell of every slice, so a model that is
 * all wall still has a silhouette. Handy as the base of a `model()` built
 * from text grids rather than voxels.
 */
export function footprint(v) {
  return {
    id: 'footprint',
    sliceW: v.width,
    sliceH: v.height,
    slices: Array.from({ length: v.depth }, (_, z) => {
      const out = new Uint8Array(v.width * v.height);
      for (let y = 0; y < v.height; y += 1) {
        for (let x = 0; x < v.width; x += 1) out[y * v.width + x] = cellAt(v, x, y, z);
      }
      return out;
    }),
  };
}

/* ------------------------------------------------------------------ *
 * shape helpers
 * ------------------------------------------------------------------ */

/** A solid rectangular block of one colour (R13). */
export function box(v, x, y, z, w, h, d, index) {
  return fill(v, x, y, z, w, h, d, index);
}

/** A flat plate `d` cells thick — floors, awnings, signs, benches. */
export function slab(v, x, y, z, w, h, d = 1, index) {
  return fill(v, x, y, z, w, h, d, index);
}

/**
 * A right circular cylinder (or a filled disc when `d` is 1) of radius `r`
 * about centre (cx, cy), from slice `z` up `d` slices. Distance is measured
 * in cell centres, so radius 1 is a single cell and radius 2 a 5x5 disc.
 */
export function cylinder(v, cx, cy, z, r, d = 1, index) {
  checkIndex(index, 'cylinder index');
  if (!Number.isInteger(r) || r < 0) throw new TypeError(`cylinder radius must be an integer >= 0, got ${r}`);
  const rr = (r + 0.5) * (r + 0.5);
  for (let dz = 0; dz < d; dz += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (dx * dx + dy * dy <= rr) setCell(v, cx + dx, cy + dy, z + dz, index);
      }
    }
  }
  return v;
}

/**
 * A climbing staircase: step `k` is the plate at slice `z + k` covering
 * `[x+k, x+k+w-k) x [y+k, y+k+d-k)`, so the flight shrinks as it rises.
 * `h` is the number of steps.
 */
export function steps(v, x, y, z, w, d, h, index) {
  checkIndex(index, 'steps index');
  if (!Number.isInteger(h) || h < 1) throw new TypeError(`steps height must be an integer >= 1, got ${h}`);
  for (let k = 0; k < h; k += 1) {
    const cw = w - k;
    const cd = d - k;
    if (cw <= 0 || cd <= 0) break;
    fill(v, x + k, y + k, z + k, cw, cd, 1, index);
  }
  return v;
}

/**
 * A hip roof: from slice `z` up `h` slices each side moves in by one cell,
 * so the top is a ridge (odd span) or a flat cap (even span).
 */
export function roof(v, x, y, z, w, h, d, index) {
  checkIndex(index, 'roof index');
  for (let k = 0; k < d; k += 1) {
    const rw = w - 2 * k;
    const rh = h - 2 * k;
    if (rw <= 0 || rh <= 0) break;
    fill(v, x + k, y + k, z + k, rw, rh, 1, index);
  }
  return v;
}

/* ------------------------------------------------------------------ *
 * shading (R19)
 * ------------------------------------------------------------------ */

function rampFor(ramp) {
  if (typeof ramp === 'string') {
    const base = COLOUR_INDEX[ramp];
    if (base === undefined) throw new TypeError(`unknown palette colour name "${ramp}"`);
    return [base];
  }
  if (Array.isArray(ramp)) {
    return ramp.map((nameOrIndex, i) =>
      typeof nameOrIndex === 'number'
        ? checkIndex(nameOrIndex, `ramp[${i}]`)
        : checkIndex(COLOUR_INDEX[nameOrIndex] ?? TRANSPARENT, `ramp[${i}] "${nameOrIndex}"`),
    );
  }
  throw new TypeError('ramp must be an array of palette names or indices, or a colour name');
}

/**
 * Pick the ramp entry for a position `t` in [0, 1]: the ramp is walked
 * evenly, so a 3-entry ramp changes at 1/3 and 2/3.
 */
function rampIndex(ramp, t) {
  const clamped = Math.min(1, Math.max(0, t));
  const slot = Math.min(ramp.length - 1, Math.floor(clamped * ramp.length));
  return ramp[slot];
}

/**
 * Shade a volume by height: the ground slice gets the first ramp entry and
 * the top slice the last, so a stack reads as lit from above rather than as
 * one flat colour (R19). The default ramp darkens downwards; pass a ramp of
 * any length for another colour family.
 */
export function shadeByHeight(v, ramp = ['wall_dark', 'wall_mid', 'wall_light']) {
  const table = rampFor(ramp);
  const { cells } = v;
  const perSlice = v.width * v.height;
  const span = v.depth > 1 ? v.depth - 1 : 1;
  for (let z = 0; z < v.depth; z += 1) {
    const wanted = rampIndex(table, z / span);
    const start = z * perSlice;
    for (let i = start; i < start + perSlice; i += 1) {
      if (cells[i] !== TRANSPARENT) cells[i] = wanted;
    }
  }
  return v;
}

/**
 * Shade a volume by side: south (low y, the side facing the camera) is the
 * lit end of the ramp and north the dark end, so the four sides of a box
 * read as four faces (R19). East and west are given the mid tone.
 */
export function shadeBySide(v, ramp = ['wall_light', 'wall_mid', 'wall_dark']) {
  const table = rampFor(ramp);
  const spanY = v.height > 1 ? v.height - 1 : 1;
  const spanX = v.width > 1 ? v.width - 1 : 1;
  for (let z = 0; z < v.depth; z += 1) {
    for (let y = 0; y < v.height; y += 1) {
      for (let x = 0; x < v.width; x += 1) {
        const at = (z * v.height + y) * v.width + x;
        if (v.cells[at] === TRANSPARENT) continue;
        const onEdgeX = x === 0 || x === v.width - 1;
        const t = onEdgeX && y !== 0 && y !== v.height - 1 ? 0.5 : y / spanY;
        v.cells[at] = rampIndex(table, t);
      }
    }
  }
  return v;
}

/**
 * Shade one slice grid in place by side, for models authored as text grids
 * rather than voxels. `w` x `h` row-major, row 0 = north (the dark side).
 */
export function shadeSliceBySide(pixels, w, h, ramp = ['wall_dark', 'wall_mid', 'wall_light']) {
  const table = rampFor(ramp);
  const spanY = h > 1 ? h - 1 : 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = y * w + x;
      if (pixels[at] === TRANSPARENT) continue;
      const onEdgeX = x === 0 || x === w - 1;
      const t = onEdgeX && y !== 0 && y !== h - 1 ? 0.5 : y / spanY;
      pixels[at] = rampIndex(table, t);
    }
  }
  return pixels;
}

/* ------------------------------------------------------------------ *
 * outlines and text grids
 * ------------------------------------------------------------------ */

/**
 * A 1-per-pixel mask of the silhouette edge of a slice: opaque pixels with a
 * transparent 4-neighbour. The renderer (R9) draws the outline once around a
 * finished stack, so this is a helper for models that want a hard edge on a
 * single grid, not something `buildSheet` applies.
 */
export function outlineMask(pixels, w, h) {
  if (pixels.length !== w * h) throw new RangeError(`outlineMask needs ${w * h} pixels, got ${pixels.length}`);
  const mask = new Uint8Array(w * h);
  const opaque = (x, y) =>
    x >= 0 && y >= 0 && x < w && y < h && pixels[y * w + x] !== TRANSPARENT;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = y * w + x;
      if (pixels[at] === TRANSPARENT) continue;
      if (!opaque(x + 1, y) || !opaque(x - 1, y) || !opaque(x, y + 1) || !opaque(x, y - 1)) {
        mask[at] = 1;
      }
    }
  }
  return mask;
}

/**
 * One slice from text rows: each row is a string, each character looked up in
 * `key` (a colour name, an index, or a map of character -> index). Rows of
 * unequal length are padded with transparent, so a model can be written as
 * an easy-to-read picture.
 */
export function grid(rows, key = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new TypeError('grid needs a non-empty array of text rows');
  }
  const map = (token) => {
    if (typeof token === 'number') return checkIndex(token, 'grid index');
    if (typeof token === 'string') {
      const named = COLOUR_INDEX[token];
      if (named === undefined) throw new TypeError(`grid key maps to unknown colour "${token}"`);
      return named;
    }
    throw new TypeError(`grid key value must be a colour name or index, got ${token}`);
  };
  const resolve =
    typeof key === 'function' ? key : (ch) => (key[ch] === undefined ? TRANSPARENT : map(key[ch]));
  const w = rows.reduce((max, row) => Math.max(max, String(row).length), 0);
  if (w === 0) throw new TypeError('grid rows are all empty');
  const pixels = new Uint8Array(w * rows.length);
  for (let y = 0; y < rows.length; y += 1) {
    const row = String(rows[y]);
    for (let x = 0; x < row.length; x += 1) pixels[y * w + x] = resolve(row[x]);
  }
  return pixels;
}

/* ------------------------------------------------------------------ *
 * volumes -> slices -> model definitions
 * ------------------------------------------------------------------ */

/**
 * Flatten a volume into one top-down grid per slice, index 0 = the ground
 * slice. Deterministic: the same volume always gives the same bytes.
 */
export function volumeToSlices(v) {
  const out = [];
  for (let z = 0; z < v.depth; z += 1) {
    const pixels = new Uint8Array(v.width * v.height);
    for (let y = 0; y < v.height; y += 1) {
      const north = v.height - 1 - y; // row 0 is the north edge
      for (let x = 0; x < v.width; x += 1) {
        pixels[y * v.width + x] = cellAt(v, x, north, z);
      }
    }
    out.push(pixels);
  }
  return out;
}

/**
 * A model definition: `{id, sliceW, sliceH, slices, doors, contact, height}`,
 * the shape `src/render/sheets.js` builds. Give it either a `volume` (voxel
 * code) or `slices` / `slice` (per-slice text grids), plus optional `doors`
 * in world units (x across width, y across height, z up from the ground) and
 * a `contact` point, which default to the centre of the footprint and the
 * ground.
 */
export function model(spec) {
  if (typeof spec !== 'object' || spec === null) throw new TypeError('model needs a definition object');
  const { id, name = id } = spec;
  if (typeof id !== 'string' || id.length === 0) {
    throw new TypeError('model needs a string id');
  }
  let sliceW;
  let sliceH;
  let slices;
  if (spec.volume) {
    const v = spec.volume;
    sliceW = v.width;
    sliceH = v.height;
    slices = volumeToSlices(v);
  } else if (Array.isArray(spec.slices)) {
    slices = spec.slices;
    sliceW = spec.sliceW;
    sliceH = spec.sliceH;
  } else if (spec.slice) {
    // `slice` is one grid (an array of row strings) or a list of grids, one
    // per slice; `slices` is the number of slices to lay out (repeated).
    const grids = typeof spec.slice[0] === 'string' ? [spec.slice] : spec.slice;
    const key = spec.key ?? {};
    const count = Number.isInteger(spec.slices) ? spec.slices : 8;
    const built = grids.map((rows) => grid(rows, key));
    sliceW = grids[0].reduce((max, row) => Math.max(max, String(row).length), 0);
    sliceH = grids[0].length;
    slices = Array.from({ length: count }, (_, i) => built[i % built.length]);
  } else {
    throw new TypeError(`model "${id}" needs a volume, slices or a slice grid`);
  }
  if (!Array.isArray(slices) || slices.length === 0) {
    throw new TypeError(`model "${id}" needs at least one slice`);
  }
  if (!Number.isInteger(sliceW) || !Number.isInteger(sliceH)) {
    throw new TypeError(`model "${id}" needs integer sliceW and sliceH`);
  }
  const doors = (spec.doors ?? []).map((door, i) => {
    if (typeof door !== 'object' || door === null) {
      throw new TypeError(`model "${id}" door ${i} needs x and y`);
    }
    return {
      x: door.x,
      y: door.y,
      z: door.z ?? 0,
      side: door.side,
      kind: door.kind ?? 'delivery',
    };
  });
  return {
    id,
    name,
    sliceW,
    sliceH,
    slices: slices.map((pixels) => pixels),
    doors,
    contact: { x: spec.contact?.x ?? sliceW / 2, y: spec.contact?.y ?? sliceH / 2, z: 0 },
    height: spec.height ?? slices.length,
    spacing: spec.spacing ?? CONFIG.SPACING,
    s: spec.s ?? CONFIG.SQUASH,
  };
}

export default {
  volume,
  cellAt,
  setCell,
  fill,
  paint,
  footprint,
  box,
  slab,
  cylinder,
  steps,
  roof,
  shadeByHeight,
  shadeBySide,
  shadeSliceBySide,
  outlineMask,
  grid,
  volumeToSlices,
  model,
};

/**
 * src/render/stacks.js — sprite-stack geometry, in whole screen pixels.
 *
 * Pure maths: no canvas, no DOM, no palette, so a Node check can prove the
 * reference bounds of R12 and `src/render/renderer.js` (T005) can rasterise
 * the very same numbers. One place owns the order of operations, which is the
 * order the spec states it (R3, R4, R5):
 *
 *   1. rotate the slice about its centre by (object angle - camera angle)  R3
 *   2. squash vertically: scaled height = round(rotatedHeight * s)         R4
 *   3. lift up the screen by round(z * spacing)                            R5
 *
 * Stack-local screen space: origin at the stack's ground contact point,
 * x to the right, y *down* the screen (canvas convention), so a lift is a
 * decrease in y. Every number a function here returns is an integer, which is
 * what keeps stack positions on whole pixels (R8).
 */

import CONFIG from '../config.js';

/* Snap the cos/sin of an axis-aligned angle to exactly -1, 0 or 1, so a
   90-degree rotation is 12x8 and not 13x8 because Math.cos(Math.PI / 2) is
   6.1e-17. The sign is kept: groundContact rotates by the camera angle. */
const SNAP = 1e-9;

function unit(value) {
  const a = Math.abs(value);
  if (a < SNAP) return 0;
  if (a > 1 - SNAP) return value < 0 ? -1 : 1;
  return value;
}

function positiveInteger(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive finite number, got ${value}`);
  }
  return value;
}

function integerCount(value, name) {
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError(`${name} must be an integer >= 1, got ${value}`);
  }
  return value;
}

function sliceIndex(value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`slice index z must be an integer >= 0, got ${value}`);
  }
  return value;
}

/** The squash factor `s` (R4): a finite, non-negative multiplier. */
function squashOf(s) {
  const value = s === undefined || s === null ? CONFIG.SQUASH : s;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`squash s must be a finite number >= 0, got ${value}`);
  }
  return value;
}

/** The lift per slice of height `spacing` (R5). */
function spacingOf(spacing) {
  const value = spacing === undefined || spacing === null ? CONFIG.SPACING : spacing;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`spacing must be a finite number >= 0, got ${value}`);
  }
  return value;
}

/**
 * R3: the angle a stack's slices are rotated by is the object's angle seen
 * from the camera, wrapped to (-180, 180] so a sweep of angles stays small.
 */
export function relativeAngle(objectAngleDeg, camAngleDeg = 0) {
  const raw = objectAngleDeg - camAngleDeg;
  if (!Number.isFinite(raw)) throw new TypeError(`angle must be finite, got ${raw}`);
  let wrapped = raw % 360;
  if (wrapped > 180) wrapped -= 360;
  if (wrapped <= -180) wrapped += 360;
  return wrapped;
}

/**
 * Size of the box a `w` x `h` slice fills after being rotated about its
 * centre by `angleDeg` (R3). This is the canvas the renderer rotates into, so
 * its drawn bounds are these bounds: the rotated rectangle reaches its extreme
 * x at a corner, which is one pixel column wide.
 */
export function rotatedSize(w, h, angleDeg) {
  positiveInteger(w, 'slice width');
  positiveInteger(h, 'slice height');
  const rad = (relativeAngle(angleDeg, 0) * Math.PI) / 180;
  const c = Math.abs(unit(Math.cos(rad)));
  const s = Math.abs(unit(Math.sin(rad)));
  return {
    w: Math.ceil(w * c + h * s),
    h: Math.ceil(w * s + h * c),
  };
}

/**
 * Bounds of one slice of a stack, in stack-local screen space.
 *
 * @param {number} w      slice width in pixels (unrotated)
 * @param {number} h      slice height in pixels (unrotated)
 * @param {number} angleDeg  rotation applied to the slice (R3)
 * @param {number} [s]    squash factor (R4), default CONFIG.SQUASH
 * @param {number} [z]    slice index from the ground, 0-based
 * @param {number} [spacing] pixels of lift per slice (R5), default CONFIG.SPACING
 * @returns {{x:number,y:number,w:number,h:number}} top-left box, y down
 */
export function sliceBounds(w, h, angleDeg, s, z = 0, spacing = undefined) {
  const lift = Math.round(sliceIndex(z) * spacingOf(spacing));
  const rotated = rotatedSize(w, h, angleDeg);
  const scaled = Math.round(rotated.h * squashOf(s)); // R4, on the rotated height
  return {
    x: -Math.floor(rotated.w / 2),
    y: -scaled - lift, // R5: lifted up the screen from the ground contact point
    w: rotated.w,
    h: scaled,
  };
}

/**
 * Every slice of a stack, bottom (z = 0) first — the order the renderer draws
 * them in, since a stack is drawn slice by slice but sorted as a whole (R7).
 */
export function sliceRects(model, angleDeg, s, spacing) {
  const { sliceW, sliceH, slices } = normaliseModel(model);
  const out = [];
  for (let z = 0; z < slices; z += 1) {
    out.push(sliceBounds(sliceW, sliceH, angleDeg, s, z, spacing));
  }
  return out;
}

function normaliseModel(model) {
  if (typeof model !== 'object' || model === null) {
    throw new TypeError('stackBounds needs a model object');
  }
  const sliceW = positiveInteger(model.sliceW ?? model.w, 'sliceW');
  const sliceH = positiveInteger(model.sliceH ?? model.h, 'sliceH');
  const slices = integerCount(model.slices ?? model.zCount, 'slices');
  return { sliceW, sliceH, slices };
}

/**
 * Drawn bounds of a whole stack (R12): the union of its slices, with no
 * outline (R9 draws the outline once, around the finished stack, and the
 * reference numbers of R12 are measured without it).
 *
 * `angleDeg`, `s` and `spacing` may be given positionally or as fields of the
 * model object; a positional argument wins.
 *
 * @returns {{w:number,h:number}}
 */
export function stackBounds(model, angleDeg, s, spacing) {
  const rect = stackRect(model, angleDeg, s, spacing);
  return { w: rect.w, h: rect.h };
}

/** The union box itself, so a renderer knows where to put it. */
export function stackRect(model, angleDeg, s, spacing) {
  const { sliceW, sliceH, slices } = normaliseModel(model);
  const angle = angleDeg === undefined ? (model.angleDeg ?? 0) : angleDeg;
  const squash = s === undefined ? model.s : s;
  const gap = spacing === undefined ? model.spacing : spacing;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let z = 0; z < slices; z += 1) {
    const b = sliceBounds(sliceW, sliceH, angle, squash, z, gap);
    minX = Math.min(minX, b.x);
    maxX = Math.max(maxX, b.x + b.w);
    minY = Math.min(minY, b.y);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * R7 + R8: where a stack touches the ground on screen. The world position is
 * read relative to the camera, turned by the camera's angle, and rounded to
 * whole pixels, so depth sorting and placement never work in fractions.
 *
 * @param {{x:number,y:number}} world  ground position of the stack
 * @param {{x?:number,y?:number,angle?:number,zoom?:number,offsetX?:number,offsetY?:number}} [cam]
 * @returns {{x:number,y:number}} screen pixel of the ground contact point
 */
export function groundContact(world, cam = {}) {
  if (typeof world !== 'object' || world === null) {
    throw new TypeError('groundContact needs a world position');
  }
  const angle = relativeAngle(cam.angle ?? 0, 0);
  const rad = (angle * Math.PI) / 180;
  const c = unit(Math.cos(rad));
  const s = unit(Math.sin(rad));
  const dx = world.x - (cam.x ?? 0);
  const dy = world.y - (cam.y ?? 0);
  /* Rotate the offset by -camera angle: the camera looks "up" the screen. */
  const zoom = cam.zoom === undefined ? 1 : cam.zoom;
  const rx = (dx * c + dy * s) * zoom + (cam.offsetX ?? 0);
  const ry = (-dx * s + dy * c) * zoom + (cam.offsetY ?? 0);
  return { x: Math.round(rx), y: Math.round(ry) };
}

/**
 * Draw order for whole stacks (R7): higher on the screen first, so a stack
 * whose ground contact is lower on the screen is drawn later, in front.
 * Compares ground contacts, never slices.
 */
export function compareStackDepth(a, b) {
  return a.y - b.y || a.x - b.x;
}

/**
 * Stacks in draw order. Each item needs a ground position: `x`/`y`, or a
 * `ground` point. Ties keep the input order, so a frame is reproducible.
 */
export function sortStacks(stacks, cam = {}) {
  return stacks
    .map((stack, index) => ({ stack, index, contact: groundContact(stack.ground ?? stack, cam) }))
    .sort((a, b) => compareStackDepth(a.contact, b.contact) || a.index - b.index)
    .map((entry) => entry.stack);
}

export default {
  relativeAngle,
  rotatedSize,
  sliceBounds,
  sliceRects,
  stackBounds,
  stackRect,
  groundContact,
  compareStackDepth,
  sortStacks,
};

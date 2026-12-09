/**
 * src/render/renderer.js — the sprite-stack renderer, on a plain pixel buffer.
 *
 * No canvas API anywhere in the drawing path (D1): a framebuffer is an RGBA byte
 * buffer the game fills itself, so a Node check rasterises exactly what the
 * browser shows. The only function that touches a canvas is `blitUpscale()`,
 * which puts the finished low-res buffer on the display canvas at a whole-number
 * factor with pixelated scaling (R11).
 *
 * One frame, in the order the spec states it:
 *
 *   1. the ground layer fills the buffer                       (scene.ground)
 *   2. whole stacks are sorted by their on-screen ground contact,
 *      the one lower on the screen drawn later                 (R7)
 *   3. each stack is drawn slice 0 first, then every higher
 *      slice, so a higher slice covers a lower one             (R2)
 *      nearest-neighbour rotate (R3) -> squash (R4) -> lift (R5),
 *      all through src/render/stacks.js, so the numbers are the
 *      ones T003 proved and the bounds of R12 hold
 *   4. the outline is drawn once around the finished stack,
 *      1 px, dark palette colour, never per slice              (R9)
 *
 * Every position is a whole pixel (R8): `groundContact` and `sliceBounds`
 * return integers, and sampling is nearest-neighbour, so no smoothing and no
 * anti-aliasing can appear anywhere in the frame (R6). Pixels are palette
 * indices resolved through one index -> colour table, so a frame can only ever
 * hold colours of the active palette (R76).
 *
 * Allocation-light for T021 (under 8 ms/frame at 480x270 with the town on
 * screen): one reused scratch buffer holds a stack's slice composite, the
 * rotation map is built once per stack (not per slice), and pixels are written
 * through a Uint32 view of the same bytes.
 */

import CONFIG from '../config.js';
import { COLOUR_INDEX, PALETTE_SIZE, activePalette } from './palette.js';
import { buildSheet } from './sheets.js';
import {
  groundContact,
  relativeAngle,
  rotatedSize,
  sliceBounds,
  sortStacks,
} from './stacks.js';

const TRANSPARENT = 0;

/* ------------------------------------------------------------------ *
 * framebuffer
 * ------------------------------------------------------------------ */

/* One 4-byte write per pixel is the hot loop, so pixels are also reachable as
   32-bit words. Pack colours the way this machine lays bytes out. */
const LITTLE_ENDIAN = (() => {
  const bytes = new Uint8Array([0x11, 0x22, 0x33, 0x44]);
  return new Uint32Array(bytes.buffer)[0] === 0x44332211;
})();

function packWord(r, g, b, a) {
  return LITTLE_ENDIAN
    ? (((a << 24) | (b << 16) | (g << 8) | r) >>> 0)
    : (((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
}

/**
 * A low-resolution pixel buffer: `{width, height, pixels, words}`, `pixels`
 * row-major RGBA (4 bytes per pixel), `words` the same bytes as 32-bit values.
 * Fully transparent to start, so a frame that draws nothing shows nothing.
 */
export function createFramebuffer(width, height) {
  for (const [name, value] of [['width', width], ['height', height]]) {
    if (!Number.isInteger(value) || value < 1) {
      throw new TypeError(`framebuffer ${name} must be an integer >= 1, got ${value}`);
    }
  }
  const pixels = new Uint8Array(width * height * 4);
  return { width, height, pixels, words: new Uint32Array(pixels.buffer) };
}

/** palette object -> {rgb, words}, cached by identity (R17: three tables). */
const tables = new Map();

/**
 * The index -> colour lookup one draw call resolves through. `palette` is a
 * table from `src/render/palette.js` (or the active one); index 0 is
 * transparent, every other entry must be a '#rrggbb' colour of that table.
 */
export function colourTable(palette) {
  const table = palette ?? activePalette();
  const hit = tables.get(table);
  if (hit) return hit;
  if (!Array.isArray(table) || table.length !== PALETTE_SIZE) {
    throw new TypeError(`palette must be an array of ${PALETTE_SIZE} colours`);
  }
  const rgb = new Uint8Array(PALETTE_SIZE * 3);
  const words = new Uint32Array(PALETTE_SIZE);
  for (let i = 0; i < PALETTE_SIZE; i += 1) {
    if (i === TRANSPARENT) continue; // stays 0,0,0 with alpha 0
    const hex = table[i];
    if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
      throw new TypeError(`palette index ${i} is ${hex}, not #rrggbb`);
    }
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 0xff;
    const g = (n >> 8) & 0xff;
    const b = n & 0xff;
    rgb[i * 3] = r;
    rgb[i * 3 + 1] = g;
    rgb[i * 3 + 2] = b;
    words[i] = packWord(r, g, b, 255);
  }
  const built = Object.freeze({ rgb, words });
  tables.set(table, built);
  return built;
}

/** Paint one palette index over the whole buffer (alpha 0 clears it). */
export function clearFramebuffer(fb, index = TRANSPARENT, palette) {
  fb.words.fill(index === TRANSPARENT ? 0 : colourTable(palette).words[index]);
  return fb;
}

/**
 * Paint the sky (R23): the whole buffer takes the active palette's far sky
 * colour, and the rows just above the horizon take the mid one, so a shift
 * reads as late afternoon -> dusk -> night without any blending (R17 — the
 * colours come from whichever table is active).
 *
 * It is painted *before* the ground layer, which only writes its own opaque
 * pixels, so the sky shows wherever the town does not reach. That is what
 * removes the black wedge above the ground's rotated top edge: the sky is
 * painted over the whole frame, so no pixel can be left unpainted.
 */
export function drawSky(fb, palette, options = {}) {
  const horizon = Math.max(0, Math.min(fb.height, Math.round(options.horizonY ?? CONFIG.HORIZON_Y)));
  const glow = Math.max(0, Math.min(horizon, Math.round(options.glowRows ?? CONFIG.SKY_GLOW_ROWS)));
  const table = colourTable(palette);
  const far = table.words[COLOUR_INDEX.sky_far];
  const mid = table.words[COLOUR_INDEX.sky_mid];
  fb.words.fill(far);
  for (let y = horizon - glow; y < horizon; y += 1) {
    fb.words.fill(mid, y * fb.width, y * fb.width + fb.width);
  }
  return fb;
}

/** Paint one palette index over a screen-space rectangle, clipped to the buffer. */
export function fillRect(fb, x, y, w, h, index, palette) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(fb.width, Math.round(x + w));
  const y1 = Math.min(fb.height, Math.round(y + h));
  if (x1 <= x0 || y1 <= y0) return;
  const word = index === TRANSPARENT ? 0 : colourTable(palette).words[index];
  for (let row = y0; row < y1; row += 1) fb.words.fill(word, row * fb.width + x0, row * fb.width + x1);
}

/** `[r, g, b, a]` of one pixel, or null outside the buffer. */
export function pixelAt(fb, x, y) {
  if (x < 0 || y < 0 || x >= fb.width || y >= fb.height) return null;
  const i = (y * fb.width + x) * 4;
  return [fb.pixels[i], fb.pixels[i + 1], fb.pixels[i + 2], fb.pixels[i + 3]];
}

/** '#rrggbb' of one pixel, or null where it is transparent. */
export function colourAt(fb, x, y) {
  const p = pixelAt(fb, x, y);
  if (!p || p[3] === 0) return null;
  return `#${((p[0] << 16) | (p[1] << 8) | p[2]).toString(16).padStart(6, '0')}`;
}

/** Is anything drawn at this pixel? */
export function opaqueAt(fb, x, y) {
  if (x < 0 || y < 0 || x >= fb.width || y >= fb.height) return false;
  return fb.pixels[(y * fb.width + x) * 4 + 3] !== 0;
}

/** Box of everything drawn (alpha > 0), or null for an empty frame. */
export function drawnBounds(fb) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < fb.height; y += 1) {
    for (let x = 0; x < fb.width; x += 1) {
      if (fb.pixels[(y * fb.width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Every colour a frame actually shows, as '#rrggbb' strings (R76). */
export function distinctColours(fb) {
  const out = new Set();
  for (let i = 3; i < fb.pixels.length; i += 4) {
    if (fb.pixels[i] === 0) continue;
    const r = fb.pixels[i - 3];
    const g = fb.pixels[i - 2];
    const b = fb.pixels[i - 1];
    out.add(`#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * slice rasterisation
 * ------------------------------------------------------------------ */

/* The same snap stacks.js uses, so a 90-degree rotation is exact. */
const SNAP = 1e-9;

function unit(value) {
  const a = Math.abs(value);
  if (a < SNAP) return 0;
  if (a > 1 - SNAP) return value < 0 ? -1 : 1;
  return value;
}

/**
 * The nearest-neighbour inverse map for one slice of `sliceW x sliceH` rotated
 * by `angleDeg` and squashed to `round(rotatedHeight * s)`: for every screen
 * pixel of the slice box, the source pixel index within a slice, or -1.
 *
 * Built once per stack and reused for every slice, because rotation and squash
 * do not depend on the slice — only the lift does (R5).
 *
 * `stride` is the sheet's row width (`sliceW * slices`), so a stored address
 * plus the slice's own column offset is the index of the source pixel in the
 * sheet: one multiply per stack, not per pixel.
 */
function rotationMap(sliceW, sliceH, angleDeg, s, stride) {
  const rotated = rotatedSize(sliceW, sliceH, angleDeg);
  const rw = rotated.w;
  const rh = rotated.h;
  const sh = Math.round(rh * (s === undefined ? CONFIG.SQUASH : s));
  const rad = (angleDeg * Math.PI) / 180;
  const c = unit(Math.cos(rad));
  const sn = unit(Math.sin(rad));
  const src = new Int32Array(rw * Math.max(sh, 1));
  for (let dy = 0; dy < sh; dy += 1) {
    const ry = s > 0 ? Math.min(rh - 1, Math.round(dy / s)) : 0;
    const rowAt = dy * rw;
    const ddy = ry + 0.5 - rh / 2;
    for (let dx = 0; dx < rw; dx += 1) {
      const ddx = dx + 0.5 - rw / 2;
      const sx = Math.floor(sliceW / 2 + ddx * c + ddy * sn);
      const sy = Math.floor(sliceH / 2 - ddx * sn + ddy * c);
      src[rowAt + dx] = sx >= 0 && sx < sliceW && sy >= 0 && sy < sliceH ? sy * stride + sx : -1;
    }
  }
  return { rw, sh, src };
}

/** One reused buffer for a stack's composite; grown, never shrunk. */
let layer = new Uint8Array(0);

function scratchLayer(size) {
  if (layer.length < size) layer = new Uint8Array(size);
  return layer;
}

/* ------------------------------------------------------------------ *
 * stacks
 * ------------------------------------------------------------------ */

function sheetOf(model) {
  if (typeof model !== 'object' || model === null) {
    throw new TypeError('a scene instance needs a model or a built sheet');
  }
  if (model.pixels instanceof Uint8Array) return model; // already a sheet
  return buildSheet(model);
}

/** Union box of a stack whose slice 0 sits at height `zBase` (R8: integers). */
function stackBox(sliceW, sliceH, slices, angle, s, spacing, zBase) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let z = 0; z < slices; z += 1) {
    const b = sliceBounds(sliceW, sliceH, angle, s, z + zBase, spacing);
    minX = Math.min(minX, b.x);
    maxX = Math.max(maxX, b.x + b.w);
    minY = Math.min(minY, b.y);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * Draw one stack into the framebuffer: slices bottom-first into a composite
 * (R2), then the composite, with one outline pass around the finished stack
 * (R9). Returns the number of pixels written.
 */
function drawStack(fb, instance, cam, table, outline) {
  const sheet = sheetOf(instance.model);
  const angle = relativeAngle(instance.angle ?? instance.angleDeg ?? 0, cam.angle ?? 0);
  const s = instance.s ?? CONFIG.SQUASH;
  const spacing = instance.spacing ?? CONFIG.SPACING;
  const zBase = instance.zBase ?? 0;
  if (!Number.isInteger(zBase) || zBase < 0) {
    throw new TypeError(`zBase must be an integer >= 0, got ${zBase}`);
  }
  const contact = groundContact(instance, cam);
  const box = stackBox(sheet.sliceW, sheet.sliceH, sheet.slices, angle, s, spacing, zBase);
  const { w, h } = box;
  if (w < 1 || h < 1) return 0;

  const buffer = scratchLayer(w * h);
  buffer.fill(0, 0, w * h);

  const map = rotationMap(sheet.sliceW, sheet.sliceH, angle, s, sheet.w);
  const sliceStride = sheet.sliceW; // sheet row stride is sheet.w
  for (let z = 0; z < sheet.slices; z += 1) {
    const b = sliceBounds(sheet.sliceW, sheet.sliceH, angle, s, z + zBase, spacing);
    const originX = b.x - box.x;
    const originY = b.y - box.y;
    const column = z * sliceStride;
    const { rw, sh, src } = map;
    for (let dy = 0; dy < sh; dy += 1) {
      const rowAt = (originY + dy) * w + originX;
      const mapAt = dy * rw;
      for (let dx = 0; dx < rw; dx += 1) {
        const from = src[mapAt + dx];
        if (from < 0) continue;
        const index = sheet.pixels[column + from];
        if (index === TRANSPARENT) continue;
        buffer[rowAt + dx] = index; // a higher slice overwrites a lower one
      }
    }
  }

  const outlineWord = outline ? table.words[COLOUR_INDEX.outline] : 0;
  const baseX = contact.x + box.x;
  const baseY = contact.y + box.y;
  let written = 0;
  for (let y = 0; y < h; y += 1) {
    const py = baseY + y;
    if (py < 0 || py >= fb.height) continue;
    const rowAt = y * w;
    const lineAt = py * fb.width;
    for (let x = 0; x < w; x += 1) {
      const index = buffer[rowAt + x];
      if (index === TRANSPARENT) continue;
      const px = baseX + x;
      if (px < 0 || px >= fb.width) continue;
      /* R9: the ring is the edge of the finished stack's silhouette, so a
         slice edge that lies inside the stack is never outlined. */
      const edge =
        outline &&
        (x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          buffer[rowAt + x - 1] === TRANSPARENT ||
          buffer[rowAt + x + 1] === TRANSPARENT ||
          buffer[rowAt - w + x] === TRANSPARENT ||
          buffer[rowAt + w + x] === TRANSPARENT);
      fb.words[lineAt + px] = edge ? outlineWord : table.words[index];
      written += 1;
    }
  }
  return written;
}

/* ------------------------------------------------------------------ *
 * ground layer
 * ------------------------------------------------------------------ */

/**
 * The ground, drawn before any stack. `ground` may be a palette index (a flat
 * fill), an array of `{x, y, w, h, index}` screen rectangles, one
 * `{fill, rects}` object, or another framebuffer to blit at `{x, y}` (the
 * town's own ground layer, T006).
 */
function drawGround(fb, ground, palette, keep = false, options = {}) {
  /* `keep` leaves what was already painted (the sky) alone; the ground layer
     only writes its own opaque pixels, so the sky stays visible above it. */
  if (!keep) clearFramebuffer(fb, TRANSPARENT);
  if (ground === undefined || ground === null) return;
  if (typeof ground === 'number') {
    fillRect(fb, 0, 0, fb.width, fb.height, ground, palette);
    return;
  }
  const rects = Array.isArray(ground) ? ground : (ground.rects ?? []);
  const fill = Array.isArray(ground) ? null : ground.fill;
  if (fill !== undefined && fill !== null) {
    fillRect(fb, ground.x ?? 0, ground.y ?? 0, ground.w ?? fb.width, ground.h ?? fb.height, fill, palette);
  }
  for (const rect of rects) {
    fillRect(fb, rect.x ?? 0, rect.y ?? 0, rect.w ?? 0, rect.h ?? 0, rect.index ?? TRANSPARENT, palette);
  }
  if (!Array.isArray(ground) && ground.pixels instanceof Uint8Array) {
    const src = ground;
    const ox = Math.round(ground.x ?? 0);
    const oy = Math.round(ground.y ?? 0);
    /* With a sky painted behind it the ground plane stops at the horizon, so
       rows above it stay sky (R23, T027). */
    const top = Math.max(0, options.clipTop ?? 0);
    for (let y = top - oy; y < src.height; y += 1) {
      const py = oy + y;
      if (py < 0 || py >= fb.height) continue;
      for (let x = 0; x < src.width; x += 1) {
        const px = ox + x;
        if (px < 0 || px >= fb.width) continue;
        const word = src.words[y * src.width + x];
        if (word !== 0) fb.words[py * fb.width + px] = word;
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * scene
 * ------------------------------------------------------------------ */

/**
 * Render one frame into a framebuffer.
 *
 * @param {object} fb        `createFramebuffer()`
 * @param {object} scene     `{ground, instances: [{model, x, y, angle, zBase}],
 *                            cam: {x, y, angle}, outline?: boolean}`
 * @param {object} [cam]     camera, when the scene does not carry one
 * @param {Array}  [palette] the active index -> colour table
 * @returns {object} fb, for chaining
 */
export function drawScene(fb, scene, cam, palette) {
  const started = now();
  if (typeof fb !== 'object' || fb === null || !(fb.pixels instanceof Uint8Array)) {
    throw new TypeError('drawScene needs a framebuffer from createFramebuffer()');
  }
  if (typeof scene !== 'object' || scene === null) throw new TypeError('drawScene needs a scene object');
  const table = colourTable(palette);
  const camera = cam ?? scene.cam ?? { x: 0, y: 0, angle: 0 };
  const instances = scene.instances ?? [];
  const outline = scene.outline !== false;

  /* R23: the sky goes down first, then the town paints over it. Without this
     the area above the ground layer's rotated edge stayed transparent, which
     the display showed as a black diagonal wedge. */
  if (scene.sky) drawSky(fb, palette, scene.sky);
  drawGround(fb, scene.ground, palette, Boolean(scene.sky), {
    clipTop: scene.sky ? Math.round(scene.sky.horizonY ?? 0) : 0,
  });

  /* R7: whole stacks, sorted by ground contact, never slice by slice. */
  const ordered = sortStacks(instances, camera);
  let pixels = 0;
  for (const instance of ordered) pixels += drawStack(fb, instance, camera, table, outline);

  lastCost = {
    ms: now() - started,
    stacks: instances.length,
    pixels,
    width: fb.width,
    height: fb.height,
  };
  return fb;
}

function now() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

let lastCost = { ms: 0, stacks: 0, pixels: 0, width: 0, height: 0 };

/** Cost of the last `drawScene()`, for the frame-budget check (R85). */
export function frameCost() {
  return lastCost;
}

/* ------------------------------------------------------------------ *
 * display blit — the only canvas code (R11)
 * ------------------------------------------------------------------ */

const scratchCanvases = new Map();

/* The blit happens once per frame, so the ImageData it fills is reused: a
   fresh one per frame would be 518 KB of garbage every 16 ms (T021). */
const blitImages = new WeakMap();

function scratchCanvas(width, height) {
  const key = `${width}x${height}`;
  const hit = scratchCanvases.get(key);
  if (hit) return hit;
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('blitUpscale: buffer canvas has no 2d context');
  const entry = { canvas, ctx };
  scratchCanvases.set(key, entry);
  return entry;
}

/**
 * Put a framebuffer on a display canvas at a whole-number factor with
 * pixelated scaling (R11): smoothing off, so an upscaled frame holds exactly
 * the colours of the buffer and no new ones (R6).
 */
export function blitUpscale(fb, ctx, factor = CONFIG.UPSCALE) {
  const f = Number.isFinite(factor) && factor >= 1 ? Math.round(factor) : 1;
  const off = scratchCanvas(fb.width, fb.height);
  let image = blitImages.get(ctx);
  if (!image || image.width !== fb.width || image.height !== fb.height) {
    image = ctx.createImageData(fb.width, fb.height);
    blitImages.set(ctx, image);
  }
  image.data.set(fb.pixels);
  off.ctx.putImageData(image, 0, 0);
  const target = ctx.canvas;
  ctx.imageSmoothingEnabled = false;
  if (target) ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(off.canvas, 0, 0, fb.width, fb.height, 0, 0, fb.width * f, fb.height * f);
  return f;
}

export default {
  createFramebuffer,
  drawScene,
  drawSky,
  blitUpscale,
  frameCost,
  colourTable,
  clearFramebuffer,
  fillRect,
  pixelAt,
  colourAt,
  opaqueAt,
  drawnBounds,
  distinctColours,
};

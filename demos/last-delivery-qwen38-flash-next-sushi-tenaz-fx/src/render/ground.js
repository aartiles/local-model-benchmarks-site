/**
 * src/render/ground.js — the ground layer of the town (R36).
 *
 * One persistent buffer of palette *indices*, the size of `roads.bounds`
 * (720x480), holding roads, lanes, sand, water, stairs and pier planks. It is
 * persistent because a skid mark is not a particle: it is painted into the
 * ground and stays there for the rest of the run (R36), and because the town
 * does not change shape between frames, so it is painted once and blitted
 * every frame.
 *
 * Storing indices rather than colours means the ground recolours with the
 * palette when the time of day changes (T002's `setPaletteTime`) and that a
 * frame can only ever hold palette colours (R76).
 *
 * A diagonal road — the hill stairs, the pier — is drawn as its `segment`
 * strip `{ax, ay, bx, by, half}`, never as the region's bounding `rect`: a box
 * across the stairs would paint them over the gardens either side of them.
 * Everything is clamped to `roads.bounds`, so nothing is painted outside the
 * town.
 *
 * `renderGround(layer, cam, palette, fb)` maps the world buffer through the
 * camera (the inverse of `stacks.groundContact`, nearest-neighbour, whole
 * pixels, R8) and returns a framebuffer `drawScene` accepts as `scene.ground`.
 *
 * DOM-free: the game and the Node checks paint the same ground.
 */
import { COLOUR_INDEX } from './palette.js';
import { colourTable, createFramebuffer } from './renderer.js';
import { LANE_HALF, ROAD_HALF, ROAD_WIDTH, closestOnSegment } from '../world/roads.js';

/** Half-width of the carriageway painted for a road. */
export const CARRIAGEWAY_HALF = ROAD_HALF;
/** Thickness of one skid mark, in world units (R36). */
export const SKID_HALF = 1;
/** Every this many units along a rough road is one step / one plank seam. */
export const STEP_PITCH = 8;
export const PLANK_PITCH = 6;

/** Which palette index each kind of ground is painted with. */
export const GROUND_INDEX = Object.freeze({
  base: COLOUR_INDEX.ground_dark,
  garden: COLOUR_INDEX.ground_light,
  square: COLOUR_INDEX.sidewalk,
  sand: COLOUR_INDEX.sand,
  water: COLOUR_INDEX.water,
  road: COLOUR_INDEX.road,
  lane: COLOUR_INDEX.road_line,
  /* Stone steps read as pale grey, and use indices no other ground kind in
     this layer uses: a ground index has to identify *what the pixel is*, or
     `collision.roughAt()` and the ground the player sees disagree (R33). */
  stairs: COLOUR_INDEX.metal_light,
  stair_tread: COLOUR_INDEX.metal_dark,
  planks: COLOUR_INDEX.wood_light,
  plank_seam: COLOUR_INDEX.wood_dark,
  skid: COLOUR_INDEX.outline,
});

/**
 * A fresh ground layer for a town: `{indices, width, height, bounds, town,
 * painted}`. Nothing is drawn into it until `paintGround` runs.
 */
export function createGround(town) {
  const bounds = town?.roads?.bounds ?? town?.bounds;
  if (!bounds) throw new Error('ground: the town needs roads with bounds to clamp to');
  const width = Math.round(bounds.w);
  const height = Math.round(bounds.h);
  if (width < 1 || height < 1) throw new Error(`ground: bad bounds ${width}x${height}`);
  return {
    town,
    bounds: { x: Math.round(bounds.x), y: Math.round(bounds.y), w: width, h: height },
    width,
    height,
    indices: new Uint8Array(width * height),
    painted: 0,
    skids: 0,
  };
}

/** The town's ground, painted: base, regions, carriageways, rough strips, lanes. */
export function paintGround(layer, town = layer.town) {
  const roads = town?.roads;
  if (!roads) throw new Error('ground: paintGround needs a town with roads');
  const set = (x, y, index) => setIndex(layer, x, y, index);

  fill(layer, GROUND_INDEX.base);

  /* 1. the open ground that shapes the districts */
  for (const region of town.regions ?? []) {
    if (region.kind === 'stairs' || region.kind === 'planks') continue; // drawn as strips below
    const r = clampRect(layer, region.rect);
    if (!r) continue;
    const index = GROUND_INDEX[region.kind] ?? GROUND_INDEX.base;
    for (let y = r.y0; y < r.y1; y += 1) for (let x = r.x0; x < r.x1; x += 1) set(x, y, index);
    if (region.kind === 'water') ripple(layer, r);
  }

  /* 2. carriageways and their lane centre lines (R39) */
  for (const road of roads.roads) {
    if (road.rough) continue;
    paintStrip(layer, road, ROAD_HALF, GROUND_INDEX.road);
  }
  for (const lane of roads.lanes) {
    if (lane.rough) continue;
    paintLine(layer, lane.ax, lane.ay, lane.bx, lane.by, GROUND_INDEX.lane);
  }

  /* 3. the rough strips last. A stairs or a pier crosses an ordinary road at
     its top end, and the through road's centre line runs up to the junction:
     painted over the steps or the planks it would replace rough ground with
     `road`, and the ground would stop matching `collision.roughAt()` (R33).
     Rough ground keeps no centre line of its own: the steps and the planks
     are the road. */
  for (const road of roads.roads) {
    if (!road.rough) continue;
    paintRough(layer, road);
  }
  layer.painted += 1;
  return layer;
}

/**
 * Paint one skid mark into the ground layer, from `a` to `b` (world units).
 *
 * This is what `src/game/drift.js` calls while the scooter is sliding (R36):
 * the mark goes into the persistent buffer, so it is still there on every later
 * frame and recolours with the palette. Returns the number of pixels written.
 */
export function paintSkid(layer, a, b, index = GROUND_INDEX.skid) {
  const target = layer && layer.indices ? layer : layer?.ground ?? layer;
  if (!target?.indices) throw new Error('ground: paintSkid needs a ground layer');
  if (!finite(a) || !finite(b)) return 0;
  let written = 0;
  for (let off = -SKID_HALF; off <= SKID_HALF; off += 1) {
    written += paintLine(target, a.x, a.y, b.x, b.y, index, off);
  }
  target.skids += 1;
  return written;
}

/** Is anything painted at this world position? The index, or 0 outside. */
export function groundIndexAt(layer, x, y) {
  const ix = Math.floor(x) - layer.bounds.x;
  const iy = Math.floor(y) - layer.bounds.y;
  if (ix < 0 || iy < 0 || ix >= layer.width || iy >= layer.height) return 0;
  return layer.indices[iy * layer.width + ix];
}

/**
 * The ground as one frame-buffer-sized screen image for a camera, ready to be
 * handed to `drawScene` as `scene.ground`.
 *
 * @param {object} layer   `createGround()` / `paintGround()`
 * @param {object} cam     `{x, y, angle, zoom?, offsetX?, offsetY?}`
 * @param {Array}  palette the active index -> colour table (R76)
 * @param {object} [fb]    screen buffer to paint into; made if absent
 */
export function renderGround(layer, cam = {}, palette, fb = null) {
  const out = fb ?? createFramebuffer(layer.width, layer.height);
  const words = colourTable(palette).words;
  const angle = ((cam.angle ?? 0) * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const zoom = cam.zoom === undefined || cam.zoom === 0 ? 1 : cam.zoom;
  const ox = cam.offsetX ?? 0;
  const oy = cam.offsetY ?? 0;
  const cx = cam.x ?? 0;
  const cy = cam.y ?? 0;
  out.words.fill(0);
  for (let py = 0; py < out.height; py += 1) {
    const v = (py - oy) / zoom;
    for (let px = 0; px < out.width; px += 1) {
      const u = (px - ox) / zoom;
      const wx = cx + c * u - s * v;
      const wy = cy + s * u + c * v;
      const index = groundIndexAt(layer, wx, wy);
      out.words[py * out.width + px] = index === 0 ? 0 : words[index];
    }
  }
  out.x = 0;
  out.y = 0;
  return out;
}

/** A layer that has been painted, for `drawScene`: `{ground}` plus the camera. */
export function groundScene(layer, cam = {}, palette) {
  if (!layer.painted) paintGround(layer);
  return renderGround(layer, cam, palette);
}

/* ------------------------------------------------------------------ *
 * painting
 * ------------------------------------------------------------------ */

function fill(layer, index) {
  layer.indices.fill(index);
}

function setIndex(layer, x, y, index) {
  const ix = Math.floor(x) - layer.bounds.x;
  const iy = Math.floor(y) - layer.bounds.y;
  if (ix < 0 || iy < 0 || ix >= layer.width || iy >= layer.height) return false;
  layer.indices[iy * layer.width + ix] = index;
  return true;
}

/** The part of a rect that is inside the town; null when none of it is. */
function clampRect(layer, rect) {
  if (!rect) return null;
  const b = layer.bounds;
  const x0 = Math.max(b.x, Math.floor(rect.x0));
  const y0 = Math.max(b.y, Math.floor(rect.y0));
  const x1 = Math.min(b.x + b.w, Math.ceil(rect.x1));
  const y1 = Math.min(b.y + b.h, Math.ceil(rect.y1));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/**
 * A strip of `half` around a segment, by distance to the segment rather than by
 * its bounding box — the only way a diagonal road stays a road.
 */
function paintStrip(layer, segment, half, index) {
  const rect = clampRect(layer, padSegment(segment, half));
  if (!rect) return 0;
  let written = 0;
  for (let y = rect.y0; y < rect.y1; y += 1) {
    for (let x = rect.x0; x < rect.x1; x += 1) {
      const d = closestOnSegment(x + 0.5, y + 0.5, segment.ax, segment.ay, segment.bx, segment.by);
      if (d.dist > half) continue;
      setIndex(layer, x, y, index);
      written += 1;
    }
  }
  return written;
}

/** A 1-unit-wide line, walked in steps of half a pixel so it has no gaps. */
function paintLine(layer, ax, ay, bx, by, index, offset = 0) {
  const len = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(1, Math.ceil(len * 2));
  const nx = len ? (-(by - ay) / len) * offset : 0;
  const ny = len ? ((bx - ax) / len) * offset : 0;
  let written = 0;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    if (setIndex(layer, ax + (bx - ax) * t + nx, ay + (by - ay) * t + ny, index)) written += 1;
  }
  return written;
}

/**
 * The rough ground (R33): stairs are banded across the strip, planks run along
 * it. Both are the same `segment` the road has, so what the player sees is the
 * ground `collision.roughAt()` reports.
 */
function paintRough(layer, road) {
  const planks = road.rough === 'planks';
  const base = planks ? GROUND_INDEX.planks : GROUND_INDEX.stairs;
  const seam = planks ? GROUND_INDEX.plank_seam : GROUND_INDEX.stair_tread;
  const pitch = planks ? PLANK_PITCH : STEP_PITCH;
  paintStrip(layer, road, ROAD_HALF, base);

  const rect = clampRect(layer, padSegment(road, ROAD_HALF));
  if (!rect) return;
  const len = Math.hypot(road.bx - road.ax, road.by - road.ay) || 1;
  const dx = (road.bx - road.ax) / len;
  const dy = (road.by - road.ay) / len;
  for (let y = rect.y0; y < rect.y1; y += 1) {
    for (let x = rect.x0; x < rect.x1; x += 1) {
      const px = x + 0.5 - road.ax;
      const py = y + 0.5 - road.ay;
      const along = px * dx + py * dy;
      const across = Math.abs(px * -dy + py * dx);
      if (across > ROAD_HALF || along < 0 || along > len) continue;
      const band = Math.floor(along / pitch) % 2;
      if (planks) {
        // a seam across the pier every PLANK_PITCH, and the plank edges along it
        if (along % pitch < 1) setIndex(layer, x, y, seam);
      } else if (band === 1) {
        setIndex(layer, x, y, seam);
      }
    }
  }
}

/** Dark bands across the sea, so water is not a flat block. */
function ripple(layer, rect) {
  for (let y = rect.y0; y < rect.y1; y += 1) {
    if ((y - rect.y0) % 12 >= 6) continue;
    for (let x = rect.x0; x < rect.x1; x += 1) setIndex(layer, x, y, COLOUR_INDEX.water_dark);
  }
}

function padSegment(segment, half) {
  return {
    x0: Math.min(segment.ax, segment.bx) - half,
    y0: Math.min(segment.ay, segment.by) - half,
    x1: Math.max(segment.ax, segment.bx) + half,
    y1: Math.max(segment.ay, segment.by) + half,
  };
}

function finite(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export default createGround;

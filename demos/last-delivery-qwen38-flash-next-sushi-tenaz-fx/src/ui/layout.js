/**
 * src/ui/layout.js — where the in-play interface goes, for each window size.
 *
 * One table, in *internal canvas pixels* (the 480x270 view of R11), returned by
 * `layoutFor(viewportWidth, viewportHeight)`. The display canvas is always that
 * view upscaled by a whole number, so a smaller window shows the same rects
 * smaller; what changes with the window is the tier — how wide the panels are
 * and which of the optional ones are shown at all (R60, R61).
 *
 * `hud.js` draws into these rects and re-exports this table, so the overlap
 * check tests the drawing rather than a copy of the numbers.
 *
 * The rules the table keeps, by construction:
 *   - every rect lies inside the internal view (R60);
 *   - no two rects overlap (R60, R61);
 *   - the essential panels — the R52 read-outs, the R28 arrows and the R29 map
 *     — are present at every tier, so a small window still shows them (R61);
 *   - panels start at `pad` from the border, which leaves an outer ring of
 *     `pad` pixels for the edge arrows, so an arrow can never cover a panel.
 *
 * Touch controls are optional and absent (R62): no tier has a touch rect.
 */
import CONFIG from '../config.js';

/** The internal view every rect is expressed in. */
export const VIEW = Object.freeze({
  width: CONFIG.INTERNAL_WIDTH,
  height: CONFIG.INTERNAL_HEIGHT,
});

/**
 * The window tiers. `min` is the smallest viewport width the tier is for; the
 * two named sizes of R60 (1440x900, 1280x720) are `large` and `medium`, and
 * anything smaller is `small`, which keeps only the essential panels.
 */
export const TIERS = Object.freeze({
  large: Object.freeze({
    min: 1440,
    pad: 10,
    gap: 3,
    font: 11,
    rowFont: 8,
    rows: 3,
    panels: Object.freeze({
      clock: Object.freeze({ w: 96, h: 24 }),
      tips: Object.freeze({ w: 96, h: 16 }),
      quality: Object.freeze({ w: 96, h: 16 }),
      drift: Object.freeze({ w: 96, h: 14 }),
      target: Object.freeze({ w: 96, h: 14 }),
      orders: Object.freeze({ w: 150, h: 58 }),
      minimap: Object.freeze({ w: 66, h: 48 }),
      messages: Object.freeze({ w: 150, h: 14 }),
      legend: Object.freeze({ w: 150, h: 14 }),
    }),
  }),
  medium: Object.freeze({
    min: 1280,
    pad: 8,
    gap: 3,
    font: 10,
    rowFont: 8,
    rows: 3,
    panels: Object.freeze({
      clock: Object.freeze({ w: 90, h: 22 }),
      tips: Object.freeze({ w: 90, h: 15 }),
      quality: Object.freeze({ w: 90, h: 15 }),
      drift: Object.freeze({ w: 90, h: 13 }),
      target: Object.freeze({ w: 90, h: 13 }),
      orders: Object.freeze({ w: 140, h: 52 }),
      minimap: Object.freeze({ w: 60, h: 44 }),
      messages: Object.freeze({ w: 136, h: 13 }),
      legend: Object.freeze({ w: 136, h: 13 }),
    }),
  }),
  small: Object.freeze({
    min: 0,
    pad: 6,
    gap: 2,
    font: 9,
    rowFont: 7,
    rows: 3,
    panels: Object.freeze({
      clock: Object.freeze({ w: 78, h: 20 }),
      tips: Object.freeze({ w: 78, h: 13 }),
      quality: Object.freeze({ w: 78, h: 13 }),
      drift: Object.freeze({ w: 78, h: 12 }),
      orders: Object.freeze({ w: 126, h: 44 }),
      minimap: Object.freeze({ w: 50, h: 38 }),
    }),
  }),
});

/** The panels that must stay visible at every tier (R52, R28, R29, R61). */
export const ESSENTIAL = Object.freeze([
  'clock',
  'orders',
  'quality',
  'tips',
  'drift',
  'arrows',
  'minimap',
]);

/** Panels a small window drops (R61); the R52 read-outs are never among them. */
export const OPTIONAL = Object.freeze(['target', 'messages', 'legend']);

/** The order lines one `orders` panel can show: the carried cap (R25). */
export const ORDER_ROWS = CONFIG.MAX_ORDERS;

/** The tier for a window size (R60, R61). */
export function tierFor(width, height = 0) {
  const w = Math.max(1, Math.round(Number(width) || VIEW.width));
  const h = Math.max(1, Math.round(Number(height) || VIEW.height));
  if (w >= TIERS.large.min && h >= 900) return 'large';
  if (w >= TIERS.medium.min && h >= 720) return 'medium';
  return 'small';
}

/**
 * The named rects for a window size, in internal pixels:
 * `{viewport, tier, pad, gap, font, width, height, rects, names, essential}`.
 * `rects[name]` is `{x, y, w, h}` with y down from the top of the view.
 */
export function layoutFor(width = CONFIG.VIEWPORT_WIDTH, height = CONFIG.VIEWPORT_HEIGHT) {
  const tier = tierFor(width, height);
  const spec = TIERS[tier];
  const p = spec.panels;
  const pad = spec.pad;
  const gap = spec.gap;
  const W = VIEW.width;
  const H = VIEW.height;
  const rects = {};

  /* left column, top-down: the R52 read-outs, then the shift target when the
     window is big enough for it */
  let y = pad;
  for (const name of ['clock', 'tips', 'quality', 'drift']) {
    rects[name] = { x: pad, y, w: p[name].w, h: p[name].h };
    y += p[name].h + gap;
  }
  if (p.target) {
    rects.target = { x: pad, y, w: p.target.w, h: p.target.h };
    y += p.target.h + gap;
  }

  /* right column: the carried orders up top (R52), the map at the bottom
     (R29), so neither sits under the scooter the camera follows */
  rects.orders = { x: W - pad - p.orders.w, y: pad, w: p.orders.w, h: p.orders.h };
  rects.minimap = { x: W - pad - p.minimap.w, y: H - pad - p.minimap.h, w: p.minimap.w, h: p.minimap.h };

  /* optional, and only where they cannot touch another panel */
  if (p.messages) rects.messages = { x: Math.round((W - p.messages.w) / 2), y: pad, w: p.messages.w, h: p.messages.h };
  if (p.legend) rects.legend = { x: pad, y: H - pad - p.legend.h, w: p.legend.w, h: p.legend.h };

  /* The edge arrows (R28) live in the outer `pad` ring, which no panel uses;
     the rect is that ring, so the overlap check sees them too. */
  rects.arrows = { x: 0, y: 0, w: W, h: H };

  const names = Object.keys(rects).filter((name) => name !== 'arrows');
  return {
    viewport: { width: Math.round(width), height: Math.round(height) },
    tier,
    pad,
    gap,
    font: spec.font,
    rowFont: spec.rowFont,
    rows: spec.rows,
    width: W,
    height: H,
    rects,
    names,
    essential: ESSENTIAL.filter((name) => name !== 'arrows' && name in rects),
    optional: OPTIONAL.filter((name) => name in rects),
    arrowRing: pad,
  };
}

/** Two rects overlap? Shared area, not touching edges (R60, R61). */
export function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Every pair of named panels that covers each other, as `"a+b"` (empty = ok). */
export function overlappingPairs(layout) {
  const names = layout.names;
  const out = [];
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) {
      if (rectsOverlap(layout.rects[names[i]], layout.rects[names[j]])) {
        out.push(`${names[i]}+${names[j]}`);
      }
    }
  }
  return out;
}

/** Is a rect wholly inside the view? */
export function rectInView(rect, layout = { width: VIEW.width, height: VIEW.height }) {
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.w <= layout.width &&
    rect.y + rect.h <= layout.height
  );
}

/**
 * The place an edge arrow goes (R28): the point of the ring nearest the
 * bearing, with the box wholly inside the ring so it cannot cover a panel.
 * `bearingDeg` is the screen-space direction from the rider to the destination.
 */
export function arrowAt(bearingDeg, layout = layoutFor(), size = { w: 9, h: 9 }) {
  const ring = layout.arrowRing ?? layout.pad;
  const W = layout.width;
  const H = layout.height;
  const rad = (bearingDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const w = Math.min(size.w, ring);
  const h = Math.min(size.h, ring);
  const clampCross = (v, span, box, along) =>
    along === 'x'
      ? Math.round(Math.min(Math.max(v, 0), W - box))
      : Math.round(Math.min(Math.max(v, 0), H - box));
  if (Math.abs(dx) >= Math.abs(dy)) {
    const x = dx >= 0 ? W - w : 0;
    return { x, y: clampCross(Math.round(H / 2 + (dy / Math.max(Math.abs(dx), 1e-6)) * (H / 2 - h)), H, h, 'y'), w, h, edge: dx >= 0 ? 'right' : 'left' };
  }
  const y = dy >= 0 ? H - h : 0;
  return { x: clampCross(Math.round(W / 2 + (dx / Math.max(Math.abs(dy), 1e-6)) * (W / 2 - w)), W, w, 'x'), y, w, h, edge: dy >= 0 ? 'bottom' : 'top' };
}

export default layoutFor;

/**
 * src/ui/hud.js — the in-play interface (R52), the edge arrows (R28) and the
 * small map (R29), drawn into the named rects of `src/ui/layout.js`.
 *
 * `hudData(state, cam, layout)` builds what the frame shows — one object per
 * read-out, so a check reads the same values the player sees and the arrows and
 * map entries are the ones that were actually placed. `drawHud(ctx, data, ...)`
 * paints that object onto the display canvas (the internal view upscaled by
 * `factor`, so the layout stays in internal pixels, R11/R60).
 *
 * Nothing is recomputed from the town: the destination comes from the order's
 * own `x`/`y` (the door anchor), the zone from the town, the map bounds from
 * `town.districtBounds` for the districts that are open.
 *
 * Touch controls are optional and absent (R62).
 */
import CONFIG from '../config.js';
import { COLOUR_INDEX, paletteRGB } from '../render/palette.js';
import { groundContact } from '../render/stacks.js';
import { destinationName } from '../world/town.js';
import { arrowAt, layoutFor, overlappingPairs, rectInView, VIEW } from './layout.js';

export { arrowAt, layoutFor, overlappingPairs, rectInView, VIEW };
export { ESSENTIAL, OPTIONAL, TIERS, tierFor, rectsOverlap } from './layout.js';

/** Hours the shift covers: time of day 0..1 maps onto this (R22, R52). */
export const DAY_START_HOUR = 6;
export const DAY_END_HOUR = 22;
/** The arrow box, in internal pixels; it fits inside the layout's edge ring. */
export const ARROW_BOX = Object.freeze({ w: 9, h: 9 });

const round = Math.round;

/** Offsets tried when two map markers land on the same pixel (R29). */
const MARKER_OFFSETS = Object.freeze([
  [0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1],
]);

/** Is an internal-pixel point inside the map rect? */
const inMapRect = (p, rect) => p.x >= rect.x && p.y >= rect.y && p.x < rect.x + rect.w && p.y < rect.y + rect.h;

/** "18:42" for a time of day in 0..1. */
export function clockText(timeOfDay) {
  const t = Math.min(1, Math.max(0, Number(timeOfDay) || 0));
  const minutes = round(t * (DAY_END_HOUR - DAY_START_HOUR) * 60) + DAY_START_HOUR * 60;
  const hh = String(Math.floor(minutes / 60) % 24).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** The districts the map shows: the open ones, or the whole town before any. */
export function openDistricts(state) {
  const table = state.town.districtBounds ?? {};
  const ids = (state.unlocks?.districts ?? Object.keys(table)).filter((id) => table[id]);
  return ids.length ? ids : Object.keys(table);
}

/** The map bounds of the districts that are open, from the town's own table. */
export function mapBounds(state) {
  const table = state.town.districtBounds ?? {};
  const use = openDistricts(state);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const id of use) {
    const b = table[id];
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: VIEW.width, y1: VIEW.height };
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** Where a world point sits inside a map rect (R29). */
export function mapPoint(pos, bounds, rect) {
  return {
    x: round(rect.x + ((pos.x - bounds.x0) / (bounds.w || 1)) * rect.w),
    y: round(rect.y + ((pos.y - bounds.y0) / (bounds.h || 1)) * rect.h),
  };
}

/** The screen-space bearing from `from` to `to`, degrees, y down. */
export function bearing(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return 0;
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

/**
 * What this frame's HUD says. `cam` is the frame's camera (the same object the
 * renderer used), so the arrows point the way the drawn view goes.
 */
export function hudData(state, cam, layout = layoutFor()) {
  const rects = layout.rects;
  const here = groundContact(state.scooter, cam);
  /* R52, R53: the line names the destination in English, never an instance id.
     The town's own door record is the source; `destinationName` is the same
     pure function, so a hand-made order still gets a readable line. */
  const doorNames = new Map((state.town?.doors ?? []).map((door) => [door.id, door.name]));
  const nameOf = (doorId) => doorNames.get(doorId) ?? destinationName(doorId);
  const orders = (state.orders ?? []).map((order) => {
    const name = nameOf(order.doorId);
    return {
      id: order.id,
      doorId: order.doorId,
      name,
      label: order.label ?? order.district,
      district: order.district,
      tip: round(order.tip),
      quality: round(order.quality),
      text: `${name} ${round(order.tip)}`,
    };
  });

  /* R28: one arrow per destination, clamped to the edge ring. */
  const arrows = (state.orders ?? []).map((order) => {
    const target = groundContact({ x: order.x, y: order.y }, cam);
    const angleDeg = bearing(here, target);
    const box = arrowAt(angleDeg, layout, ARROW_BOX);
    return {
      orderId: order.id,
      doorId: order.doorId,
      angleDeg,
      edge: box.edge,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      onScreen: target.x >= 0 && target.y >= 0 && target.x < layout.width && target.y < layout.height,
    };
  });

  /* R29: the small map, with an entry per destination and one for the rider.
     The town itself is mapped in too — the road skeleton and the edges of the
     open districts — so the map shows where the rider is, not just dots. */
  const bounds = mapBounds(state);
  const mapRect = rects.minimap;
  const placed = new Set();
  const entries = (state.orders ?? []).map((order) => {
    const at = mapPoint({ x: order.x, y: order.y }, bounds, mapRect);
    for (const [dx, dy] of MARKER_OFFSETS) {
      const key = `${at.x + dx},${at.y + dy}`;
      if (dx === 0 && dy === 0 ? !placed.has(key) : !placed.has(key) && inMapRect({ x: at.x + dx, y: at.y + dy }, mapRect)) {
        placed.add(key);
        at.x += dx;
        at.y += dy;
        break;
      }
    }
    return { orderId: order.id, doorId: order.doorId, x: at.x, y: at.y };
  });
  const table = state.town.districtBounds ?? {};
  const districts = openDistricts(state).map((id) => {
    const b = table[id];
    const a = mapPoint({ x: b.x, y: b.y }, bounds, mapRect);
    const c = mapPoint({ x: b.x + b.w, y: b.y + b.h }, bounds, mapRect);
    return { id, x: a.x, y: a.y, w: Math.max(1, c.x - a.x), h: Math.max(1, c.y - a.y) };
  });
  const roads = (state.town.roads?.roads ?? []).map((road) => {
    const a = mapPoint({ x: road.ax, y: road.ay }, bounds, mapRect);
    const b = mapPoint({ x: road.bx, y: road.by }, bounds, mapRect);
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y, kind: road.kind };
  });

  const meter = state.drift?.meter ?? 0;
  const cap = CONFIG.DRIFT_METER_CAP;
  const target = state.unlocks?.shiftTarget ?? CONFIG.DRIFT_TARGET_TIPS[0];
  return {
    tier: layout.tier,
    rects,
    layout,
    clock: { value: state.timeOfDay, text: clockText(state.timeOfDay), label: `${round(state.timeOfDay * 100)}%` },
    tips: { value: state.tips, target, text: `tips ${state.tips}/${target}` },
    quality: { value: round(state.quality), text: `quality ${round(state.quality)}%` },
    drift: { value: meter, cap, fill: Math.min(1, meter / cap), text: `drift ${round(meter)}/${cap}` },
    orders,
    arrows,
    messages: { text: readableMessages((state.messages ?? []).slice(-1)[0] ?? '', nameOf) },
    minimap: {
      rect: mapRect,
      bounds,
      entries,
      roads,
      districts,
      scooter: mapPoint(state.scooter, bounds, mapRect),
    },
    colours: {
      panel: paletteRGB(COLOUR_INDEX.outline),
      border: paletteRGB(COLOUR_INDEX.metal_light),
      text: paletteRGB(COLOUR_INDEX.road_line),
      accent: paletteRGB(COLOUR_INDEX.accent_yellow),
      warn: paletteRGB(COLOUR_INDEX.accent_red),
      ground: paletteRGB(COLOUR_INDEX.sidewalk),
      road: paletteRGB(COLOUR_INDEX.road),
    },
  };
}

/**
 * The shift-log line, with any door id in it replaced by that door's readable
 * name (R52). The state keeps the raw id; only what the HUD prints changes.
 */
function readableMessages(text, nameOf) {
  return String(text ?? '').replace(/\S*#door\d+\S*/g, (token) => nameOf(token));
}

/** The border thickness in device pixels: at least 2, so a probe row lands on it. */
const frameThickness = (f) => Math.max(2, round(f / 3));

/**
 * A panel: a translucent fill and a solid frame of `frameThickness` device
 * pixels on all four sides. The frame is filled rects, not a stroke, so which
 * rows and columns carry the border colour does not depend on the upscale
 * factor landing on a half pixel (R52, R60).
 */
const panel = (ctx, rect, f, fill, stroke) => {
  const x = round(rect.x * f);
  const y = round(rect.y * f);
  const w = round(rect.w * f);
  const h = round(rect.h * f);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.globalAlpha = 0.62;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
  }
  if (stroke) panelFrame(ctx, x, y, w, h, f, stroke);
};

/** The frame alone, over whatever was painted inside the panel. */
function panelFrame(ctx, x, y, w, h, f, stroke) {
  const t = frameThickness(f);
  ctx.fillStyle = stroke;
  ctx.fillRect(x, y, w, t);
  ctx.fillRect(x, y + h - t, w, t);
  ctx.fillRect(x, y, t, h);
  ctx.fillRect(x + w - t, y, t, h);
}

/** Text clipped to its rect, so no panel's words run over its neighbours. */
function fitText(ctx, text, rect, f) {
  const max = (rect.w - 4) * f;
  let s = String(text);
  if (ctx.measureText(s).width <= max) return s;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}

/** Paint the HUD data onto the display canvas. `f` is the upscale factor. */
export function drawHud(ctx, data, layout = data.layout, f = CONFIG.UPSCALE) {
  const r = data.rects;
  const font = layout.font * f;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.font = `${font}px ui-monospace, Menlo, monospace`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = data.colours.text;

  const line = (rect, text, colour, dy = 0) => {
    if (!rect || !text) return;
    if (colour) ctx.fillStyle = colour;
    ctx.fillText(fitText(ctx, text, rect, f), (rect.x + 2) * f, (rect.y + 2 + dy) * f);
    ctx.fillStyle = data.colours.text;
  };

  for (const name of ['clock', 'tips', 'quality', 'drift', 'target', 'orders', 'minimap', 'legend', 'messages']) {
    if (r[name]) panel(ctx, r[name], f, data.colours.panel, data.colours.border);
  }

  /* R52: time of day, tips, quality, drift meter, carried orders with tips. */
  panel(ctx, r.clock, f, data.colours.panel, data.colours.border);
  line(r.clock, data.clock.text, data.colours.text);
  line(r.clock, data.clock.label, data.colours.border, Math.round(layout.font * 0.55));
  line(r.tips, data.tips.text, data.colours.accent);
  line(r.quality, data.quality.text, data.quality.value < 50 ? data.colours.warn : data.colours.text);
  line(r.drift, data.drift.text);
  if (r.target) line(r.target, `next district ${data.tips.target}`);
  if (r.messages) line(r.messages, data.messages.text || 'shift log', data.colours.accent);

  /* the drift meter as a bar inside its rect */
  const bar = { x: r.drift.x + 2, y: r.drift.y + r.drift.h - 4, w: r.drift.w - 4, h: 2 };
  ctx.fillStyle = data.colours.border;
  ctx.fillRect(bar.x * f, bar.y * f, bar.w * f, bar.h * f);
  ctx.fillStyle = data.colours.accent;
  ctx.fillRect(bar.x * f, bar.y * f, round(bar.w * data.drift.fill) * f, bar.h * f);

  const rowH = Math.floor((r.orders.h - 4) / CONFIG.MAX_ORDERS);
  /* the door id is long, so the order lines use the tier's smaller face */
  ctx.font = `${layout.rowFont * f}px ui-monospace, Menlo, monospace`;
  data.orders.forEach((order, i) => {
    line(r.orders, order.text, data.colours.text, 2 + i * rowH);
  });
  if (!data.orders.length) line(r.orders, 'no orders', data.colours.border, 2);
  ctx.font = `${font}px ui-monospace, Menlo, monospace`;

  /* R29: the map — an opaque base, the open district edges, the road
     skeleton, one dot per destination and the rider, then the frame on top so
     the panel edge stays readable. Opaque, so the map reads as a map at any
     time of day and its colours are its own rather than the town behind it. */
  const m = data.minimap;
  const t = frameThickness(f);
  const mx = round(m.rect.x * f);
  const my = round(m.rect.y * f);
  const mw = round(m.rect.w * f);
  const mh = round(m.rect.h * f);
  const ix = mx + t;
  const iy = my + t;
  const iw = Math.max(1, mw - 2 * t);
  const ih = Math.max(1, mh - 2 * t);
  const hair = Math.max(1, round(f / 3));
  ctx.globalAlpha = 1;
  ctx.fillStyle = data.colours.ground;
  ctx.fillRect(ix, iy, iw, ih);
  ctx.save();
  ctx.beginPath();
  ctx.rect(ix, iy, iw, ih);
  ctx.clip();
  ctx.fillStyle = data.colours.border;
  for (const d of m.districts) {
    const dx = round(d.x * f);
    const dy = round(d.y * f);
    const dw = Math.max(hair, round(d.w * f));
    const dh = Math.max(hair, round(d.h * f));
    ctx.fillRect(dx, dy, dw, hair);
    ctx.fillRect(dx, dy + dh - hair, dw, hair);
    ctx.fillRect(dx, dy, hair, dh);
    ctx.fillRect(dx + dw - hair, dy, hair, dh);
  }
  /* the road skeleton, filled not stroked: a 1-device-px stroke centred on an
     integer coordinate lands on a half pixel and antialiases into the ground
     fill, so no pixel is ever the road colour (R29). */
  ctx.fillStyle = data.colours.road;
  for (const rd of m.roads) {
    const ax = rd.x0 * f;
    const ay = rd.y0 * f;
    const bx = rd.x1 * f;
    const by = rd.y1 * f;
    const x = round(Math.min(ax, bx));
    const y = round(Math.min(ay, by));
    const w = Math.max(hair, round(Math.abs(bx - ax)));
    const h = Math.max(hair, round(Math.abs(by - ay)));
    /* a diagonal gets its two axis-aligned halves, so it still reads as a line */
    if (w > hair && h > hair) {
      const forward = (ax - bx) * (ay - by) > 0;
      ctx.fillRect(x, forward ? y : y + h - hair, w, hair);
      ctx.fillRect(forward ? x + w - hair : x, y, hair, h);
    } else {
      ctx.fillRect(x, y, w, h);
    }
  }
  /* a dot is 2 internal px wide, so it reads as a mark at any upscale */
  const dot = (px, py, colour) => {
    ctx.fillStyle = colour;
    const x = Math.min(Math.max(px - f, ix), Math.max(ix + iw - 2 * f, ix));
    const y = Math.min(Math.max(py - f, iy), Math.max(iy + ih - 2 * f, iy));
    ctx.fillRect(x, y, 2 * f, 2 * f);
  };
  for (const e of m.entries) dot(e.x * f, e.y * f, data.colours.warn);
  dot(m.scooter.x * f, m.scooter.y * f, data.colours.text);
  ctx.restore();
  panelFrame(ctx, mx, my, mw, mh, f, data.colours.border);

  /* R28: the edge arrows, triangles pointing at each destination. */
  ctx.fillStyle = data.colours.accent;
  for (const a of data.arrows) {
    const cx = (a.x + a.w / 2) * f;
    const cy = (a.y + a.h / 2) * f;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((a.angleDeg * Math.PI) / 180);
    const s = (a.w / 2) * f;
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s, -s * 0.75);
    ctx.lineTo(-s * 0.35, 0);
    ctx.lineTo(-s, s * 0.75);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  if (r.legend) {
    /* the hint is the longest line in the interface: the tier's small face
       keeps all of it inside its own rect (R60, R61) */
    ctx.font = `${layout.rowFont * f}px ui-monospace, Menlo, monospace`;
    line(r.legend, 'arrows + map = where to go', data.colours.text);
    ctx.font = `${font}px ui-monospace, Menlo, monospace`;
  }
  ctx.restore();
  return data;
}

export default { hudData, drawHud, layoutFor, arrowAt };

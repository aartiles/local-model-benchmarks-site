/**
 * src/world/collision.js — solid colliders and the always-push-out rule (R55).
 *
 * The physical guarantee the spec asks for is two-sided:
 *
 *   1. nothing the scooter can be parked against is placed on a lane, so a
 *      lane centre line is always free ground (T010 proves the placement,
 *      `checks/T011.no-softlock.mjs` proves the clearance here);
 *   2. `resolve()` never leaves the scooter inside geometry. It pushes the
 *      circle out of every collider it overlaps, and if the push-out cannot
 *      converge — a gap narrower than the scooter between two walls — it
 *      escapes to the nearest lane centre line, which (1) says is free.
 *
 * So a bounded number of steps always ends outside every collider, whichever
 * position the scooter is dropped into: no softlock (R55).
 *
 * Colliders are axis-aligned world rectangles, one per instance footprint
 * (buildings, props, boats) plus the sea. `town.js` places footprints with
 * angles of 0/90/180 only, so a footprint is already axis-aligned and no
 * rotated box is needed. The sea is clipped away from the lane corridors:
 * the quay road's west lane runs along its edge, and an unclipped sea would
 * put water under the road the scooter drives on.
 *
 * World units are framebuffer pixels, x east, y south-down (see roads.js).
 * DOM-free: the game and the Node checks import the same colliders.
 */
import CONFIG from '../config.js';
import { LANE_HALF, ROAD_HALF, buildRoads, closestOnSegment } from './roads.js';
import { buildTown } from './town.js';

/** Push-out passes before the escape to a lane. Bounded, so R55 is bounded. */
export const MAX_RESOLVE_STEPS = 24;
/** Slack kept between a collider and a lane centre line when clipping. */
const LANE_CLEARANCE = 1;
/** A hairline, so a pushed-out circle is strictly outside, not exactly touching. */
const EPS = 0.01;

/**
 * The solid geometry of a town: `{list, bounds, roads, resolve, roughAt,
 * contains, nearestFree}`. `colliders(town)` is pure — the same town gives the
 * same list — so a replay of a seed hits the same walls (R69).
 */
export function colliders(town) {
  const roads = town.roads ?? town ?? buildRoads();
  const bounds = { ...roads.bounds };
  const list = [];

  const push = (rect, kind, id, district) => {
    const x0 = Math.max(bounds.x, rect.x0);
    const y0 = Math.max(bounds.y, rect.y0);
    const x1 = Math.min(bounds.x + bounds.w, rect.x1);
    const y1 = Math.min(bounds.y + bounds.h, rect.y1);
    if (x1 - x0 < EPS || y1 - y0 < EPS) return;
    list.push({ id, kind, district, x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 });
  };

  for (const instance of town.instances ?? []) {
    // Boats float on the sea, which is already solid; they are kept as
    // colliders too so a scooter driven off the quay hits the hull.
    push(instance.rect, instance.kind, instance.id, instance.district);
  }
  for (const region of town.regions ?? []) {
    if (region.kind !== 'water') continue;
    push(clipFromLanes(region.rect, roads), 'water', region.id, region.district);
  }

  const world = {
    list: Object.freeze(list),
    bounds,
    roads,
    /** Is a circle of `radius` at `pos` inside anything? */
    contains: (pos, radius = CONFIG.SCOOTER_RADIUS) => !!deepest(pos, radius, list, bounds),
    /** The nearest point that is provably free: a lane centre line. */
    nearestFree: (pos) => nearestLanePoint(roads, pos.x, pos.y),
    resolve: (pos, radius) => resolve(pos, radius, world),
    roughAt: (pos) => roughAt(pos, world),
  };
  return world;
}

/**
 * Push a circle of `radius` at `pos` out of every collider it overlaps.
 *
 * Returns `{x, y, pushed, steps, escaped}`: `pushed` is how far the centre
 * moved, `steps` the passes it took (never more than MAX_RESOLVE_STEPS), and
 * `escaped` says whether it had to be set down on a lane instead — which is
 * what happens in a gap too narrow for the scooter, and still cannot trap it.
 */
export function resolve(pos, radius = CONFIG.SCOOTER_RADIUS, world = defaultWorld()) {
  const list = listOf(world);
  const bounds = boundsOf(world);
  let x = Number.isFinite(pos?.x) ? pos.x : bounds.x + bounds.w / 2;
  let y = Number.isFinite(pos?.y) ? pos.y : bounds.y + bounds.h / 2;
  const startX = x;
  const startY = y;
  let steps = 0;
  let lastOverlap = Infinity;

  for (; steps < MAX_RESOLVE_STEPS; steps += 1) {
    const hit = deepest({ x, y }, radius, list, bounds);
    if (!hit) break;
    if (hit.depth >= lastOverlap - EPS) break; // oscillating in a narrow gap
    lastOverlap = hit.depth;
    x = hit.x;
    y = hit.y;
  }

  let escaped = false;
  x = clamp(x, bounds.x + EPS, bounds.x + bounds.w - EPS);
  y = clamp(y, bounds.y + EPS, bounds.y + bounds.h - EPS);
  if (deepest({ x, y }, radius, list, bounds)) {
    const free = nearestLanePoint(world.roads ?? buildRoads(), x, y);
    x = free.x;
    y = free.y;
    escaped = true;
  }
  return { x, y, pushed: Math.hypot(x - startX, y - startY), steps, escaped };
}

/**
 * The rough ground under a position (R33): `'stairs'`, `'planks'` or null.
 * Read from the `rough` tag on the roads, so the ground the player sees and
 * the ground that costs quality are the same thing.
 */
export function roughAt(pos, world = defaultWorld()) {
  const roads = world?.roads ?? world ?? buildRoads();
  const list = roads.roads ?? roads;
  let best = null;
  for (const road of list) {
    if (!road.rough) continue;
    const d = closestOnSegment(pos.x, pos.y, road.ax, road.ay, road.bx, road.by);
    if (d.dist <= ROAD_HALF && (!best || d.dist < best.dist)) best = { rough: road.rough, dist: d.dist };
  }
  return best ? best.rough : null;
}

/* ------------------------------------------------------------------ *
 * geometry helpers
 * ------------------------------------------------------------------ */

/**
 * The one collider that pushes the circle deepest, with the position that
 * gets it out. The centre-inside case leaves through the nearest face; the
 * edge and corner cases move along the line from the closest point.
 */
function deepest(pos, radius, list, bounds = null) {
  let worst = null;
  for (const rect of list) {
    const cx = clamp(pos.x, rect.x0, rect.x1);
    const cy = clamp(pos.y, rect.y0, rect.y1);
    const inside = pos.x > rect.x0 && pos.x < rect.x1 && pos.y > rect.y0 && pos.y < rect.y1;
    const dx = pos.x - cx;
    const dy = pos.y - cy;
    const reach = radius + EPS;
    if (!inside && dx * dx + dy * dy >= reach * reach) continue;

    let out;
    let depth;
    if (inside) {
      const faces = [
        [pos.x - rect.x0, -1, 0],
        [rect.x1 - pos.x, 1, 0],
        [pos.y - rect.y0, 0, -1],
        [rect.y1 - pos.y, 0, 1],
      ];
      /* The town edge is a wall: geometry that runs to it (the sea along the
         north boundary) must be left sideways, not through the edge, or the
         clamp at the end of `resolve` would push the scooter straight back in. */
      const exits = faces.map(([d, nx, ny]) => ({
        d,
        nx,
        ny,
        x: pos.x + nx * (d + radius + EPS),
        y: pos.y + ny * (d + radius + EPS),
      }));
      const open = exits.filter((e) => inBounds(e, bounds));
      const usable = open.length ? open : exits;
      usable.sort((a, b) => a.d - b.d);
      const best = usable[0];
      out = { x: best.x, y: best.y };
      depth = best.d + radius;
    } else if (dx * dx + dy * dy > 1e-9) {
      const dist = Math.hypot(dx, dy);
      const k = (radius - dist) / dist + EPS / dist;
      out = { x: pos.x + dx * k, y: pos.y + dy * k };
      depth = radius - dist;
    } else {
      // dead on a corner: leave along the line away from the rect's centre
      const vx = pos.x - (rect.x0 + rect.x1) / 2 || 1;
      const vy = pos.y - (rect.y0 + rect.y1) / 2 || 1;
      const dist = Math.hypot(vx, vy);
      out = { x: pos.x + (vx / dist) * (radius + EPS), y: pos.y + (vy / dist) * (radius + EPS) };
      depth = radius;
    }
    if (!worst || depth > worst.depth) worst = { ...out, depth, id: rect.id };
  }
  return worst;
}

/**
 * Shrink a rect until no lane corridor touches it, so water never lies under
 * the road that runs along the quay. Each pass pulls in the edge nearest the
 * offending lane, which terminates because the box only ever gets smaller.
 */
function clipFromLanes(rect, roads) {
  const out = { ...rect };
  for (let pass = 0; pass < 16; pass += 1) {
    let hit = null;
    for (const lane of roads.lanes) {
      const d = rectLaneDistance(out, lane);
      if (d.dist < LANE_HALF + LANE_CLEARANCE && (!hit || d.dist < hit.dist)) hit = d;
    }
    if (!hit) break;
    const pad = LANE_HALF + LANE_CLEARANCE;
    if (hit.side === 'x0') out.x0 = Math.min(out.x1, hit.x + pad);
    else if (hit.side === 'x1') out.x1 = Math.max(out.x0, hit.x - pad);
    else if (hit.side === 'y0') out.y0 = Math.min(out.y1, hit.y + pad);
    else out.y1 = Math.max(out.y0, hit.y - pad);
  }
  return out;
}

/** Closest approach of a lane centre line to a rect, and which edge it hits. */
function rectLaneDistance(rect, lane) {
  let best = { dist: Infinity };
  const corners = [
    [rect.x0, rect.y0, 'x0'],
    [rect.x1, rect.y0, 'x1'],
    [rect.x0, rect.y1, 'x0'],
    [rect.x1, rect.y1, 'x1'],
  ];
  for (const [x, y, side] of corners) {
    const d = closestOnSegment(x, y, lane.ax, lane.ay, lane.bx, lane.by);
    if (d.dist < best.dist) best = { dist: d.dist, x: d.x, y: d.y, side };
  }
  // a lane crossing the box has no corner outside it; report the centre
  const mid = closestOnSegment((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2, lane.ax, lane.ay, lane.bx, lane.by);
  if (mid.dist < best.dist) {
    const inside = mid.x > rect.x0 && mid.x < rect.x1 && mid.y > rect.y0 && mid.y < rect.y1;
    if (inside) return { dist: 0, x: mid.x, y: mid.y, side: mid.x - rect.x0 < rect.x1 - mid.x ? 'x0' : 'x1' };
  }
  return best;
}

function nearestLanePoint(roads, x, y) {
  let best = null;
  for (const lane of roads.lanes) {
    const d = closestOnSegment(x, y, lane.ax, lane.ay, lane.bx, lane.by);
    if (!best || d.dist < best.dist) best = d;
  }
  if (!best) throw new Error('collision: the road graph has no lanes');
  return { x: best.x, y: best.y, laneId: null };
}

function listOf(world) {
  if (Array.isArray(world)) return world;
  if (world && Array.isArray(world.list)) return world.list;
  if (world && Array.isArray(world.colliders)) return world.colliders;
  return colliders(world).list;
}

function boundsOf(world) {
  if (world && world.bounds) return world.bounds;
  const roads = world?.roads ?? world;
  return roads?.bounds ?? buildRoads().bounds;
}

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

/** Is a push-out exit point still inside the town? The boundary is a wall. */
function inBounds(point, bounds) {
  if (!bounds) return true;
  return (
    point.x >= bounds.x && point.x <= bounds.x + bounds.w && point.y >= bounds.y && point.y <= bounds.y + bounds.h
  );
}

/* The town the game runs by default, built once and reused, so
   `resolve(pos, radius)` works without threading a world through every call. */
let cached = null;

export function defaultWorld(seed = CONFIG.SEED) {
  if (!cached || cached.seed !== seed) cached = { seed, world: colliders(buildTown(seed)) };
  return cached.world;
}

export default colliders;

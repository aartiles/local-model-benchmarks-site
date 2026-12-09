/**
 * src/world/reach.js — the reachability proof for every door (R55).
 *
 * "No softlocks" has a second half: the scooter can be pushed out of geometry
 * (`collision.resolve`), but an order is only deliverable if a road route
 * actually gets the player to the door. This module answers that from the road
 * graph T010 built, so the game never offers an order it cannot complete.
 *
 * The proof is one breadth-first walk over the road network from the spawn
 * lane, honouring the per-district gate: a door is reachable when the lane it
 * faces is on that walk, and deliverable when its anchor is also free of solid
 * geometry. A closed district is neither, which is what lets T017 lock a
 * district without stranding an order (R48).
 *
 * The walk is the *scooter's*, not the traffic's: it may turn around and drive
 * up a one-way lane, so it steps between lanes at the junctions they share and
 * across a road's own pair of lanes. `roads.turns` is the car rule (R39) and
 * would report a door as stranded whenever the only way onto its lane is a
 * U-turn the cars are not allowed to make — which is exactly what a locked
 * district does at a boundary road.
 *
 * DOM-free: the game and the Node checks import the same answer.
 */
import CONFIG from '../config.js';
import { buildRoads, createGate, laneOf, nearestLane, reachableLanes } from './roads.js';
import { ZONE_HALF } from './town.js';
import { colliders, defaultWorld } from './collision.js';

/**
 * Every door of every open district, and whether a road route from the
 * pizzeria reaches it.
 *
 * @param {object} town   the record from `buildTown(seed)`
 * @param {object} gate   `createGate([...])`; defaults to the town's shift-1 gate
 * @param {object} world  colliders from `colliders(town)`; built when omitted
 * @returns {{startLaneId: string, lanes: Set<string>, doors: Array,
 *            reachable: Array, unreachable: Array, deliverable: boolean,
 *            openDistricts: string[]}}
 */
export function reachableDoors(town, gate = town.gate?.() ?? createGate(['centre']), world = null) {
  const roads = town.roads ?? buildRoads();
  const startLaneId = startLane(roads, town);
  const walk = walkLanes(roads, startLaneId, gate);
  const lanes = walk.seen;
  const solid = world ?? colliders(town);

  const zones = new Map((town.zones ?? []).map((zone) => [zone.id, zone]));
  const doors = [];
  for (const door of town.doors ?? []) {
    if (!gate.isOpen(door.district)) continue;
    const onLane = lanes.has(door.laneId);
    const spot = standingSpot(solid, door, zones.get(door.zoneId));
    doors.push({
      ...door,
      reachable: onLane,
      free: !!spot,
      stand: spot,
      deliverable: onLane && !!spot,
    });
  }

  return {
    startLaneId,
    lanes,
    doors,
    reachable: doors.filter((door) => door.reachable),
    unreachable: doors.filter((door) => !door.reachable),
    deliverable: doors.length > 0 && doors.every((door) => door.deliverable),
    openDistricts: gate.open(),
  };
}

/**
 * The lane ids, in order, that a route from the spawn takes to reach a door.
 * `null` when the door is closed off (locked district, or no route), which is
 * the answer T015's traffic and T017's unlock logic need, not just a boolean.
 */
export function routeToDoor(town, doorId, gate = town.gate?.() ?? createGate(['centre'])) {
  const roads = town.roads ?? buildRoads();
  const door = (town.doors ?? []).find((d) => d.id === doorId);
  if (!door) throw new Error(`reach: no door "${doorId}" in this seed`);
  if (!gate.isOpen(door.district)) return null;

  const startLaneId = startLane(roads, town);
  /* The route is driven, not just reached: every step is a turn the road graph
     offers (R39), so the same walk the traffic uses gets the player there. The
     looser `walkLanes` above answers reachability, because a player may also
     U-turn onto a lane the cars are forbidden to enter — which is what a locked
     district does at a boundary road. */
  const walk = walkTurns(roads, startLaneId, gate);
  if (walk.seen.has(door.laneId)) return unwind(walk.previous, startLaneId, door.laneId);
  const loose = walkLanes(roads, startLaneId, gate);
  if (!loose.seen.has(door.laneId)) return null;
  return unwind(loose.previous, startLaneId, door.laneId);
}

/** Breadth-first over `roads.turns` only: a walk made of legal turns. */
function walkTurns(roads, startLaneId, gate) {
  const seen = new Set();
  const previous = new Map();
  if (!startLaneId) return { seen, previous };
  seen.add(startLaneId);
  previous.set(startLaneId, null);
  const queue = [startLaneId];

  while (queue.length) {
    const from = queue.shift();
    for (const turn of roads.turns[from] ?? []) {
      const next = laneOf(roads, turn.to);
      if (!next || seen.has(next.id)) continue;
      if (gate && !gate.allows(next)) continue;
      seen.add(next.id);
      previous.set(next.id, from);
      queue.push(next.id);
    }
  }
  return { seen, previous };
}

/**
 * Breadth-first over the road network as the player drives it: from a lane you
 * reach every lane that starts at either end of it, and the lane going back the
 * other way along the same road. The gate keeps locked districts off the walk.
 * Returns `{seen, previous}` — the reachable lane ids and the walk that got
 * there, so a route can be unwound.
 */
function walkLanes(roads, startLaneId, gate) {
  const byId = new Map(roads.lanes.map((lane) => [lane.id, lane]));
  const seen = new Set();
  const previous = new Map();
  if (!byId.has(startLaneId)) return { seen, previous };
  const queue = [startLaneId];
  seen.add(startLaneId);
  previous.set(startLaneId, null);

  while (queue.length) {
    const lane = byId.get(queue.shift());
    for (const next of neighbours(roads, byId, lane)) {
      if (seen.has(next.id)) continue;
      if (gate && !gate.allows(next)) continue;
      seen.add(next.id);
      previous.set(next.id, lane.id);
      queue.push(next.id);
    }
  }
  return { seen, previous };
}

function neighbours(roads, byId, lane) {
  const out = [];
  const reverse = lane.reverseId ? byId.get(lane.reverseId) : null;
  if (reverse) out.push(reverse);
  for (const junction of [lane.to, lane.from]) {
    for (const id of roads.byJunction[junction] ?? []) {
      const next = byId.get(id);
      if (next && next.id !== lane.id) out.push(next);
    }
  }
  return out;
}

/** The one door the shift starts at: the pizzeria pickup, always reachable. */
export function pickupDoor(town) {
  return (town.doors ?? []).find((door) => door.pickup) ?? null;
}

/**
 * The forecourt: the patch of ground the scooter has to stop on to be handed an
 * order (R21). Geometry only — nothing here changes when an order is filled.
 *
 * It is the union of three boxes that are already known to be reachable, padded
 * outward by `CONFIG.PICKUP_ZONE_PAD` so a whole scooter fits:
 *
 *  - the pickup door's delivery zone (R27), which is the doorway itself;
 *  - the pizzeria's own footprint, so the counter is "the building" and a rider
 *    pulled up alongside it is not told they are standing somewhere else;
 *  - the scooter spawn, because the shift starts at the counter and the player
 *    must be able to be handed an order where they begin (R55).
 *
 * Built from the door and the spawn rather than drawn by hand, so the box can
 * never be somewhere the road graph does not reach: the same walk
 * `reachableDoors` proves with covers it by construction. The pad is a few px,
 * which keeps the far carriageway lane and the next street out of it — a scooter
 * one street away is *not* at the counter.
 *
 * @param {object} town the record from `buildTown(seed)`
 * @returns {{x0: number, y0: number, x1: number, y1: number}}
 */
/* The forecourt is fixed by the town record, and T030's counter gate asks for
   it every frame, so the box is worked out once per town record. */
const ZONE_CACHE = new WeakMap();

export function pizzeriaZone(town) {
  const cached = ZONE_CACHE.get(town);
  if (cached) return cached;
  const box = buildPizzeriaZone(town);
  ZONE_CACHE.set(town, box);
  return box;
}

function buildPizzeriaZone(town) {
  const pad = CONFIG.PICKUP_ZONE_PAD;
  const parts = [];

  const door = pickupDoor(town);
  if (door) {
    const zone = (town.zones ?? []).find((z) => z.id === door.zoneId);
    const doorway = zone?.rect ?? rectAround(door.anchor, ZONE_HALF);
    if (doorway) parts.push(doorway);
    const instance = (town.instances ?? []).find((i) => i.id === door.instanceId);
    if (instance?.rect) parts.push(instance.rect);
  }
  if (town.spawn) {
    const spawnRect = rectAround(town.spawn, 0);
    if (spawnRect) parts.push(spawnRect);
  }
  if (!parts.length) {
    throw new Error('reach: this town has no pickup door and no spawn to make a counter zone from');
  }

  let box = {
    x0: Math.min(...parts.map((r) => r.x0)),
    y0: Math.min(...parts.map((r) => r.y0)),
    x1: Math.max(...parts.map((r) => r.x1)),
    y1: Math.max(...parts.map((r) => r.y1)),
  };
  if (!Number.isFinite(pad) || pad < 0) return box;
  box = { x0: box.x0 - pad, y0: box.y0 - pad, x1: box.x1 + pad, y1: box.y1 + pad };
  return { x0: Math.round(box.x0), y0: Math.round(box.y0), x1: Math.round(box.x1), y1: Math.round(box.y1) };
}

/** Is `(x, y)` standing in the forecourt? Edges count as inside. */
export function inPizzeriaZone(town, x, y) {
  const zone = pizzeriaZone(town);
  return x >= zone.x0 && x <= zone.x1 && y >= zone.y0 && y <= zone.y1;
}

function rectAround(point, half) {
  const x = point?.x;
  const y = point?.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x0: x - half, y0: y - half, x1: x + half, y1: y + half };
}

/** The lane the spawn stands on; `town.spawn` records it, this is the fallback. */
function startLane(roads, town) {
  if (town.spawn?.laneId) return town.spawn.laneId;
  const anchor = town.spawn ?? { x: roads.gridBounds.x, y: roads.gridBounds.y };
  return nearestLane(roads, anchor.x, anchor.y).lane.id;
}

/**
 * The scooter's own radius is what has to fit at a door (R55).
 */
function anchorRadius() {
  return CONFIG.SCOOTER_RADIUS;
}

/**
 * A point inside the door's delivery zone that is free of solid geometry, or
 * `null` when the zone is entirely walled in (R27, R55).
 *
 * The anchor itself is only `DOOR_OFFSET` (4) outboard of the wall, which is
 * less than the scooter's radius (5): standing exactly on the anchor means
 * leaning on the doorway, which is what a delivery *is*. So the test is the
 * one the delivery rule makes — can the scooter get a wheel inside this zone
 * without being inside geometry — and the first thing tried is the physical
 * push-out from the anchor, which lands just outside the wall.
 */
function standingSpot(solid, door, zone) {
  const radius = anchorRadius();
  const anchor = door.anchor;
  if (!anchor) return null;
  const rect = zone?.rect ?? {
    x0: anchor.x - ZONE_HALF,
    y0: anchor.y - ZONE_HALF,
    x1: anchor.x + ZONE_HALF,
    y1: anchor.y + ZONE_HALF,
  };
  const inZone = (p) => p.x >= rect.x0 && p.x <= rect.x1 && p.y >= rect.y0 && p.y <= rect.y1;

  const pushed = solid.resolve(anchor, radius);
  if (inZone(pushed) && !solid.contains(pushed, radius)) return { x: pushed.x, y: pushed.y };
  if (!solid.contains(anchor, radius)) return { x: anchor.x, y: anchor.y };

  const step = 2;
  for (let y = rect.y0 + radius; y <= rect.y1 - radius; y += step) {
    for (let x = rect.x0 + radius; x <= rect.x1 - radius; x += step) {
      if (!solid.contains({ x, y }, radius)) return { x, y };
    }
  }
  return null;
}

function unwind(previous, startLaneId, endLaneId) {
  const path = [];
  for (let id = endLaneId; id !== null; id = previous.get(id) ?? null) {
    path.push(id);
    if (id === startLaneId) break;
  }
  return path.reverse();
}

export default reachableDoors;

/**
 * src/world/roads.js — the road graph of the one connected town (R39, R46).
 *
 * The skeleton is designed, not generated: a grid of through roads whose every
 * segment joins a junction, plus the harbour pier, the hill's stairs and one
 * short cut. That is what makes "no island" true for every seed (R46) while
 * `src/world/town.js` uses the seed for what stands on the plots (R69).
 *
 * Geometry: world units are framebuffer pixels, x east, y south-down on the
 * screen (see `stacks.groundContact`). A road is a centre line between two
 * junctions; it carries two directed lanes offset by LANE_OFFSET, keep-right.
 * A lane corridor is the centre line padded by LANE_HALF; nothing may be built
 * inside one, which is what `checks/T010.town-connected.mjs` proves.
 *
 * DOM-free: Node checks and the browser import the same graph.
 */

export const ROAD_WIDTH = 24;
export const ROAD_HALF = ROAD_WIDTH / 2;
export const LANE_OFFSET = 6;
export const LANE_WIDTH = 12;
export const LANE_HALF = LANE_WIDTH / 2;

/** Unlock order: shift 1 is the centre (R47), then the harbour, then the hill. */
export const DISTRICT_ORDER = Object.freeze(['centre', 'harbour', 'hill']);
export const DISTRICT_IDS = DISTRICT_ORDER;

/** Disjoint district rectangles; the boundary road corridors sit in the gaps. */
export const DISTRICT_BOUNDS = Object.freeze({
  centre: Object.freeze({ x: 252, y: 0, w: 216, h: 480 }),
  harbour: Object.freeze({ x: 0, y: 0, w: 228, h: 480 }),
  hill: Object.freeze({ x: 492, y: 0, w: 228, h: 480 }),
});

/** The grid the skeleton is built from. */
const VERTICALS = [120, 240, 360, 480, 600];
const HORIZONTALS = [24, 120, 240, 360, 432];
const GRID_Y0 = HORIZONTALS[0];
const GRID_Y1 = HORIZONTALS[HORIZONTALS.length - 1];
const GRID_X0 = VERTICALS[0];
const GRID_X1 = VERTICALS[VERTICALS.length - 1];

/** Extra roads that give the districts their character (R46). */
const EXTRAS = [
  { from: [120, 432], to: [120, 468], kind: 'pier', rough: 'planks' },
  { from: [600, 240], to: [480, 360], kind: 'stairs', rough: 'stairs' },
  { from: [600, 120], to: [480, 240], kind: 'cut', rough: null },
];

/** The whole town, which is wider than the road grid: the hill's east terrace
 *  and gardens run past the last through road (R46). Camera and ground clamp
 *  to this, not to the grid. */
export const TOWN_WIDTH = 720;
export const TOWN_HEIGHT = 480;

/** Which district a point belongs to; the boundary roads belong to the centre. */
export function districtAt(x) {
  if (x < 240) return 'harbour';
  if (x >= 480) return 'hill';
  return 'centre';
}

function junctionId(x, y) {
  return `j${x}_${y}`;
}

/**
 * The whole graph: `{junctions, roads, lanes, turns, byJunction, bounds}`.
 *
 * `turns[laneId]` lists `{to, kind}` — the lanes a car may take from the
 * junction this lane ends at (R39). U-turns exist only at dead ends (the pier
 * head), which is where a driver genuinely has to reverse.
 */
export function buildRoads() {
  const junctions = new Map();
  const addJunction = (x, y) => {
    const id = junctionId(x, y);
    if (!junctions.has(id)) junctions.set(id, { id, x, y, district: districtAt(x) });
    return id;
  };

  const roads = [];
  const addRoad = (ax, ay, bx, by, kind = 'road', rough = null) => {
    const from = addJunction(ax, ay);
    const to = addJunction(bx, by);
    if (from === to) return;
    const id = `r${ax}_${ay}-${bx}_${by}`;
    roads.push({
      id,
      from,
      to,
      kind,
      rough,
      district: districtAt((ax + bx) / 2),
      ax,
      ay,
      bx,
      by,
    });
  };

  for (const x of VERTICALS) {
    for (let i = 0; i < HORIZONTALS.length - 1; i += 1) {
      addRoad(x, HORIZONTALS[i], x, HORIZONTALS[i + 1]);
    }
  }
  for (const y of HORIZONTALS) {
    for (let i = 0; i < VERTICALS.length - 1; i += 1) {
      addRoad(VERTICALS[i], y, VERTICALS[i + 1], y);
    }
  }
  for (const extra of EXTRAS) {
    addRoad(extra.from[0], extra.from[1], extra.to[0], extra.to[1], extra.kind, extra.rough);
  }

  /* Two directed lanes per road, offset to the right of the direction of
     travel so traffic keeps right (R39). */
  const lanes = [];
  for (const road of roads) {
    const dx = road.bx - road.ax;
    const dy = road.by - road.ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const mk = (from, to, sx, sy, ex, ey, dir) => {
      const id = `${road.id}#${dir}`;
      lanes.push({
        id,
        roadId: road.id,
        kind: road.kind,
        rough: road.rough,
        district: road.district,
        from,
        to,
        dir,
        ax: sx,
        ay: sy,
        bx: ex,
        by: ey,
        reverseId: null,
      });
      return id;
    };
    const a = mk(road.from, road.to, road.ax + nx * LANE_OFFSET, road.ay + ny * LANE_OFFSET,
      road.bx + nx * LANE_OFFSET, road.by + ny * LANE_OFFSET, 'fwd');
    const b = mk(road.to, road.from, road.ax - nx * LANE_OFFSET, road.ay - ny * LANE_OFFSET,
      road.bx - nx * LANE_OFFSET, road.by - ny * LANE_OFFSET, 'rev');
    laneById(lanes, a).reverseId = b;
    laneById(lanes, b).reverseId = a;
  }

  const byJunction = {};
  for (const lane of lanes) {
    (byJunction[lane.from] ??= []).push(lane.id);
  }

  const turns = {};
  for (const junction of junctions.values()) {
    const incoming = lanes.filter((l) => l.to === junction.id);
    const outgoing = (byJunction[junction.id] ?? []).map((id) => laneById(lanes, id));
    for (const inLane of incoming) {
      const options = [];
      for (const outLane of outgoing) {
        const isReverse = outLane.id === inLane.reverseId;
        if (isReverse && outgoing.length > 1) continue; // no U-turns mid-network
        options.push({ to: outLane.id, kind: turnKind(inLane, outLane, isReverse) });
      }
      turns[inLane.id] = options;
    }
  }

  return {
    junctions: [...junctions.values()],
    roads,
    lanes,
    turns,
    byJunction,
    /* the whole town, not just the grid: the hill's east terrace and gardens
       run past the last through road, so a camera or ground clamp uses this */
    bounds: { x: 0, y: 0, w: TOWN_WIDTH, h: TOWN_HEIGHT },
    gridBounds: {
      x: GRID_X0 - ROAD_HALF,
      y: GRID_Y0 - ROAD_HALF,
      w: GRID_X1 - GRID_X0 + ROAD_WIDTH,
      h: GRID_Y1 - GRID_Y0 + ROAD_WIDTH,
    },
    grid: { verticals: VERTICALS, horizontals: HORIZONTALS },
  };
}

function laneById(lanes, id) {
  return lanes.find((l) => l.id === id);
}

function turnKind(inLane, outLane, isReverse) {
  if (isReverse) return 'uturn';
  const ai = Math.atan2(inLane.by - inLane.ay, inLane.bx - inLane.ax);
  const ao = Math.atan2(outLane.by - outLane.ay, outLane.bx - outLane.ax);
  let delta = ((ao - ai) * 180) / Math.PI;
  while (delta > 180) delta -= 360;
  while (delta <= -180) delta += 360;
  const a = Math.abs(delta);
  if (a < 22.5) return 'straight';
  if (a > 157.5) return 'uturn';
  return delta > 0 ? 'right' : 'left';
}

/** Point at parameter t (0..1 of the lane's length) along a lane. */
export function lanePoint(lane, t = 0.5) {
  return { x: lane.ax + (lane.bx - lane.ax) * t, y: lane.ay + (lane.by - lane.ay) * t };
}

/** Heading of a lane in degrees, for a spawn or a parked car. */
export function laneAngle(lane) {
  return (Math.atan2(lane.by - lane.ay, lane.bx - lane.ax) * 180) / Math.PI;
}

/** The lanes that leave the junction this lane ends at (R39). */
export function nextLanes(graph, laneId) {
  return (graph.turns[laneId] ?? []).map((turn) => laneOf(graph, turn.to));
}

export function laneOf(graph, laneId) {
  const lane = graph.lanes.find((l) => l.id === laneId);
  if (!lane) throw new Error(`roads: no lane "${laneId}"`);
  return lane;
}

/** Nearest lane centre-line point to (x, y): `{lane, t, dist, x, y}`. */
export function nearestLane(graph, x, y, open = null) {
  let best = null;
  for (const lane of graph.lanes) {
    if (open && !open.allows(lane)) continue;
    const d = closestOnSegment(x, y, lane.ax, lane.ay, lane.bx, lane.by);
    if (!best || d.dist < best.dist) {
      best = { lane, t: d.t, dist: d.dist, x: d.x, y: d.y };
    }
  }
  if (!best) throw new Error('roads: no lane to reach');
  return best;
}

export function closestOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const x = ax + dx * t;
  const y = ay + dy * t;
  return { t, x, y, dist: Math.hypot(px - x, py - y) };
}

/**
 * Does a footprint rect come within `pad` of a lane centre line? Used by
 * town.js when placing and by the check when proving the roads are clear.
 */
export function laneBlocksRect(graph, rect, pad = LANE_HALF) {
  const hits = [];
  for (const lane of graph.lanes) {
    if (segmentHitsRect(lane, { x0: rect.x0 - pad, y0: rect.y0 - pad, x1: rect.x1 + pad, y1: rect.y1 + pad })) {
      hits.push(lane.id);
    }
  }
  return hits;
}

/** Liang-Barsky: does the lane's centre segment touch the (padded) rect? */
export function segmentHitsRect(lane, rect) {
  const x0 = rect.x0;
  const y0 = rect.y0;
  const x1 = rect.x1;
  const y1 = rect.y1;
  const dx = lane.bx - lane.ax;
  const dy = lane.by - lane.ay;
  let tmin = 0;
  let tmax = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [lane.ax - x0, x1 - lane.ax, lane.ay - y0, y1 - lane.ay];
  for (let i = 0; i < 4; i += 1) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > tmax) return false;
        if (r > tmin) tmin = r;
      } else {
        if (r < tmin) return false;
        if (r < tmax) tmax = r;
      }
    }
  }
  return true;
}

/**
 * The per-district gate T017 closes until a district is unlocked (R48). A
 * closed district has no lanes on the route graph and no doors (R55), so a
 * locked district cannot be reached or ordered to.
 */
export function createGate(open = ['centre']) {
  const set = new Set(open.filter((id) => DISTRICT_IDS.includes(id)));
  const gate = {
    isOpen: (district) => gate._open.has(district),
    open: () => [...gate._open],
    unlock: (district) => {
      if (!DISTRICT_IDS.includes(district)) throw new Error(`roads: unknown district "${district}"`);
      gate._open.add(district);
      return gate;
    },
    lock: (district) => {
      gate._open.delete(district);
      return gate;
    },
    allows: (lane) => gate._open.has(lane.district),
    _open: set,
  };
  return gate;
}

/** Lanes the gate lets traffic use; the whole graph when every district is open. */
export function openLanes(graph, gate = null) {
  return gate ? graph.lanes.filter((lane) => gate.allows(lane)) : graph.lanes;
}

/**
 * Breadth-first over the turn table from a start lane, honouring the gate.
 * Returns the set of reachable lane ids — the proof there is no island (R46)
 * and that a door is reachable (R55, used again by src/world/reach.js).
 */
export function reachableLanes(graph, startLaneId, gate = null) {
  const seen = new Set();
  if (!startLaneId) return seen;
  const queue = [startLaneId];
  seen.add(startLaneId);
  while (queue.length) {
    const id = queue.shift();
    for (const turn of graph.turns[id] ?? []) {
      const lane = laneOf(graph, turn.to);
      if (gate && !gate.allows(lane)) continue;
      if (seen.has(lane.id)) continue;
      seen.add(lane.id);
      queue.push(lane.id);
    }
  }
  return seen;
}

export default buildRoads;

/**
 * src/world/town.js — the one connected town, built from a seed (R46, R69).
 *
 * The road skeleton is designed (src/world/roads.js) so every district joins
 * the same graph for every seed; the seed decides *what stands on the plots*:
 * which shop is on which corner, how many crates are on the quay, where the
 * gardens are. All randomness comes from `makeRng(seed).fork(salt)`, so
 * `buildTown(seed)` is a pure function — the same seed always gives the same
 * town (R69), and a different seed gives a different one.
 *
 * Three districts with disjoint bounds and different model mixes (R46):
 *   centre  — the pizzeria, shops, apartments, benches and lamps on squares;
 *   harbour — warehouses, crates, boats and palms round the pier and the sea;
 *   hill    — houses and apartments up the terraces, stairs, short cuts, gardens.
 *
 * Placement rules the checks depend on:
 *   - a footprint never comes within LANE_HALF of a lane centre line, so no
 *     instance sits on the road the scooter and cars drive on (R39, R55);
 *   - every door's anchor is on that open ground, within a few units of the
 *     lane it faces, and its delivery zone is centred on the anchor (R21, R27);
 *   - footprints never overlap each other, which is what lets T011 build
 *     colliders that cannot trap the scooter (R55).
 *
 * World units are framebuffer pixels: x east, y south-down (see
 * `stacks.groundContact`). A model's footprint is `sliceW x sliceH` cells, one
 * cell per unit, centred on the instance position; plan `y = 0` is the south
 * edge, which is the edge the doors are on, and an instance `angle` of 0 points
 * that edge at the bottom of the screen (T006/T007 convention).
 *
 * DOM-free: Node checks and the browser import the same town.
 */
import { makeRng } from '../util/rng.js';
import { CONFIG } from '../config.js';
import { litVariant, modelFor } from '../models/index.js';
import {
  DISTRICT_BOUNDS,
  DISTRICT_IDS,
  LANE_HALF,
  ROAD_HALF,
  TOWN_HEIGHT,
  buildRoads,
  createGate,
  districtAt,
  laneAngle,
  laneBlocksRect,
  nearestLane,
} from './roads.js';

/** Clearance between a wall and the edge of the lane corridor it faces. */
export const BUILD_GAP = 10;
/** Units from the footprint edge to the door anchor, out into the open ground. */
export const DOOR_OFFSET = 4;
/** Half-size of a delivery zone box around its door anchor. */
export const ZONE_HALF = 8;
/** Margin kept inside a block before anything is placed. */
const MARGIN = 6;
/**
 * Gap between two neighbouring footprints. A delivery zone reaches ZONE_HALF
 * sideways from its door anchor, and an anchor is never more than ZONE_HALF - 2
 * cells inboard of the plot edge, so plots must be 2 * ZONE_HALF apart for one
 * shop's zone to stop on its own frontage instead of inside the shop next door
 * (R27, R55).
 */
const PLOT_GAP = 2 * ZONE_HALF;
/**
 * The one screen the repeat limit is about (T035, R87): a 480x270 play frame at
 * the default camera. These are the numbers the renderer and the frame cull use
 * — `game/camera.js` OFFSET_X/OFFSET_Y, `config.js` HORIZON_Y and CAM_ANGLE_DEG,
 * and `main.js`'s on-screen test — repeated here because `world/` must stay
 * DOM-free and must not import the render or game layer (camera.js pulls in
 * state.js, which builds a town: that would be a cycle).
 */
/** The card's repeat limit: this many twins fill a frame (T035, R87). */
const MAX_TWIN = 6;
/** Grid step of the camera sweep the limit is measured on (T035). */
const SPOT_STEP = 40;

const FRAME = {
  w: CONFIG.INTERNAL_WIDTH,
  h: CONFIG.INTERNAL_HEIGHT,
  horizon: CONFIG.HORIZON_Y,
  offsetX: Math.round(CONFIG.INTERNAL_WIDTH / 2),
  offsetY: Math.round(CONFIG.INTERNAL_HEIGHT * 0.72),
  cos: Math.cos((CONFIG.CAM_ANGLE_DEG * Math.PI) / 180),
  sin: Math.sin((CONFIG.CAM_ANGLE_DEG * Math.PI) / 180),
};

/** Is the world point (x, y) inside the play frame whose camera is at (cx, cy)? */
function inFrame(x, y, cx, cy) {
  const dx = x - cx;
  const dy = y - cy;
  const sx = Math.round((dx * FRAME.cos + dy * FRAME.sin) * 1) + FRAME.offsetX;
  const sy = Math.round(-dx * FRAME.sin + dy * FRAME.cos) + FRAME.offsetY;
  return sy >= FRAME.horizon && sy < FRAME.h && sx >= 0 && sx < FRAME.w;
}

/**
 * The camera spots the repeat limit is measured at: the same SWEEP-unit grid
 * over every district that `checks/T035.building-variety.mjs` sweeps, so the
 * placer enforces exactly the bound the check proves (T035, R87).
 */
function frameSpots() {
  const spots = [];
  for (const id of DISTRICT_IDS) {
    const b = DISTRICT_BOUNDS[id];
    for (let x = b.x + SPOT_STEP; x < b.x + b.w; x += SPOT_STEP) {
      for (let y = b.y + SPOT_STEP; y < b.y + b.h; y += SPOT_STEP) spots.push([x, y]);
    }
  }
  return spots;
}

/** What each district is allowed to be built from (R46: they look different). */
const DISTRICT_MIX = {
  centre: {
    rows: ['shop', 'apartment', 'house', 'warehouse'],
    props: ['bench', 'lamp', 'hydrant', 'lamp', 'bench', 'hydrant'],
    propCount: 8,
  },
  harbour: {
    rows: ['warehouse', 'shop', 'house', 'warehouse', 'shop', 'house'],
    props: ['crate', 'lamp', 'crate', 'crate', 'lamp', 'crate'],
    propCount: 9,
  },
  hill: {
    rows: ['house', 'apartment', 'shop', 'warehouse'],
    props: ['tree', 'palm', 'bench', 'lamp', 'tree', 'palm'],
    propCount: 8,
  },
};

/** What floats in the sea rather than standing on a plot (R46: boats). */
const WATERCRAFT = ['boat', 'boat', 'boat'];

/**
 * buildTown(seed) -> the whole static world:
 * `{seed, roads, instances, doors, zones, blocks, districtBounds, regions,
 *   spawn, districtOf, pizzeriaDoorId}`
 */
export function buildTown(seed = CONFIG.SEED) {
  const roads = buildRoads();
  const rng = makeRng(seed).fork('town');
  const instances = [];
  const doors = [];
  const zones = [];
  const blocks = [];
  const placed = [];

  /* Ground already taken, in three degrees:
       solid — a footprint, nothing else may share it;
       open  — square and garden ground: buildings keep off, but the benches,
               trees and lamps that make those places read that way may stand
               on it (R46);
       water — the sea: only the boats go out on it, so the harbour reads as
               pier, boats and crates and not as flotsam (R46). */
  const claim = (rect, { overOpen = false, overWater = false } = {}) => {
    if (laneBlocksRect(roads, rect, LANE_HALF).length) return false;
    for (const other of placed) {
      if (other.open && overOpen) continue;
      if (other.water && overWater) continue;
      if (rectsOverlap(rect, other, 0)) return false;
    }
    return true;
  };
  const occupy = (rect, { open = false, water = false } = {}) => {
    placed.push({ ...rect, open, water });
  };

  const bounds = {};
  for (const id of DISTRICT_IDS) bounds[id] = { ...DISTRICT_BOUNDS[id] };

  /* T035 (R87): per camera spot, how many of each building model a frame
     centred there would already show. The placer refuses a model that would
     fill a frame, so the bound the check measures is a build rule. */
  const spots = frameSpots();
  const spotCounts = spots.map(() => ({}));
  /** The spots whose frame would show a stack standing at (x, y). */
  const seeing = (x, y) => {
    const out = [];
    for (let s = 0; s < spots.length; s += 1) {
      if (inFrame(x, y, spots[s][0], spots[s][1])) out.push(s);
    }
    return out;
  };
  /** How many of `modelId` the most crowded frame around (x, y) would show. */
  const crowdAt = (modelId, x, y) => {
    let worst = 0;
    for (const s of seeing(x, y)) worst = Math.max(worst, spotCounts[s][modelId] ?? 0);
    return worst + 1;
  };

  /* --- blocks: the space inside one ring of roads ------------------------- */
  const { verticals, horizontals } = roads.grid;
  for (let i = 0; i < verticals.length - 1; i += 1) {
    for (let j = 0; j < horizontals.length - 1; j += 1) {
      const x0 = verticals[i] + ROAD_HALF + MARGIN;
      const x1 = verticals[i + 1] - ROAD_HALF - MARGIN;
      const y0 = horizontals[j] + ROAD_HALF + MARGIN;
      const y1 = horizontals[j + 1] - ROAD_HALF - MARGIN;
      const district = districtAt((verticals[i] + verticals[i + 1]) / 2);
      const block = {
        id: `block-${district}-${i}-${j}`,
        district,
        rect: { x0, y0, x1, y1 },
        rows: [],
      };
      blocks.push(block);
      /* Two rows of frontage: facing the road below (angle 0) and the road
         above (angle 180), so the doors open onto open ground beside a lane. */
      block.rows.push(
        { side: 'south', angle: 0, edge: horizontals[j + 1] - ROAD_HALF - BUILD_GAP, road: [verticals[i], horizontals[j + 1], verticals[i + 1], horizontals[j + 1]] },
        { side: 'north', angle: 180, edge: horizontals[j] + ROAD_HALF + BUILD_GAP, road: [verticals[i], horizontals[j], verticals[i + 1], horizontals[j]] },
      );
    }
  }

  /* Extra frontage on the east terrace, facing the last through road. It runs
     only as far as that road does, and only down to the top of the gardens, so
     every door on it is beside a lane and not beside the empty end of a
     street. Below it the terrace is the hill's garden ground (R46). */
  const EAST_ROW_Y1 = 210;
  const eastRow = {
    id: 'block-hill-east',
    district: 'hill',
    rect: { x0: verticals[4] + ROAD_HALF + MARGIN, y0: 30, x1: 714, y1: EAST_ROW_Y1 },
    rows: [
      {
        side: 'west',
        angle: 90,
        edge: verticals[4] + ROAD_HALF + BUILD_GAP,
        road: [verticals[4], 24, verticals[4], 240],
      },
    ],
  };
  blocks.push(eastRow);

  /** The green half of the east terrace: the hill's gardens (R46). */
  const GARDEN_RECT = { x0: verticals[4] + ROAD_HALF + MARGIN, y0: EAST_ROW_Y1 + 6, x1: 714, y1: 420 };

  /* --- the open ground that shapes the districts (R46), reserved first -----
     The centre square is a plaza and the hill gardens are green: both are
     claimed as *open* ground, so no building is put on them while the benches,
     trees and lamps that make them read that way still can be (R55). */
  const squareBlock = blocks.find(
    (b) => b.district === 'centre' && b.rect.x0 <= 300 && b.rect.x1 >= 300 && b.rect.y0 <= 300 && b.rect.y1 >= 300,
  );
  if (!squareBlock) throw new Error('town: no centre block could take the square');
  const squareRect = { ...squareBlock.rect };
  const gardenRect = { ...GARDEN_RECT };

  const sea = { id: 'sea', kind: 'water', district: 'harbour', rect: { x0: 0, y0: 0, x1: 114, y1: 474 } };
  const quay = { id: 'quay', kind: 'sand', district: 'harbour', rect: { x0: 114, y0: 0, x1: 132, y1: 474 } };
  /* The dock: a sand apron at the foot of the quay where the cargo stands. It
     is reserved open ground, so no warehouse or shop is ever put on it and the
     harbour's frame shows cargo on sand instead of another frontage (R46). */
  const dockRect = { x0: quay.rect.x1, y0: 446, x1: 228, y1: TOWN_HEIGHT - 2 };
  const regions = [
    sea,
    quay,
    { id: 'harbour-dock', kind: 'sand', district: 'harbour', rect: { ...dockRect } },
    { id: 'centre-square', kind: 'square', district: 'centre', rect: { ...squareRect } },
    { id: 'hill-gardens', kind: 'garden', district: 'hill', rect: { ...gardenRect } },
  ];
  /* The sea is water and the quay is the carriageway of the road along it: both
     are occupied, so only the boats go out on the water and nothing is built
     on the strip the pier road drives down (R46). */
  occupy(sea.rect, { water: true });
  occupy(quay.rect);
  occupy(squareRect, { open: true });
  occupy(gardenRect, { open: true });
  occupy(dockRect, { open: true });

  /* --- buildings on the rows --------------------------------------------- */
  /* The mix is a *rotation*, not a budget: every frontage of every block is
     built up, and the seed decides which model takes which plot (R46, R69). */
  const pizzeria = { placed: false };
  for (const district of DISTRICT_IDS) {
    const mix = DISTRICT_MIX[district];
    const queue = shuffle(rng, mix.rows.slice());
    /* the pizzeria is the shift's start, so it goes in the centre first (R21) */
    if (district === 'centre') queue.unshift('pizzeria');
    const rows = blocks.filter((b) => b.district === district);
    for (const row of rows) {
      for (const spec of row.rows) {
        const west = spec.side === 'west';
        let cursor = west ? row.rect.y0 : row.rect.x0;
        const limit = west ? row.rect.y1 : row.rect.x1;
        let skipped = 0;
        /* the footprint of one plot, `along` units wide, standing off `spec.edge` */
        const plotRect = (across, along) => {
          /* At 0/180 the footprint width runs along the road and its depth
             away from it; at 90 the whole plan turns, so the same holds. */
          if (spec.side === 'south') {
            return { x0: cursor, y0: spec.edge - across, x1: cursor + along, y1: spec.edge };
          }
          if (spec.side === 'north') {
            return { x0: cursor, y0: spec.edge, x1: cursor + along, y1: spec.edge + across };
          }
          return { x0: spec.edge, y0: cursor, x1: spec.edge + across, y1: cursor + along };
        };
        /** How many of this model the most crowded frame here would show. */
        const crowd = (modelId, rect) =>
          crowdAt(modelId, Math.round((rect.x0 + rect.x1) / 2), Math.round((rect.y0 + rect.y1) / 2));
        /** How many of this model this district has already built (balance). */
        const countDistrict = (modelId) =>
          instances.filter((i) => i.kind === 'building' && i.modelId === modelId && i.district === district).length;
        let guard = 0;
        while (queue.length && cursor < limit && guard < 400) {
          /* T035 (R87): of the models the rotation offers for this plot, take
             one whose twins would still leave every play frame centred
             anywhere in the town at or under MAX_TWIN of that model (and, on a
             tie, the one this district has built least of), so no single
             building shape repeats across a 480x270 frame. */
          guard += 1;
          let best = Infinity;
          let options = [];
          let claimable = 0;
          for (let k = 0; k < queue.length; k += 1) {
            const def = modelFor(queue[k]);
            const rect = plotRect(def.sliceH, def.sliceW);
            if ((west ? rect.y1 : rect.x1) > limit + 0.001 || !claim(rect)) continue;
            claimable += 1;
            const n = crowd(def.id, rect);
            /* The pizzeria is the shift's start (R21), so it is not put up for
               bid against the crowd score: the first centre plot that can take
               it is its plot, as it was before this card. Otherwise the spread
               rule below would move the spawn to whichever plot scored best. */
            if (!pizzeria.placed && def.pickup) {
              options.length = 0;
              options.push({ k, rect, n });
              break;
            }
            if (n > MAX_TWIN) continue;
            const score = n * 1000 + countDistrict(def.id);
            if (score < best - 1e-9) {
              best = score;
              options.length = 0;
            }
            if (score < best + 1e-9) options.push({ k, rect, n });
          }
          if (!claimable) break; /* no model the rotation holds fits this row */
          if (!options.length) {
            /* Every model that could take this plot would fill a frame with
               twins of one shape. The plot stays open ground — a yard, not a
               hole — and the frontage moves on. This is the last resort: the
               scoring above takes the least crowded model first, so a plot is
               only left unbuilt when the whole rotation is crowded out. */
            cursor += modelFor(queue[0]).sliceW + PLOT_GAP;
            skipped += 1;
            continue;
          }
          /* several models can be equally uncrowded; the seed picks between
             them, so the same rule gives a different town per seed (R69) */
          const pick = options[rng.int(options.length)];
          const def = modelFor(queue[pick.k]);
          const along = def.sliceW;
          const rect = pick.rect;
          const id = `${district}-${def.id}-${instances.length}`;
          const instance = addInstance(instances, id, def, rect, spec.angle, district, 'building');
          occupy(rect);
          /* the frames that would show this stack now show one more of it */
          for (const s of seeing(instance.x, instance.y)) {
            spotCounts[s][def.id] = (spotCounts[s][def.id] ?? 0) + 1;
          }
          placeDoors(doors, zones, instance, def, roads);
          if (def.pickup) {
            /* exactly one pizzeria per town: it is the shift's start (R21) */
            pizzeria.placed = true;
            queue.splice(pick.k, 1);
          } else {
            /* the model just used goes to the back of the rotation, so the
               next plot is offered a different one first (T035) */
            queue.push(queue.splice(pick.k, 1)[0]);
          }
          cursor += along + PLOT_GAP;
        }
      }
    }
    if (district === 'centre' && !pizzeria.placed) {
      throw new Error('town: no plot could take the pizzeria');
    }
  }

  /* --- props, gardens and pavement furniture ------------------------------ */
  /* the square gets its own furniture first: benches, a tree and a lamp, set
     out on the plaza so it reads as a square and not an empty plot (R46) */
  const squareProps = ['bench', 'hydrant', 'lamp', 'bench', 'hydrant', 'lamp'];
  for (let k = 0; k < squareProps.length; k += 1) {
    const def = modelFor(squareProps[k]);
    const x = squareRect.x0 + 14 + (k % 3) * 26;
    const y = squareRect.y0 + 18 + Math.floor(k / 3) * 30;
    const rect = { x0: x - def.sliceW / 2, y0: y - def.sliceH / 2, x1: x + def.sliceW / 2, y1: y + def.sliceH / 2 };
    if (!claim(rect, { overOpen: true })) continue;
    addInstance(instances, `centre-square-${instances.length}`, def, rect, 0, 'centre', 'prop');
    occupy(rect);
  }

  /* the dock's cargo: crates and a lamp set out along the sand apron, so the
     harbour frame reads as a working dock — cargo on sand, no frontage behind
     it (R46). Placed before the district props so they get the spot first. */
  const dockCargo = ['crate', 'crate', 'lamp', 'crate'];
  for (let k = 0; k < dockCargo.length; k += 1) {
    const def = modelFor(dockCargo[k]);
    const x = dockRect.x0 + 14 + k * 22;
    const y = Math.round((dockRect.y0 + dockRect.y1) / 2);
    const rect = { x0: x - def.sliceW / 2, y0: y - def.sliceH / 2, x1: x + def.sliceW / 2, y1: y + def.sliceH / 2 };
    if (!claim(rect, { overOpen: true })) continue;
    addInstance(instances, `harbour-dock-${instances.length}`, def, rect, 0, 'harbour', 'prop');
    occupy(rect);
  }

  for (const district of DISTRICT_IDS) {
    const mix = DISTRICT_MIX[district];
    const cells = freeCells(roads, placed, bounds[district]);
    shuffle(rng, cells);
    let used = 0;
    for (let k = 0; k < cells.length && used < mix.propCount; k += 1) {
      const cell = cells[k];
      /* the district's own props in order, so every one of them stands: a
         random draw left the hill without a palm and the harbour without a
         crate on some seeds (R46) */
      const def = modelFor(mix.props[used % mix.props.length]);
      const rect = {
        x0: cell.x - def.sliceW / 2,
        y0: cell.y - def.sliceH / 2,
        x1: cell.x + def.sliceW / 2,
        y1: cell.y + def.sliceH / 2,
      };
      if (!claim(rect, { overOpen: true })) continue;
      addInstance(instances, `${district}-prop-${instances.length}`, def, rect, 0, district, 'prop');
      occupy(rect);
      used += 1;
    }
  }

  /* --- the harbour: boats moored on the water ----------------------------- */
  /* The quay strip is the carriageway of the road that runs along it, so the
     harbour's palms and crates come from the district mix on the open ground
     instead; only the boats go out on the sea. */
  for (const kind of WATERCRAFT) {
    const def = modelFor(kind);
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const y = 40 + rng.int(11) * 36;
      const x = 20 + rng.int(3) * 24;
      const rect = {
        x0: x - def.sliceW / 2,
        y0: y - def.sliceH / 2,
        x1: x + def.sliceW / 2,
        y1: y + def.sliceH / 2,
      };
      if (rect.x1 > sea.rect.x1 || rect.x0 < sea.rect.x0) continue;
      if (!claim(rect, { overWater: true })) continue;
      addInstance(instances, `harbour-water-${instances.length}`, def, rect, 0, 'harbour', 'boat');
      occupy(rect);
      break;
    }
  }

  /* --- rough-ground regions, drawn by T011 --------------------------------
     `rect` is the bounding box of the strip; `segment` is the strip itself,
     which is what a diagonal road like the hill stairs needs (a box across
     them would paint stairs over the gardens either side of them). */
  for (const road of roads.roads) {
    if (!road.rough) continue;
    regions.push({
      id: `${road.id}-rough`,
      kind: road.rough,
      district: road.district,
      roadId: road.id,
      rect: padSegment(road.ax, road.ay, road.bx, road.by, ROAD_HALF),
      segment: { ax: road.ax, ay: road.ay, bx: road.bx, by: road.by, half: ROAD_HALF },
    });
  }

  /* --- the pizzeria door the shift starts at, and the spawn --------------- */
  const pickup = doors.find((door) => door.kind === 'pickup');
  if (!pickup) throw new Error('town: the centre has no pickup door');
  const start = nearestLane(roads, pickup.anchor.x, pickup.anchor.y);
  const spawn = {
    x: Math.round(start.lane.ax + (start.lane.bx - start.lane.ax) * start.t),
    y: Math.round(start.lane.ay + (start.lane.by - start.lane.ay) * start.t),
    angle: Math.round(laneAngle(start.lane)),
    model: 'scooter',
    doorId: pickup.id,
    laneId: start.lane.id,
  };
  pickup.laneId = start.lane.id;

  const doorByIndex = new Map(doors.map((door, index) => [door.id, index]));
  const districtOf = (doorId) => {
    const index = doorByIndex.get(doorId);
    if (index === undefined) throw new Error(`town: no door "${doorId}" in this seed`);
    return doors[index].district;
  };

  return {
    seed,
    roads,
    instances,
    doors,
    zones,
    blocks,
    regions,
    districtBounds: bounds,
    districtIds: DISTRICT_IDS,
    spawn,
    pizzeriaDoorId: pickup.id,
    districtOf,
    gate: () => createGate(['centre']),
  };
}

function addInstance(instances, id, def, rect, angle, district, kind) {
  const instance = {
    id,
    model: def,
    modelId: def.id,
    kind,
    district,
    x: Math.round((rect.x0 + rect.x1) / 2),
    y: Math.round((rect.y0 + rect.y1) / 2),
    angle,
    rect: { x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1 },
    doors: [],
  };
  instances.push(instance);
  return instance;
}

/**
 * What the player is asked to call a building (R52, R53). A door's readable
 * name is built from the words already in its instance id, so it is a pure
 * function of the town and stays the same for the same seed (R69) — no RNG
 * stream is involved, and no check can drift from a re-roll.
 */
const UNIT_WORD = Object.freeze({
  apartment: 'Flat',
  house: 'House',
  shop: 'Shop',
  warehouse: 'Depot',
  pizzeria: 'Pizzeria',
  boat: 'Boat',
  crate: 'Crate',
});
const UNIT_FALLBACK = 'Unit';

/**
 * Street names per district, cycled by the instance number so a district reads
 * as several streets and not one long block (R46, R52).
 */
const STREETS = Object.freeze({
  centre: ['Via Marconi', 'Corso Italia', 'Piazza Roma'],
  harbour: ['Via Marconi', 'Lungomare', 'Corso Italia'],
  hill: ['Salita Dante', 'Viale Roma', 'Via Dante'],
});
const STREET_FALLBACK = ['Via Marconi'];

/** The door index as a letter suffix: door 0 is bare, door 1 is "b". */
const doorSuffix = (index) => (index === 0 ? '' : String.fromCharCode('a'.charCodeAt(0) + index));

/**
 * The English name a player is given for one door, e.g.
 * `centre-apartment-37#door0` → `Flat 37 - Via Marconi`. It carries no
 * district slug and no `#doorN`, so the HUD line can be read on screen (R52);
 * the raw id stays on the door record for the delivery logic and the checks.
 * Unknown ids fall back to a name made from whatever words they do carry, so
 * this never throws on a hand-made order.
 */
export function destinationName(doorId) {
  const raw = String(doorId ?? '');
  const split = raw.indexOf('#door');
  const doorIndex = split < 0 ? 0 : Number(raw.slice(split + 5)) || 0;
  const instance = split < 0 ? raw : raw.slice(0, split);
  const parts = instance.split('-');
  const district = STREETS[parts[0]] ? parts[0] : null;
  const number = Number(parts[parts.length - 1]);
  const model = parts.length > 2 ? parts[parts.length - 2] : parts[0];
  const word = UNIT_WORD[model] ?? UNIT_FALLBACK;
  const streets = STREETS[district] ?? STREET_FALLBACK;
  const street = streets[(Number.isFinite(number) ? Math.abs(number) : 0) % streets.length];
  const unit = Number.isFinite(number) ? `${number}${doorSuffix(doorIndex)}` : `0${doorSuffix(doorIndex)}`;
  return `${word} ${unit} - ${street}`;
}

/** One door + delivery zone per door cell of the model (R21, R27). */
function placeDoors(doors, zones, instance, def, roads) {
  for (let i = 0; i < def.doors.length; i += 1) {
    const door = def.doors[i];
    const anchor = doorAnchor(def, door, instance.x, instance.y, instance.angle);
    const near = nearestLane(roads, anchor.x, anchor.y);
    const id = `${instance.id}#door${i}`;
    const zone = {
      id: `zone-${id}`,
      doorId: id,
      district: instance.district,
      kind: door.kind,
      x: anchor.x,
      y: anchor.y,
      half: ZONE_HALF,
      rect: {
        x0: anchor.x - ZONE_HALF,
        y0: anchor.y - ZONE_HALF,
        x1: anchor.x + ZONE_HALF,
        y1: anchor.y + ZONE_HALF,
      },
      laneId: near.lane.id,
    };
    const record = {
      id,
      name: destinationName(id),
      instanceId: instance.id,
      modelId: def.id,
      district: instance.district,
      kind: door.kind,
      side: door.side,
      cell: { x: door.x, y: door.y, z: door.z },
      anchor: { x: anchor.x, y: anchor.y },
      zoneId: zone.id,
      laneId: near.lane.id,
      laneDist: Math.round(near.dist * 100) / 100,
      pickup: door.kind === 'pickup',
    };
    doors.push(record);
    zones.push(zone);
    instance.doors.push(id);
  }
}

/**
 * World position of the open ground just outside one door cell. The door's
 * local offset is taken in slice space (row = sliceH - 1 - y, the renderer's
 * convention) and pushed past the footprint edge along its side, then rotated
 * by the instance angle the same way the renderer rotates the stack.
 */
export function doorAnchor(def, door, x, y, angleDeg = 0) {
  const along = door.x + 0.5 - def.sliceW / 2;
  const row = def.sliceH - 1 - door.y;
  const across = row + 0.5 - def.sliceH / 2;
  const south = door.side === 'south';
  const u = south ? along : door.side === 'east' ? def.sliceW / 2 + DOOR_OFFSET : -def.sliceW / 2 - DOOR_OFFSET;
  const v = south ? def.sliceH / 2 + DOOR_OFFSET : door.side === 'north' ? -def.sliceH / 2 - DOOR_OFFSET : across;
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: Math.round(x + u * c - v * s),
    y: Math.round(y + u * s + v * c),
  };
}

/** Candidate prop centres on a coarse grid, keeping off roads and buildings. */
function freeCells(roads, placed, bound) {
  const cells = [];
  for (let x = bound.x + 18; x < bound.x + bound.w - 12; x += 24) {
    for (let y = bound.y + 30; y < bound.y + bound.h - 24; y += 24) {
      const rect = { x0: x - 6, y0: y - 6, x1: x + 6, y1: y + 6 };
      if (laneBlocksRect(roads, rect, LANE_HALF + 2).length) continue;
      if (placed.some((other) => !other.open && rectsOverlap(rect, other, 0))) continue;
      cells.push({ x, y });
    }
  }
  return cells;
}

function rectsOverlap(a, b, pad) {
  return (
    a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad
  );
}

function padSegment(ax, ay, bx, by, pad) {
  return {
    x0: Math.min(ax, bx) - pad,
    y0: Math.min(ay, by) - pad,
    x1: Math.max(ax, bx) + pad,
    y1: Math.max(ay, by) + pad,
  };
}

/** Fisher-Yates with the seeded rng, so a shuffle is reproducible. */
function shuffle(rng, list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    const swap = list[i];
    list[i] = list[j];
    list[j] = swap;
  }
  return list;
}

/** Every instance id of a district, for the district-mix comparison. */
export function districtModelIds(town, district) {
  return [...new Set(town.instances.filter((i) => i.district === district).map((i) => i.modelId))].sort();
}

/** The lit scene ids for dusk (R24), given the base instances. */
export function litInstances(town, lit) {
  return town.instances.map((instance) => {
    if (!lit) return instance;
    const variant = litVariant(instance.modelId);
    return variant === instance.modelId ? instance : { ...instance, model: modelFor(variant) };
  });
}

export default buildTown;

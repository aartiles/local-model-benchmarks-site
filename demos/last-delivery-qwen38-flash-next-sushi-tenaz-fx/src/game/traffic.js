/**
 * src/game/traffic.js — the cars: lanes, junction turns, yielding and hits.
 *
 * A car is a lane-following agent, not a free-driving one. It carries
 * `{model, x, y, angle, laneId, route}` and its position is derived from a
 * distance `s` along its current lane, so it cannot drift out of its lane:
 * the lane centre line is offset `LANE_OFFSET` to the *right* of travel
 * (roads.js), which is what keeps traffic to the right (R39). The only
 * deviation is the short corner blend between the end of one lane and the
 * start of the next, which is inside the junction and inside a lane width.
 *
 * Turning is a lookup, not a decision made in the open: at the end of a lane
 * the next lane comes from `roads.turns[laneId]`, the turn table T010 built,
 * filtered by the district gate (R48) so cars stay in open districts (T010).
 * The junction itself is a mutex — one car in its box at a time, and the
 * longest-waiting car is the one that gets in — which is what makes a
 * crossroads orderly instead of a coin toss (R40, R42).
 *
 * Yielding is a forward probe (the card's handoff): the car ahead along the
 * path, or a car standing across the junction ahead, sets the speed this
 * frame so the gap never closes below a bumper distance. Cars therefore stop
 * *behind* each other rather than overlapping, and a separation pass backs
 * that up for any pair that ends a frame too close.
 *
 * R42 is the reason there is a patience rule at all: a car that has waited
 * longer than `CONFIG.CAR_STUCK_SECONDS` stops waiting. It creeps, takes an
 * alternative turn at the next junction if the turn table offers one, and
 * pulls to the right past a stationary scooter. Every one of those keeps it
 * on its route, which is what "resumes moving along its route" asks for.
 *
 * A car is solid to the scooter: `trafficWorld()` adds the cars to T011's
 * colliders, so `stepScooter`'s push-out reports the contact through
 * `scooter.motion.hit` and T015's quality loss and T014's flash fire. This
 * module also stops the scooter dead on contact (R41).
 *
 * Angles are degrees, 0 = east, y south-down — the scooter's convention, so
 * `main.js` hands both to the renderer the same way. DOM-free: the checks
 * import this and drive it with a state.
 */
import CONFIG from '../config.js';
import { makeRng } from '../util/rng.js';
import { LANE_HALF, LANE_OFFSET, buildRoads } from '../world/roads.js';
import { resolve } from '../world/collision.js';

/** Car footprint, from the R18 models: 8 wide, 16 long. */
export const CAR_WIDTH = 8;
export const CAR_LENGTH = 16;
/** Bumper-to-bumper air a following car keeps (world units). */
export const BUMPER_GAP = 4;
/** Centre-to-centre distance a car will not close below behind another car. */
export const FOLLOW_GAP = CAR_LENGTH + BUMPER_GAP;
/** Side clearance between two cars that must never be crossed. */
export const MIN_SEPARATION = CAR_WIDTH + 1;
/** A van is a van: it drives slower than a sedan. */
export const VAN_SPEED_FACTOR = 0.85;
/** How far ahead a car probes, beyond the gap it wants, in seconds of travel. */
export const REACT_SECONDS = 0.5;
/** The shortest corner blend, so a sharp turn is still spread over frames. */
export const CORNER_MIN = 8;
/** A car creeps, it does not launch: the speed the patience rule allows. */
export const CREEP_SPEED = 8;
/** Acceleration and braking, units/s^2. Slower than the scooter's (R56). */
export const CAR_ACCEL = 26;
export const CAR_BRAKE = 80;
/** Seconds a car may be held up before it stops waiting (R42). */
export const PATIENCE_SECONDS = CONFIG.CAR_STUCK_SECONDS;
/** The bound R42 is measured against: no car is stopped for longer. */
export const MAX_STOP_SECONDS = 4 * CONFIG.CAR_STUCK_SECONDS;
/** How long a car pulls right past a stationary scooter, and how far. */
export const SWERVE_MAX = LANE_HALF + 3;
export const SWERVE_SECONDS = 1.2;
/** Lanes planned ahead, so a route is a route and not a random walk. */
export const ROUTE_LEN = 6;
/** The most cars the traffic system will hold, whatever CAR_COUNT says. */
export const MAX_CARS = 12;
/**
 * How deep a scooter that has touched a car is held in its collision surface,
 * in world units. It has to be more than `scooter.HIT_EPS`, because the contact
 * is reported by the shared `collision.resolve` (the card's handoff) and that
 * only calls a push a hit above its own threshold.
 */
export const CONTACT_SINK = 0.6;
/**
 * The clearance a car keeps from a *stopped* rider, in world units, measured
 * the same way as `carGap`: 0 is bumpers touching, negative is an overlap. A
 * parked rider keeps their place (R55), so a car never comes closer than this;
 * a moving rider is still caught by the contact block below (R41).
 *
 * It has to be a real margin, not a hairline: `collision.deepest` treats
 * anything within `radius + 0.01` as an overlap and shoves the rider out along
 * the line away from the box's centre, which for a rider standing beside a
 * lane — where a passing car's box is tangent to their circle — is a 9-unit
 * teleport across the door they stopped at.
 */
export const EPS_HOLD = 0.5;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapDeg = (deg) => ((deg % 360) + 360) % 360;
const DEG = 180 / Math.PI;

/** Signed smallest turn from `from` to `to`, in degrees, (-180, 180]. */
export function angleDelta(from, to) {
  let d = wrapDeg(to - from);
  if (d > 180) d -= 360;
  return d;
}

function lerpAngle(from, to, u) {
  return wrapDeg(from + angleDelta(from, to) * u);
}

function toward(value, target, amount) {
  if (value < target) return Math.min(target, value + amount);
  if (value > target) return Math.max(target, value - amount);
  return target;
}

/**
 * The traffic of one town. `seed` is the run seed: cars are placed and their
 * turns chosen from `makeRng(seed).fork('traffic')`, so the same seed gives
 * the same traffic (R69) and nothing here disturbs the order or town streams.
 */
export function makeTraffic(town, seed = CONFIG.SEED, options = {}) {
  const roads = town?.roads ?? town ?? buildRoads();
  const rng = options.rng ?? makeRng(seed ?? CONFIG.SEED).fork('traffic');
  const geo = new Map();
  const junctions = new Map(roads.junctions.map((j) => [j.id, j]));
  for (const lane of roads.lanes) geo.set(lane.id, laneGeo(lane, junctions));
  const traffic = {
    seed: seed ?? CONFIG.SEED,
    roads,
    geo,
    cars: [],
    rng,
    count: clamp(Math.trunc(options.count ?? CONFIG.CAR_COUNT), 0, MAX_CARS),
    gate: options.gate ?? null,
    elapsed: 0,
    frames: 0,
    turns: 0,
    yields: 0,
    hits: 0,
    nextId: 0,
  };
  const open = openLaneIds(traffic, null);
  if (!open.length) return traffic; // a town with no open lanes has no traffic
  for (let i = 0; i < traffic.count; i += 1) spawnCar(traffic, i);
  return traffic;
}

/** Lane geometry worked out once per town: length, direction, right normal.
 *
 * The direction of travel comes from the lane's `from`/`to` *junctions*, not
 * from its `ax,ay -> bx,by`: roads.js (T010) stores a reverse lane's points in
 * road order while declaring it starts at the far junction, so `laneAngle()`
 * faces the wrong way for every `#rev` lane. The line itself is the same, so
 * the corridor, the ground and the reachability checks are unaffected — but a
 * car that followed `ax -> bx` would drive down the wrong side of the road and
 * turn into the middle of a junction. Deriving from the junctions keeps traffic
 * to the right (R39) without touching a done task's file.
 */
function laneGeo(lane, junctions) {
  const a = junctions.get(lane.from);
  const b = junctions.get(lane.to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const ax = a.x - uy * LANE_OFFSET;
  const ay = a.y + ux * LANE_OFFSET;
  return {
    id: lane.id,
    lane,
    len,
    ux,
    uy,
    /* the right of travel, with y south-down: rotate the direction clockwise */
    nx: -uy,
    ny: ux,
    ax,
    ay,
    bx: b.x - uy * LANE_OFFSET,
    by: b.y + ux * LANE_OFFSET,
    angle: Math.atan2(uy, ux) * DEG,
    junction: lane.to,
  };
}

/** The lanes of districts the gate lets through; every lane with no gate. */
function openLaneIds(traffic, exclude) {
  const gate = traffic.gate;
  const out = [];
  for (const lane of traffic.roads.lanes) {
    if (gate && !gate.allows(lane)) continue;
    if (exclude && exclude.has(lane.id)) continue;
    out.push(lane.id);
  }
  return out;
}

/** Legal next lanes from a lane end, honouring the gate (R39, R48). */
function turnOptions(traffic, laneId) {
  const list = traffic.roads.turns[laneId] ?? [];
  const gate = traffic.gate;
  const out = [];
  for (const turn of list) {
    const g = traffic.geo.get(turn.to);
    if (!g) continue;
    if (gate && !gate.allows(g.lane)) continue;
    out.push({ id: turn.to, kind: turn.kind });
  }
  return out;
}

/**
 * Place one car: a start lane drawn from the traffic stream, a planned route
 * of `ROUTE_LEN` lanes through the turn table, and a position spread along
 * that lane so a fresh town does not start with a pile-up.
 */
function spawnCar(traffic, index) {
  const spread = traffic.cars.map((car) => car.laneId);
  const open = openLaneIds(traffic, new Set(spread));
  if (!open.length) return null;
  const startId = open[traffic.rng.int(open.length)];
  const route = planRoute(traffic, startId, ROUTE_LEN);
  const car = {
    id: `car-${traffic.nextId + 1}`,
    model: traffic.rng.pick(['car_sedan', 'car_van']),
    x: 0,
    y: 0,
    angle: 0,
    speed: 0,
    laneId: startId,
    route,
    routeIndex: 0,
    s: 0,
    corner: null,
    swerve: 0,
    swerveOn: false,
    box: null,
    waited: 0,
    stopped: 0,
    stuck: 0,
    maxStopped: 0,
    progress: 0,
    turns: [],
    blockedBy: null,
    hits: 0,
    district: traffic.geo.get(startId).lane.district,
  };
  traffic.nextId += 1;
  /* Spread the cars along their lane: 1/4, 1/2, 3/4 ... of the way down it. */
  const g = traffic.geo.get(startId);
  const slots = Math.max(1, traffic.count);
  car.s = ((index + 1) / (slots + 1)) * g.len;
  place(car, traffic);
  traffic.cars.push(car);
  return car;
}

/** Walk the turn table forward `length` lanes; the plan a driver follows. */
function planRoute(traffic, startId, length) {
  const route = [startId];
  let current = startId;
  for (let i = 1; i < length; i += 1) {
    const options = turnOptions(traffic, current).filter((o) => o.id !== route[route.length - 1]);
    if (!options.length) break;
    const next = options[traffic.rng.int(options.length)].id;
    route.push(next);
    current = next;
  }
  return route;
}

/** Put a car at its lane distance, plus whatever it is pulling to the right. */
function place(car, traffic) {
  const to = traffic.geo.get(car.laneId);
  let bx;
  let by;
  let nx;
  let ny;
  if (car.corner) {
    const from = traffic.geo.get(car.corner.from);
    const u = clamp(car.corner.d / car.corner.total, 0, 1);
    bx = from.bx + (to.ax - from.bx) * u;
    by = from.by + (to.ay - from.by) * u;
    nx = from.nx + (to.nx - from.nx) * u;
    ny = from.ny + (to.ny - from.ny) * u;
    car.angle = wrapDeg(lerpAngle(from.angle, to.angle, u));
  } else {
    const t = clamp(car.s / to.len, 0, 1);
    bx = to.ax + (to.bx - to.ax) * t;
    by = to.ay + (to.by - to.ay) * t;
    nx = to.nx;
    ny = to.ny;
    car.angle = wrapDeg(to.angle);
  }
  const nl = Math.hypot(nx, ny) || 1;
  car.x = bx + (nx / nl) * car.swerve;
  car.y = by + (ny / nl) * car.swerve;
  car.district = to.lane.district;
}

/** Where a car is along the path, in lane units; cornering is negative. */
function pathPos(car) {
  return car.corner ? car.corner.d - car.corner.total : car.s;
}

/** The axis-aligned box a car occupies, sized by its heading (R41, R55). */
export function carRect(car) {
  const rad = (car.angle * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const sn = Math.abs(Math.sin(rad));
  const w = CAR_LENGTH * c + CAR_WIDTH * sn;
  const h = CAR_LENGTH * sn + CAR_WIDTH * c;
  return {
    id: car.id,
    kind: 'car',
    district: car.district,
    x0: car.x - w / 2,
    y0: car.y - h / 2,
    x1: car.x + w / 2,
    y1: car.y + h / 2,
    w,
    h,
    model: car.model,
  };
}

/**
 * The scooter's clearance to a car, measured against the same box the scooter's
 * own `collision.resolve` pushes against — `carRect`, the car's axis-aligned
 * footprint, inflated by the scooter's radius. `{gap, nx, ny}`: `gap` is 0 when
 * the two bumpers touch and negative when they overlap, and `(nx, ny)` is the
 * unit normal pointing from the car out to the scooter.
 */
function carGap(car, x, y, radius = CONFIG.SCOOTER_RADIUS) {
  const box = carRect(car);
  const cx = clamp(x, box.x0, box.x1);
  const cy = clamp(y, box.y0, box.y1);
  const ox = x - cx;
  const oy = y - cy;
  const d = Math.hypot(ox, oy);
  return { gap: d - radius, nx: d > 1e-6 ? ox / d : 1, ny: d > 1e-6 ? oy / d : 0 };
}

/**
 * Is the rider heading *into* this box? `touch.n` points from the car out to
 * the scooter, so the rider closes on it when their velocity along that normal
 * is negative. `scooter.speed` is signed, so a rider reversing at a bumper
 * behind them counts as closing.
 */
function closingOn(scooter, touch) {
  const ux = Math.cos((scooter.angle * Math.PI) / 180);
  const uy = Math.sin((scooter.angle * Math.PI) / 180);
  return (ux * touch.nx + uy * touch.ny) * scooter.speed < 0;
}

/**
 * T011's colliders plus this frame's cars, in the shape `collision.resolve`
 * takes. `stepScooter` gets this, so a car is a wall that moves: the scooter
 * is pushed out of it and the contact is reported as `scooter.motion.hit`,
 * which is what T015 turns into quality loss and T014 into a flash (R41).
 */
export function trafficWorld(world, cars) {
  const base = world ?? { roads: buildRoads(), list: [] };
  const list = base.list.concat(cars.map(carRect));
  const dyn = {
    ...base,
    list,
    resolve: (pos, radius) => resolve(pos, radius, dyn),
    contains: (pos, radius = CONFIG.SCOOTER_RADIUS) => resolve(pos, radius, dyn).pushed > 1e-6,
    roughAt: base.roughAt,
  };
  return dyn;
}

/**
 * The car ahead of `car` along its path, as `{other, dist}`, or null.
 *
 * Same-lane leaders are compared by path position, which counts a car still
 * in a corner as being *before* the start of the lane it is turning into.
 * Anything else is only a hazard when it is genuinely across our path: within
 * the probe distance, ahead of our nose, and close enough sideways that we
 * would hit it — which excludes the oncoming lane, 12 units over.
 */
function leader(traffic, car, look) {
  const g = traffic.geo.get(car.laneId);
  const mine = pathPos(car);
  let best = null;
  for (const other of traffic.cars) {
    if (other === car) continue;
    let dist = null;
    if (other.laneId === car.laneId) {
      const dd = pathPos(other) - mine;
      if (dd > 0) dist = dd;
    }
    if (dist === null) {
      const dx = other.x - car.x;
      const dy = other.y - car.y;
      const ahead = dx * g.ux + dy * g.uy;
      const side = Math.abs(-dx * g.uy + dy * g.ux);
      const pd = Math.hypot(dx, dy);
      if (ahead > 0 && side < MIN_SEPARATION && pd <= look) dist = pd;
    }
    if (dist !== null && dist <= look && (!best || dist < best.dist)) best = { other, dist };
  }
  return best;
}

/**
 * Is the scooter standing in this car's path? Cars brake for it (R40 feel).
 * `ahead` is the rider's distance past the car's *centre* along its heading,
 * which the yield below compares with the front bumper: a rider level with the
 * nose or behind it is not in this car's way.
 */
function scooterAhead(car, scooter, g) {
  if (!scooter || !Number.isFinite(scooter.x)) return null;
  const dx = scooter.x - car.x;
  const dy = scooter.y - car.y;
  const ahead = dx * g.ux + dy * g.uy;
  if (ahead <= 0) return null;
  const side = Math.abs(-dx * g.uy + dy * g.ux);
  if (side > CAR_WIDTH / 2 + CONFIG.SCOOTER_RADIUS - 1.5) return null;
  return { dist: Math.hypot(dx, dy), ahead };
}

/**
 * Pull a car back along its own path so its box never covers a stopped rider.
 *
 * `stepScooter` runs after traffic and pushes the scooter out of any box that
 * covers it, so a car that ends its step on top of a parked rider shoves them
 * along the lane every frame — 23 units over two seconds at the game's own
 * frame clamp. The only place that can be prevented is here: the car gives up
 * the last of its step, along its own heading, by the overlap plus `EPS_HOLD`.
 * `car.s`, `car.progress` and `car.corner.d` all take the same clamped amount
 * (the lane book-keeping `T016.traffic-lanes` measures is by `progress`), the
 * pull never reverses the car off the start of its path, and it never closes
 * the gap to the car astern below `FOLLOW_GAP`, so a held car is not teleported
 * into the queue behind it. A pull only counts as a hold when it actually
 * increases the clearance: for a rider pressed against a car's *flank* the
 * closest point of the box is on its side, so sliding the car back along its
 * own heading changes nothing, and a car that gives back a step it cannot
 * recover is frozen there forever — the mutual freeze that cost T020 its shift.
 * `carGap` saturates at `-radius` once the rider is
 * inside the box, so a deep overlap (a `retireCar` teleport lands one) needs
 * several pulls to clear: the loop repeats until the rider is out, or until a
 * cap says this car cannot give way any further. Returns the pull, for the
 * frame summary.
 */
function holdAtRider(traffic, car, scooter) {
  const radius = scooter.radius ?? CONFIG.SCOOTER_RADIUS;
  let total = 0;
  for (let pass = 0; pass < 12; pass += 1) {
    const touch = carGap(car, scooter.x, scooter.y, radius);
    if (touch.gap >= EPS_HOLD) break;
    const needed = EPS_HOLD - touch.gap;
    let pull = needed;
    const giveable = car.corner ? car.corner.d : car.s;
    pull = Math.min(pull, giveable);
    const ux = Math.cos((car.angle * Math.PI) / 180);
    const uy = Math.sin((car.angle * Math.PI) / 180);
    /* Would giving this much way actually clear the rider? A rider pressed
       against the car's flank is pushed away from its side, and sliding the box
       back along its own heading leaves that distance untouched: the pull buys
       nothing, the car loses its whole step, and the pair freeze there for the
       rest of the shift (R55). Only a rider ahead of the bumper can be held
       clear this way, so only they are held at all. A rider already *inside*
       the box is not measured (`carGap` saturates at `-radius`), and there the
       pull is what walks them out through the rear, so it is always taken. */
    if (touch.gap > -radius + 1e-6) {
      const trial = carGap(
        { ...car, x: car.x - ux * pull, y: car.y - uy * pull },
        scooter.x,
        scooter.y,
        radius,
      );
      if (trial.gap <= touch.gap + 1e-6) break;
    }
    const mine = pathPos(car);
    for (const other of traffic.cars) {
      if (other === car || other.laneId !== car.laneId) continue;
      const astern = mine - pathPos(other);
      if (astern > 0) pull = Math.min(pull, Math.max(0, astern - FOLLOW_GAP));
    }
    if (pull <= 0) break;
    car.progress -= pull;
    if (car.corner) car.corner.d -= pull;
    else car.s = Math.max(0, car.s - pull);
    place(car, traffic);
    total += pull;
  }
  return total;
}

/**
 * May this car claim the junction its lane ends at? One car in a junction box
 * at a time, and the target lane must have room at its start, so a car never
 * stops inside a junction and never turns into a jammed lane.
 */
function junctionClear(traffic, car, nextId) {
  const box = traffic.geo.get(car.laneId).junction;
  for (const other of traffic.cars) {
    if (other === car) continue;
    /* A car in the box, or one that has not left it yet, holds it. A car that
       is stopped in the box has lost patience too, so it does not hold it. */
    if (other.box === box && other.speed >= 1) return false;
  }
  for (const other of traffic.cars) {
    if (other === car) continue;
    if (other.laneId !== nextId) continue;
    if (pathPos(other) < FOLLOW_GAP) return false;
  }
  return true;
}

/**
 * The turn a car takes when it has waited past patience at a junction: still
 * a lane from `roads.turns`, still gated, but the box claim is taken anyway.
 * This is the R42 guarantee — a car at a line resumes moving within
 * `2 * CONFIG.CAR_STUCK_SECONDS` whatever the jam.
 */
function forcedTurn(traffic, car) {
  const options = turnOptions(traffic, car.laneId);
  if (!options.length) return null;
  const planned = options.find((o) => o.id === car.route[car.routeIndex + 1]);
  return planned ?? options[traffic.rng.int(options.length)];
}

/** The lane a car is about to take: the plan if it is legal, else a turn. */
function chooseTurn(traffic, car) {
  const options = turnOptions(traffic, car.laneId);
  if (!options.length) return null;
  const planned = car.route[car.routeIndex + 1];
  const legal = options.find((o) => o.id === planned && junctionClear(traffic, car, o.id));
  if (legal) return legal;
  const free = options.filter((o) => junctionClear(traffic, car, o.id));
  if (free.length) return free[traffic.rng.int(free.length)];
  return null;
}

/**
 * One traffic step. `state` supplies the gate, the scooter and the town;
 * `deps.world` is T011's collider set, used to shove the scooter out of a
 * car it has driven into. Returns the frame's summary for the HUD and checks:
 * `{moved, yielded, turns, hits, maxStopped, worstWait, scootersStopped}`.
 */
export function stepTraffic(dt, state, deps = {}) {
  const traffic = state.traffic ?? deps.traffic ?? makeTraffic(state.town, state.seed);
  state.traffic = traffic;
  const step = clamp(Number(dt) || 0, 0, 0.05);
  const out = {
    moved: 0,
    yielded: 0,
    turns: 0,
    hits: 0,
    maxStopped: 0,
    worstWait: 0,
    scootersStopped: 0,
    held: 0,
  };
  traffic.frames += 1;
  traffic.elapsed += step;
  if (state.gate) traffic.gate = state.gate;

  const scooter = state.scooter ?? null;
  const world = deps.world ?? null;
  /* A rider who is not moving keeps their place (R55): cars hold at their
     bumper instead of driving through them. Speed-only here; the throttle gate
     is T043b. */
  const parked = !!scooter && Math.abs(scooter.speed ?? 0) <= CONFIG.DELIVERY_STOP_SPEED;
  /* T043b: the other half of "who closed the gap". `parked` stays speed-only,
     because it is what `holdAtRider` keys on — a rider pressing the throttle at
     the counter must still be held clear of the cars around them. But a rider
     who is *pressing* is not a rider who has stopped, and R41 punishes the one
     who drives into a car however slowly, so the contact block below gives them
     the early catch and the dead stop. */
  const pressing = !!scooter && Math.abs(state.controls?.throttle ?? 0) > 0;

  for (const car of traffic.cars) {
    const g = traffic.geo.get(car.laneId);
    /* A district the gate has closed takes its cars off the road. */
    if (traffic.gate && !traffic.gate.allows(g.lane)) {
      retireCar(traffic, car);
      continue;
    }

    const look = FOLLOW_GAP + car.speed * REACT_SECONDS;
    const ahead = leader(traffic, car, look);
    const scoot = scooterAhead(car, scooter, g);
    let target = CONFIG.CAR_SPEED * (car.model === 'car_van' ? VAN_SPEED_FACTOR : 1);
    let blockedBy = null;
    let tightest = Infinity;

    if (ahead) {
      const room = ahead.dist - FOLLOW_GAP;
      const minGap = CAR_LENGTH + 2;
      if (room < 0 && ahead.other.speed < 1 && ahead.dist > minGap) {
        /* the queue is tighter than the gap we want: close up neatly instead of
           freezing with the brake off, which is what gridlocks a whole lane */
        target = Math.min(target, CREEP_SPEED);
      } else {
        target = Math.min(target, Math.max(0, room / REACT_SECONDS));
      }
      if (room < tightest) {
        tightest = room;
        blockedBy = 'car';
      }
      out.yielded += 1;
    }
    let yieldedToRider = false;
    if (scoot) {
      /* The release rule, so a yield cannot become a wall (R55, and the half
         T043a left out): a car brakes for the rider only while they are ahead
         of its *front bumper*, and only for a bounded hold. A rider level with
         the nose or behind it is not in this car's way, and a car that keeps
         its brakes on for them is the obstacle they cannot get past — the
         mutual yield that cost T043a three attempts (`T020` out of time at
         354,156). Past the hold limit the car gives way and drives off; the
         stopped rider is still never shoved, because `holdAtRider` runs
         whatever this decides. */
      const holds = scoot.ahead > CAR_LENGTH / 2;
      const room = scoot.dist - (CAR_LENGTH / 2 + CONFIG.SCOOTER_RADIUS + BUMPER_GAP);
      const want = Math.max(0, room / REACT_SECONDS);
      if (holds && want < target) {
        target = want;
        blockedBy = 'scooter';
      }
      yieldedToRider = holds;
      out.yielded += 1;
    }
    /* Waiting at the junction line: the box mutex decides, and past patience
       the car claims the box anyway rather than rotting at the line (R42). */
    const atLine = car.s >= g.len - 1e-6 && !car.corner;
    if (atLine) {
      if (!turnOptions(traffic, car.laneId).length) {
        /* The only way on is a closed district: put this driver back on an
           open lane rather than leave it parked at the line (R42). */
        retireCar(traffic, car);
        continue;
      }
      const turn = chooseTurn(traffic, car) ?? (car.waited > PATIENCE_SECONDS ? forcedTurn(traffic, car) : null);
      if (turn) {
        beginCorner(traffic, car, turn, out);
      } else {
        target = 0;
        blockedBy = blockedBy === 'car' ? 'car' : 'junction';
      }
    }

    /* --- the bounded hold (R42, R55) --------------------------------------
       Count how long this car has been braked by the rider. Past the limit it
       gives way, and the next frame's yield is skipped, so a yield cannot rot
       into a wall in front of a rider who wants to go. */
    /* --- R42: nobody waits forever ---------------------------------------- */
    if (target < 1) car.waited += step;
    else car.waited = 0;
    if (car.waited > PATIENCE_SECONDS) {
      car.stuck = Math.max(car.stuck, car.waited);
      if (blockedBy === 'scooter') {
        car.swerveOn = true;
        target = Math.max(target, CREEP_SPEED);
      } else if (blockedBy === 'car') {
        /* Only a driver waiting at a junction can find a way round: mid-lane,
           the way out is to close up and follow, not to swerve into oncoming
           traffic. The head of the queue is at the line, so it moves off. */
        const rerouted = atLine ? reroute(traffic, car) : false;
        if (!rerouted) {
          target = Math.max(target, CREEP_SPEED);
        }
      } else {
        target = Math.max(target, CREEP_SPEED);
      }
    } else if (target >= 1) {
      car.swerveOn = false;
    }

    car.blockedBy = blockedBy;
    car.speed = clamp(
      toward(car.speed, target, (target < car.speed ? CAR_BRAKE : CAR_ACCEL) * step),
      0,
      CONFIG.CAR_SPEED,
    );

    /* --- advance along the path ------------------------------------------- */
    const ds = car.speed * step;
    car.progress += ds;
    if (car.corner) {
      car.corner.d += ds;
      if (car.corner.d >= car.corner.total) {
        car.corner = null;
        car.s = 0;
        car.box = null;
        car.swerveOn = false;
      }
    } else {
      car.s = Math.min(car.s + ds, g.len);
    }

    /* pulling out to the right, and back in again, over SWERVE_SECONDS */
    const swerveRate = (SWERVE_MAX / SWERVE_SECONDS) * step;
    car.swerve = toward(car.swerve, car.swerveOn ? SWERVE_MAX : 0, swerveRate);
    place(car, traffic);

    if (car.speed < 1) {
      car.stopped += step;
      out.maxStopped = Math.max(out.maxStopped, car.stopped);
    } else {
      car.stopped = 0;
      out.moved += 1;
    }
    out.worstWait = Math.max(out.worstWait, car.waited);
  }

  /* --- no two cars ever end a frame overlapping (R40) --------------------- */
  separate(traffic);

  /* --- a stopped rider keeps their place (R41, R55) -----------------------
   *
   * Last word on where the cars are, so nothing that moved a car this frame —
   * its own step, a queue push from `separate`, a turn blend, or a `retireCar`
   * teleport onto a fresh lane — can leave a box covering someone who is
   * standing still. `stepScooter` runs next and shoves the scooter out of any
   * box that covers it, which is the bulldoze: 23 units over two seconds at
   * the game's own frame clamp. Pulling the car back along its own heading is
   * the only fix that does not move the rider. */
  if (parked) {
    for (const car of traffic.cars) out.held += holdAtRider(traffic, car, scooter);
  }

  /* --- R41: a car stops the scooter dead and costs the pizza --------------
   *
   * A car is solid, so the rider may not walk into one on its own: the contact
   * is caught while the bumpers are still within one step's travel of each
   * other (`reach`), which is the only way the frame traffic names as the hit
   * is also the frame the damage fires on. The scooter is then held
   * `CONTACT_SINK` deep in the car's collision surface, so the shared
   * `collision.resolve` that `stepScooter` runs next pushes it back out and
   * reports the contact as `motion.hit` — the card's handoff, which is what
   * T015 turns into a spoiled pizza and T014 into the flash. Leaving the
   * scooter just *outside* the box would make that resolve see a clean
   * position, report no push at all, and the rider would crawl through a parked
   * car unharmed. */
  if (scooter && scooter.motion) {
    scooter.motion.car = null;
    const radius = scooter.radius ?? CONFIG.SCOOTER_RADIUS;
    const creeping = parked && pressing;
    /* A rider who has stopped is held clear by `holdAtRider`, so only a true
       overlap is a contact for them; a rider who is driving — at speed, or
       pressing the throttle at a crawl (T043b) — is caught a step early, which
       is the only way the frame traffic names as the hit is also the frame the
       damage fires on. The early catch for a crawling rider is scaled to their
       own step, not to the top speeds, so they are stopped at the bumper and
       not two units short of it. */
    const reach = !parked
      ? CONTACT_SINK + (CONFIG.SCOOTER_MAX_SPEED + CONFIG.CAR_SPEED) * step
      : creeping
        ? CONTACT_SINK + Math.abs(scooter.speed ?? 0) * step + EPS_HOLD
        : -EPS_HOLD;
    for (const car of traffic.cars) {
      const touch = carGap(car, scooter.x, scooter.y, radius);
      if (touch.gap > reach) continue;
      /* The early catch is for a rider who rides *into* a car (R41). A rider
         whose own motion takes them away from that box is not hitting it, and
         stopping them dead there is the pin that cost T020 its shift: the car
         behind brakes for a rider ahead of its bumper, the rider is zeroed by
         the catch before it can open the `reach` it needs to drive off, and
         neither can move. Only a true overlap still counts there, and the
         next frame reports it. */
      if (touch.gap > 0 && !closingOn(scooter, touch)) continue;
      /* R41 stops whoever was driving: a rider at speed, and a rider pressing
         the throttle at a crawl (T043b — a speed-only gate let a 5 u/s rider
         walk through a car's bumper unharmed). A rider with no input is not
         hitting anything, and zeroing them every frame is the R55 trap that
         failed T020 in attempt 1: they are ground down to a ~1 u/s creep and
         never leave the box. */
      if (!parked || creeping) scooter.speed = 0;
      /* The sink is the handoff that lets `collision.resolve` report the
         contact, and it belongs to a rider who is actually moving. A rider
         held at a bumper by their own throttle is already reported by the
         resolve of the frame that put them there; sinking them again every
         frame is what grinds a rider under a car. */
      if ((!parked || creeping) && touch.gap > -CONTACT_SINK) {
        const sink = touch.gap + CONTACT_SINK;
        scooter.x -= touch.nx * sink;
        scooter.y -= touch.ny * sink;
      }
      scooter.motion.hit = true;
      scooter.motion.car = car.id;
      car.hits += 1;
      traffic.hits += 1;
      out.hits += 1;
      out.scootersStopped += 1;
      break;
    }
  }

  return out;
}

/** Start a junction turn: claim the box, extend the route, log the turn. */
function beginCorner(traffic, car, turn, out) {
  const from = traffic.geo.get(car.laneId);
  const to = traffic.geo.get(turn.id);
  const total = Math.max(CORNER_MIN, Math.hypot(to.ax - from.bx, to.ay - from.by));
  car.corner = { from: from.id, to: to.id, d: 0, total, kind: turn.kind };
  car.box = from.junction;
  car.laneId = to.id;
  car.routeIndex += 1;
  if (car.route[car.routeIndex] !== to.id) {
    car.route.length = car.routeIndex + 1;
    car.route.push(to.id);
    /* keep the plan filled so the driver still has somewhere to be going */
    const tail = planRoute(traffic, to.id, ROUTE_LEN - (car.routeIndex + 1));
    for (let i = 1; i < tail.length; i += 1) car.route.push(tail[i]);
  }
  car.turns.push({
    from: from.id,
    to: to.id,
    kind: turn.kind,
    junction: from.junction,
    at: { x: car.x, y: car.y },
    elapsed: traffic.elapsed,
  });
  traffic.turns += 1;
  if (out) out.turns += 1;
}

/**
 * A car that has lost patience at a jammed lane takes a different legal turn
 * at the next junction, which is the way round that keeps it on a route made
 * of turn-table lanes (R42). False when the junction offers no alternative.
 */
function reroute(traffic, car) {
  const options = turnOptions(traffic, car.laneId).filter((o) => o.id !== car.route[car.routeIndex + 1]);
  if (options.length < 1) return false;
  const free = options.filter((o) => junctionClear(traffic, car, o.id));
  if (!free.length) return false;
  const next = free[traffic.rng.int(free.length)];
  car.route.length = car.routeIndex + 1;
  car.route.push(next.id);
  return true;
}

/** Take a car off a closed district and put it back on an open lane. */
function retireCar(traffic, car) {
  const open = openLaneIds(traffic, null);
  if (!open.length) return;
  car.laneId = open[traffic.rng.int(open.length)];
  car.route = planRoute(traffic, car.laneId, ROUTE_LEN);
  car.routeIndex = 0;
  car.corner = null;
  car.box = null;
  car.swerve = 0;
  car.swerveOn = false;
  const g = traffic.geo.get(car.laneId);
  car.s = traffic.rng.range(0.1, 0.9) * g.len;
  car.speed = 0;
  car.waited = 0;
  place(car, traffic);
}

/**
 * Push a pair of cars apart until neither box is inside the other.
 *
 * A car is an 8x16 box that points wherever its lane points, so a circular
 * clearance would either let two nose-to-nose cars overlap or shove a car out
 * of its own lane away from the oncoming one. This is the separating-axis test
 * over the two boxes' four axes: no overlap when any axis has a gap, and when
 * they do overlap the push is along the axis of *least* penetration, which is
 * the smallest move that ends the overlap. Only ever a nudge: the forward
 * probe is what keeps them apart, this is the guarantee for the frame.
 */
function separate(traffic) {
  const cars = traffic.cars;
  const HL = CAR_LENGTH / 2;
  const HW = CAR_WIDTH / 2;
  for (let pass = 0; pass < 4; pass += 1) {
    let moved = false;
    for (let i = 0; i < cars.length; i += 1) {
      for (let j = i + 1; j < cars.length; j += 1) {
        const a = cars[i];
        const b = cars[j];
        const ux = Math.cos((a.angle * Math.PI) / 180);
        const uy = Math.sin((a.angle * Math.PI) / 180);
        const vx = Math.cos((b.angle * Math.PI) / 180);
        const vy = Math.sin((b.angle * Math.PI) / 180);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        let least = Infinity;
        let px = 0;
        let py = 0;
        for (const [ax, ay] of [
          [ux, uy],
          [-uy, ux],
          [vx, vy],
          [-vy, vx],
        ]) {
          const proj = Math.abs(dx * ax + dy * ay);
          /* how far each box reaches along this axis */
          const reach = (hx, hy) => HL * Math.abs(hx * ax + hy * ay) + HW * Math.abs(-hy * ax + hx * ay);
          const gap = reach(ux, uy) + reach(vx, vy) - proj;
          if (gap <= 0) {
            least = -1;
            break;
          }
          if (gap < least) {
            least = gap;
            const sign = dx * ax + dy * ay < 0 ? -1 : 1;
            px = ax * sign;
            py = ay * sign;
          }
        }
        if (least < 0) continue;
        const push = least / 2 + 0.02;
        a.x -= px * push;
        a.y -= py * push;
        b.x += px * push;
        b.y += py * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/** Every car's box, for a check that wants to prove nothing overlaps. */
export function carBoxes(traffic) {
  return traffic.cars.map(carRect);
}

/** The lane a car is on, as roads.js made it. */
export function laneOfCar(traffic, car) {
  return traffic.geo.get(car.laneId).lane;
}

/**
 * How far a car's position is from the nearest lane centre line, and which
 * lane: the measurement `checks/T016.traffic-lanes.mjs` holds to a lane width.
 */
export function laneDeviation(traffic, car) {
  let best = null;
  for (const lane of traffic.roads.lanes) {
    const dx = lane.bx - lane.ax;
    const dy = lane.by - lane.ay;
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((car.x - lane.ax) * dx + (car.y - lane.ay) * dy) / len2, 0, 1);
    const px = lane.ax + dx * t;
    const py = lane.ay + dy * t;
    const dist = Math.hypot(car.x - px, car.y - py);
    if (!best || dist < best.dist) best = { dist, laneId: lane.id, t };
  }
  return best;
}

/** The signed side of the road a car is on: > 0 is the right of travel. */
export function roadSide(traffic, car) {
  const g = traffic.geo.get(car.laneId);
  const dx = car.x - g.ax;
  const dy = car.y - g.ay;
  return dx * g.nx + dy * g.ny;
}

export default makeTraffic;

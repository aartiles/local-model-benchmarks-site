/**
 * src/game/orders.js — the delivery loop (R21, R25, R26, R27, R30, R31-R34).
 *
 * Orders are made at the pizzeria while the shift runs (R30) and the rider
 * carries at most `CONFIG.MAX_ORDERS` of them (R25). A hand is only filled at
 * the counter — stopped inside the forecourt `reach.pizzeriaZone` names (T042),
 * the gate `atCounter` above (R21) — so an order made while the rider is out on
 * a run waits at the counter and is picked up when they come back, with its tip
 * already fallen (R26). Each carried order has a destination door and a tip
 * that falls with the shift clock (R26), and
 * a pizza whose quality starts at 100 and is spoiled by collisions (R32) and
 * by rough ground (R33). Stopping inside the door's delivery zone hands it
 * over (R27) and pays the *time* tip scaled by that pizza's quality (R34),
 * plus T014's drift bonus when the meter is full (R37).
 *
 * Nothing here is recomputed: the destination comes from `reach.js`'s
 * deliverable doors (so every order can be delivered, R55), the zone from
 * `town.zones[].rect` through `state.zoneOf`, the hit from
 * `scooter.motion.hit` set by `stepScooter` (T013) and the ground from
 * `collision.roughAt` (T011). Decay, floors, damage and payout are config
 * values (R10).
 *
 * DOM-free: the rules checks (R78, R79, R81) import this and drive it with a
 * state, a town and a dt.
 */
import CONFIG from '../config.js';
import { addTips, zoneOf, START_QUALITY } from './state.js';
import { payDriftBonus } from './drift.js';
import { colliders, defaultWorld } from '../world/collision.js';
import { reachableDoors, inPizzeriaZone } from '../world/reach.js';
import { destinationName } from '../world/town.js';

/**
 * T030: a hand is filled at the counter — in the forecourt and stopped (R21).
 *
 * The brief's loop is *ride from the pizzeria, pick up orders, deliver them*,
 * so the counter is a place the rider has to be at: `reach.pizzeriaZone` (T042)
 * and stopped, at or under the same `DELIVERY_STOP_SPEED` a delivery needs
 * (R27). Driving through the forecourt at speed is not a pick-up, and neither
 * is standing at a door three streets away. The box is memoised per town
 * record in `reach.js`, because the frame loop asks this every frame.
 *
 * `speed` is the scooter's *signed* speed — reverse gear is real (T013's
 * `REVERSE_MAX_SPEED`) and backing off the counter is motion — so the stop test
 * reads `Math.abs`. It defaults to the position's own `speed`, so a caller that
 * passes only `pos` cannot mistake a rider at full throttle for a stopped one.
 */
export function atCounter(state, pos, { speed = pos?.speed ?? 0, town = state.town } = {}) {
  if (!pos || !town) return false;
  if (!(Math.abs(Number(speed) || 0) <= CONFIG.DELIVERY_STOP_SPEED)) return false;
  return inPizzeriaZone(town, pos.x, pos.y);
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Per-run bookkeeping that is not part of the exposed state: the spawn timer,
 * the collision edge latch and the counters the HUD and the checks read.
 * Created lazily so `newGame()` stays exactly as T012 built it.
 */
function rules(state) {
  let r = state.orderRules;
  if (!r || r.shift !== state.shift) {
    r = state.orderRules = {
      shift: state.shift,
      /* the first order is made a spawn interval into the shift, not on frame
         one: a restart must show an empty bike (R54) and the rider gets a
         moment at the pizzeria before the clock starts on an order (R30) */
      nextSpawnAt: CONFIG.ORDER_SPAWN_SECONDS,
      queue: [],
      spawned: 0,
      delivered: 0,
      failed: 0,
      hitLatch: false,
      roughSeconds: 0,
      doors: null,
      rng: null,
    };
  }
  if (!r.rng) r.rng = state.rng.fork('orders');
  return r;
}

/**
 * The doors an order may be sent to: deliverable, open, and not the counter.
 * Cached per town, so a caller that hands in another town gets that town's
 * doors rather than the first town's.
 */
function destinations(state, town, world) {
  const r = rules(state);
  if (!r.doors || r.doorsFor !== town) {
    const found = reachableDoors(town, state.gate, world ?? colliders(town));
    r.doors = found.doors.filter((door) => door.deliverable && !door.pickup);
    r.doorsFor = town;
    if (!r.doors.length) throw new Error('orders: this town has no deliverable door');
  }
  return r.doors;
}

/** The tip an order is worth `age` seconds after it was made (R26). */
export function tipAt(order, age) {
  return clamp(order.startTip - CONFIG.TIP_DECAY_PER_SECOND * Math.max(0, age), order.floor, order.startTip);
}

/**
 * The shift-log banner (R52, T049). It is the one line of prose the game
 * writes while the shift runs, and it prints in a rect barely 21 characters
 * wide (`CONFIG.BANNER_MAX_CHARS`, the narrowest `messages` panel of
 * src/ui/layout.js). So it reads as a delivery note — *where* to, and what
 * happened there — and never an internal order id, which is what the player
 * cannot act on.
 *
 * `banner` takes the candidates longest-first and returns the first that fits
 * the budget at the narrowest tier, so the line is never ellipsized by the
 * HUD's `fitText`: the payout goes first, then the verb, and the destination
 * name is the last thing standing. The final candidate is the name's unit
 * alone (`Depot 30b`), which is always short enough, so a long street costs
 * the street, not the whole line.
 */
function banner(candidates) {
  const max = CONFIG.BANNER_MAX_CHARS;
  for (const text of candidates) if (text.length <= max) return text;
  return candidates[candidates.length - 1];
}

/** The name without its street: `Depot 30b - Via Marconi` → `Depot 30b`. */
const unitOf = (name) => String(name).split(' - ')[0];

/** The line for a pizza handed over at the counter: where it is going (R21). */
export function pickupBanner(order) {
  const name = destinationName(order.doorId);
  return banner([`to ${name}`, name, unitOf(name)]);
}

/** The line for a hand-over at the door: where that was, and what it paid (R27). */
export function deliveryBanner(order, paid, bonus = 0) {
  const name = destinationName(order.doorId);
  if (bonus) {
    return banner([`${name} +${paid} +${bonus} drift`, `${name} +${paid + bonus}`, name, unitOf(name)]);
  }
  return banner([`${name} +${paid}`, name, unitOf(name)]);
}

/**
 * Make one order at the pizzeria (R30). Returns it, or null when nothing moved.
 * `town` and `rng` are used, not ignored: pass them to place the order in
 * another town or draw the door from another stream (they default to the
 * state's own town and the `fork('orders')` stream).
 */
export function spawnIfPossible(state, town = state.town, rng = null, options = {}) {
  const r = rules(state);
  const draw = rng ?? r.rng;
  const carried = state.orders;
  const list = destinations(state, town, options.world);
  const door = list[draw.int(list.length)];
  const order = {
    id: `order-${state.shift}-${r.spawned + 1}`,
    doorId: door.id,
    zoneId: door.zoneId,
    district: door.district,
    label: door.modelId,
    x: door.anchor.x,
    y: door.anchor.y,
    stand: door.stand ?? door.anchor,
    startTip: CONFIG.START_TIP,
    floor: CONFIG.TIP_FLOOR,
    tip: CONFIG.START_TIP,
    madeAt: state.shiftElapsed,
    age: 0,
    quality: START_QUALITY,
    carried: true,
  };
  r.spawned += 1;
  const atTheCounter = atCounter(state, state.scooter, { speed: state.scooter.speed, town });
  if (carried.length >= CONFIG.MAX_ORDERS || !atTheCounter) {
    /* Hands full, or the rider is not standing at the counter (R21): the order
       is still made at the pizzeria (R30), it waits at the counter, and a free
       hand picks it up in `tick` — there, and only there. A counter that is
       full loses the order, which is the pressure the shift needs. */
    if (r.queue.length >= CONFIG.ORDER_QUEUE_CAP) {
      r.failed += 1;
      return null;
    }
    order.carried = false;
    order.atCounter = true;
    r.queue.push(order);
    return order;
  }
  carried.push(order);
  (state.messages ?? (state.messages = [])).push(pickupBanner(order));
  return order;
}

/**
 * One rules step of the delivery loop: the clock, the tip decay, the quality
 * damage and the spawn timer. `deps` is `{world}`; it defaults to the seeded
 * town so a check can call `tick(state, dt)`.
 *
 * Returns `{spawned, pickedUp, collision, collisionDamage, roughDamage}` for
 * the frame. `collision` is true on the frame a contact *starts* (the same
 * edge latch the damage uses), so the frame loop can fire one R58 flash per
 * contact instead of one per frame of grinding.
 */
export function tick(state, dt, deps = {}) {
  const step = clamp(Number(dt) || 0, 0, 0.05);
  const r = rules(state);
  const world = deps.world ?? defaultWorld(state.seed);
  const out = { spawned: 0, pickedUp: 0, collision: false, collisionDamage: 0, roughDamage: 0 };

  /* --- new orders appear at the pizzeria while the shift runs (R30) ------- */
  if (state.shiftElapsed >= r.nextSpawnAt) {
    const before = r.spawned;
    spawnIfPossible(state, state.town, r.rng, { world });
    out.spawned = r.spawned - before;
    r.nextSpawnAt = state.shiftElapsed + CONFIG.ORDER_SPAWN_SECONDS;
  }

  /* --- the tip falls with time (R26) -------------------------------------- */
  for (const order of allOrders(state)) {
    order.age = state.shiftElapsed - order.madeAt;
    order.tip = tipAt(order, order.age);
  }

  /* --- a collision spoils every pizza on the bike (R32) ------------------- */
  const hit = !!state.scooter.motion?.hit;
  if (hit && !r.hitLatch) {
    r.collisionHits = (r.collisionHits ?? 0) + 1;
    out.collision = true;
    out.collisionDamage = damage(state, CONFIG.COLLISION_QUALITY_COST);
  }
  r.hitLatch = hit;

  /* --- rough ground spoils it while the scooter is on it (R33) ------------ */
  const rough = world.roughAt(state.scooter);
  if (rough && step > 0) {
    r.roughSeconds += step;
    r.roughKinds = r.roughKinds ?? {};
    r.roughKinds[rough] = (r.roughKinds[rough] ?? 0) + step;
    out.roughDamage = damage(state, CONFIG.QUALITY_LOSS_PER_SECOND * step);
  }

  /* --- a free hand picks up the next order waiting at the counter, and only
         while the rider is standing at it (R21) ---------------------------- */
  const queue = r.queue;
  const atTheCounter = atCounter(state, state.scooter, { speed: state.scooter.speed, town: state.town });
  while (atTheCounter && state.orders.length < CONFIG.MAX_ORDERS && queue.length) {
    const order = queue.shift();
    order.carried = true;
    delete order.atCounter;
    /* madeAt is *not* reset: the tip fell while it waited, which is R26. */
    state.orders.push(order);
    (state.messages ?? (state.messages = [])).push(pickupBanner(order));
    out.pickedUp += 1;
  }
  /* The HUD number (R70) is the worst pizza *actually on the bike*, recomputed
     every frame so a delivery, a spawn or a counter pickup cannot leave it
     showing a pizza that is gone. */
  state.quality = carriedQuality(state);
  return out;
}

/** Carried orders plus the ones still waiting at the pizzeria counter. */
function allOrders(state) {
  const r = rules(state);
  return state.orders.concat(r.queue);
}

/** Take `amount` off every carried pizza, and keep `state.quality` in step. */
function damage(state, amount) {
  let applied = 0;
  for (const order of state.orders) {
    const before = order.quality;
    order.quality = clamp(before - amount, 0, START_QUALITY);
    applied = Math.max(applied, before - order.quality);
  }
  state.quality = carriedQuality(state);
  return applied;
}

/** The quality the HUD shows: the worst pizza being carried, 100 when empty. */
export function carriedQuality(state) {
  if (!state.orders.length) return START_QUALITY;
  return state.orders.reduce((worst, order) => Math.min(worst, order.quality), START_QUALITY);
}

/** The carried orders, and the ones still waiting at the pizzeria (R52). */
export function counterOrders(state) {
  const r = rules(state);
  return { carried: state.orders, waiting: r.queue ?? (r.queue = []) };
}

/** Is `pos` inside this door's delivery zone? The zone is the town's own. */
export function inZone(state, doorId, pos) {
  const zone = zoneOf(state, doorId);
  if (!zone) return false;
  const rect = zone.rect;
  return pos.x >= rect.x0 && pos.x <= rect.x1 && pos.y >= rect.y0 && pos.y <= rect.y1;
}

/**
 * Hand over the pizza (R27, R34, R37).
 *
 * Delivery needs both halves of the rule: the scooter is inside the door's own
 * zone, and it has *stopped* there (`speed` at or under DELIVERY_STOP_SPEED),
 * so driving through a doorway at full speed pays nothing.
 *
 * Returns `{delivered, paid, bonus, order, timeTip, quality}`; `delivered` is
 * null when nothing was handed over.
 */
export function tryDeliver(state, pos = state.scooter, options = {}) {
  const speed = Math.abs(Number(options.speed ?? state.scooter.speed) || 0);
  if (speed > CONFIG.DELIVERY_STOP_SPEED) {
    return { delivered: null, paid: 0, bonus: 0, reason: 'still moving' };
  }
  const order = state.orders.find((carried) => inZone(state, carried.doorId, pos));
  if (!order) return { delivered: null, paid: 0, bonus: 0, reason: 'no order for this door' };

  const timeTip = order.tip;
  const quality = order.quality;
  const paid = Math.round(timeTip * (quality / START_QUALITY));
  const index = state.orders.indexOf(order);
  state.orders.splice(index, 1);
  /* The pizza that set the HUD number is off the bike now, so the number is
     the next worst one, not the delivered one (R70). */
  state.quality = carriedQuality(state);
  /* `payDriftBonus` adds its own amount to the tips and empties the meter
     (T014), so only the scaled time tip is added here (R34, R37). */
  const bonus = payDriftBonus(state);
  addTips(state, paid);
  const r = rules(state);
  r.delivered += 1;
  (state.messages ?? (state.messages = [])).push(deliveryBanner(order, paid, bonus));
  return { delivered: order.id, paid, bonus, order, timeTip, quality, tips: state.tips };
}

/** Reset the loop's bookkeeping when a shift is (re)started. */
export function resetOrders(state) {
  state.orderRules = null;
  state.orders = [];
  state.quality = START_QUALITY;
  return state;
}

export default { spawnIfPossible, tick, tryDeliver, tipAt, inZone, carriedQuality, counterOrders, atCounter };

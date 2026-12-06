// src/collision.js — hazards: cones, barriers and the road edge (R16, R17).
//
// Pure apart from `src/config.js`: it touches no DOM and no THREE, so plain
// Node can import it (the same rule that keeps road.js and timing.js testable).
// It reads the car's `(s, lateral)` position — the road's own coordinate frame —
// so a hazard placed with `road.pointAt(s, lateral)` is hit where it is drawn,
// and it never has to look at world coordinates.
//
// A *distinct collision* (R17) is one impact per hazard: the hazard is armed,
// the car comes within `radius + CAR_RADIUS_M`, the impact fires and the hazard
// disarms. It re-arms only once the car has let go of it (gap beyond the radius
// plus CONTACT_HYSTERESIS_M) *and* HAZARD_HIT_COOL_S of simulated time has
// passed. Grinding along the same cone therefore costs one penalty, while a
// second cone — or leaving the road and coming back — costs another.
import { CFG } from "./config.js";

/** Half-width of the coupe, so a cone is hit when it brushes the bodywork. */
export const CAR_RADIUS_M = 0.55;
/** A contact only counts as over once the car is this far clear again. */
export const CONTACT_HYSTERESIS_M = 0.5;
/** How much of the sideways momentum an impact takes away. */
const LATERAL_IMPACT_FACTOR = 0.4;
/** How many recent impacts stay in `events` (the debug view). */
const EVENT_HISTORY = 24;

/** The painted edge minus the margin is where the tarmac ends (R16). */
export function roadEdgeLateral(cfg = CFG) {
  return cfg.ROAD_WIDTH_M / 2 - cfg.ROAD_EDGE_MARGIN_M;
}

/** Distance between the car and a hazard in the road's own (s, lateral) frame. */
function gapTo(hazard, s, lateral) {
  return Math.hypot(hazard.s - s, hazard.lateral - lateral);
}

export class CollisionSystem {
  /**
   * @param {object} [opts]
   *   hazards {Array<{id:string,kind:string,s:number,lateral:number,radius:number}>}
   *           the list `buildStage()` publishes (T004/T005/T009)
   *   race    {RaceClock} penalties go through `addPenalty()` (T008)
   *   cfg     constants, defaults to CFG
   *   edge    {boolean} treat the road edge as a hazard (R16), default true
   */
  constructor({ hazards = [], race = null, cfg = CFG, edge = true } = {}) {
    this.cfg = cfg;
    this.race = race;
    this.hazards = (hazards || []).map((h, i) => ({
      id: h.id != null ? String(h.id) : `hazard-${i + 1}`,
      kind: h.kind || "cone",
      s: Number(h.s) || 0,
      lateral: Number(h.lateral) || 0,
      radius: Number.isFinite(h.radius) ? h.radius : cfg.CONE_RADIUS_M,
      contact: false,
      armed: true,
      lastHit: -Infinity,
      hits: 0,
    }));
    /** The road edge is one hazard that spans the whole pass (R16). */
    this.edgeEnabled = edge !== false;
    this.edge = {
      id: "road-edge",
      kind: "edge",
      s: 0,
      lateral: 0,
      radius: 0,
      contact: false,
      armed: true,
      lastHit: -Infinity,
      hits: 0,
    };
    this.edgeLateral = roadEdgeLateral(cfg);
    this.events = [];
    this.hits = 0;
    this.penalty = 0;
    this.time = 0;
  }

  /** The clock to charge penalties to (main.js builds it after the stage). */
  attach(race) {
    this.race = race || null;
    return this;
  }

  /** Back to a clean sheet: no contacts, no events, no penalties (T011/T012). */
  reset() {
    for (const h of this.hazards) {
      h.contact = false;
      h.armed = true;
      h.lastHit = -Infinity;
      h.hits = 0;
    }
    Object.assign(this.edge, { contact: false, armed: true, lastHit: -Infinity, hits: 0 });
    this.events.length = 0;
    this.hits = 0;
    this.penalty = 0;
    this.time = 0;
    return this;
  }

  /** The plain data a check aims the car at: {id, kind, s, lateral, radius}. */
  list() {
    return this.hazards.map((h) => ({
      id: h.id,
      kind: h.kind,
      s: h.s,
      lateral: h.lateral,
      radius: h.radius,
    }));
  }

  /**
   * One fixed step: test every hazard against the car and charge the penalty.
   * @param {{s:number,lateral:number,speed:number,lateralVelocity:number}} car
   * @param {number} dt seconds, always CFG.FIXED_STEP_S
   * @returns {Array<object>} the impacts that happened on this step (usually none)
   */
  step(car, dt) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (step === 0) return [];
    this.time += step;
    const cool = this.cfg.HAZARD_HIT_COOL_S;
    const now = this.time;
    const fresh = [];

    if (car) {
      const s = Number(car.s) || 0;
      const lateral = Number(car.lateral) || 0;

      for (const h of this.hazards) {
        const reach = h.radius + CAR_RADIUS_M;
        const gap = gapTo(h, s, lateral);
        if (h.contact) {
          // still touching it: no new penalty until the car lets go
          if (gap > reach + CONTACT_HYSTERESIS_M) h.contact = false;
        } else if (now - h.lastHit >= cool) {
          h.armed = true;
        }
        if (!h.contact && h.armed && gap < reach) {
          fresh.push(this.impact(h, car, s, lateral, gap));
        }
      }

      if (this.edgeEnabled) {
        const e = this.edge;
        const abs = Math.abs(lateral);
        if (e.contact) {
          if (abs < this.edgeLateral - CONTACT_HYSTERESIS_M) e.contact = false;
        } else if (now - e.lastHit >= cool) {
          e.armed = true;
        }
        if (!e.contact && e.armed && abs > this.edgeLateral) {
          fresh.push(this.impact(e, car, s, lateral, abs - this.edgeLateral));
        }
      }
    }

    if (fresh.length) this.events.push(...fresh);
    if (this.events.length > EVENT_HISTORY) this.events.splice(0, this.events.length - EVENT_HISTORY);
    return fresh;
  }

  /**
   * Apply one impact (R17): the car loses speed, most of its sideways momentum,
   * and the clock is charged COLLISION_PENALTY_S exactly once for this contact.
   */
  impact(hazard, car, s, lateral, gap) {
    const cfg = this.cfg;
    hazard.contact = true;
    hazard.armed = false;
    hazard.lastHit = this.time;
    hazard.hits += 1;
    this.hits += 1;

    const before = Number(car.speed) || 0;
    car.speed = before * cfg.HAZARD_SLOW_FACTOR;
    if (Number.isFinite(car.lateralVelocity)) {
      car.lateralVelocity *= LATERAL_IMPACT_FACTOR;
    }
    const penalty = this.race ? this.race.addPenalty(cfg.COLLISION_PENALTY_S) : this.penalty;
    this.penalty = penalty;

    return {
      id: hazard.id,
      kind: hazard.kind,
      s,
      lateral,
      radius: hazard.radius,
      gap,
      time: this.time,
      speedBefore: before,
      speedAfter: car.speed,
      slowFactor: cfg.HAZARD_SLOW_FACTOR,
      penaltySeconds: cfg.COLLISION_PENALTY_S,
      penaltyTotal: penalty,
      hits: hazard.hits,
    };
  }
}

export default CollisionSystem;

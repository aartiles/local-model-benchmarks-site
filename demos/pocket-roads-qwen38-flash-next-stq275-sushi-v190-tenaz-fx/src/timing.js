// src/timing.js — the race clock, the four checkpoints and the penalty.
//
// R13: the clock starts on the first throttle input, not at boot and not on a
// brake press. R15: four checkpoints, the last of which *is* the finish.
//
// Pure module (no DOM, no THREE): it imports only src/config.js and reads the
// road through the plain `{ s, speed }` shape a car gives it, so it runs in
// plain Node and can be unit-tested without a browser.
//
// The clock advances on the *simulation* clock only — main.js calls
// `update(dt, car, input)` from `simulate()` with CFG.FIXED_STEP_S, so a
// `__PR.test.autoRun` burst of 3.2 km is timed exactly like the same pass
// played at 60 fps.
import { CFG, medalFor } from "./config.js";

/** Clamp to [0,1] with a NaN guard, for an axis handed to us. */
function axis(v) {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/**
 * Where the checkpoint gates stand, in metres of arc length along the route.
 *
 * The first three are the splits, evenly spaced over the part of the pass the
 * player races before the line; the last one is the finish, at the end of the
 * route (R15). `road.length` is the measured centerline length, which is what
 * the car's `s` is compared against, so the finish gate can never sit past it.
 *
 * @param {{length:number}} road
 * @param {number} [count] CFG.CHECKPOINT_COUNT by default
 * @returns {number[]} increasing, the last equal to road.length
 */
export function checkpointPositions(road, count = CFG.CHECKPOINT_COUNT) {
  const total = road && Number.isFinite(road.length) ? road.length : CFG.ROUTE_LENGTH_M;
  const n = Math.max(1, Math.floor(count));
  if (n === 1) return [total];
  const gates = [];
  for (let i = 1; i <= n; i++) gates.push((total * i) / n);
  gates[n - 1] = total; // the finish is the end of the route, exactly
  return gates;
}

/**
 * Elapsed time, distance travelled, checkpoint progress and the collision
 * penalty (R13, R15, R17). One instance per run; `reset()` puts it back for a
 * replay (R19).
 */
export class RaceClock {
  /**
   * @param {object} [opts] {road, count} — the road supplies the route length
   *        the gates are placed along; without one CFG.ROUTE_LENGTH_M is used.
   */
  constructor(opts = {}) {
    const road = opts.road || null;
    this.count = Math.max(1, Math.floor(opts.count === undefined ? CFG.CHECKPOINT_COUNT : opts.count));
    this.positions = checkpointPositions(road || { length: CFG.ROUTE_LENGTH_M }, this.count);
    /** @type {{s:number, passed:boolean}[]} gates across the road, in order. */
    this.checkpoints = this.positions.map((s) => ({ s, passed: false }));
    /** Seconds of racing so far; 0 until the first throttle input (R13). */
    this.elapsed = 0;
    /** Metres the car has covered since the clock started. */
    this.distance = 0;
    /** Seconds added by hazard impacts (T009); the timed result is `total`. */
    this.penalty = 0;
    /** True once the first throttle input has started the clock. */
    this.started = false;
    /** True once the car has crossed the last gate (the finish). */
    this.finished = false;
    /** @type {{index:number,s:number,elapsed:number}[]} gates crossed, in order. */
    this.crossings = [];
    /** Called once with `result()` when the car finishes; set by main.js. */
    this.onFinish = null;
  }

  /** Gates passed so far — the "2/4" the HUD shows (R14). */
  get progress() {
    let n = 0;
    for (const c of this.checkpoints) if (c.passed) n += 1;
    return n;
  }

  /** The timed result: elapsed racing time plus the collision penalty (R17). */
  get total() {
    return this.elapsed + this.penalty;
  }

  /** Medal for the finished time (R18); bronze while the run is still going. */
  get medal() {
    return this.finished ? medalFor(this.total) : null;
  }

  /**
   * Start the clock. Idempotent: a second press does not restart the timing,
   * and nothing after the first call can stop it before the finish.
   */
  start() {
    if (this.started || this.finished) return false;
    this.started = true;
    return true;
  }

  /**
   * Add collision time (R17). Called by the hazard system once per distinct
   * collision; the penalty is part of `total`, never of `elapsed`.
   * @param {number} seconds
   */
  addPenalty(seconds = CFG.COLLISION_PENALTY_S) {
    const add = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    if (add === 0) return this.penalty;
    this.penalty += add;
    return this.penalty;
  }

  /**
   * One fixed step of the race.
   *
   * Starts the clock on the first throttle input (R13), then advances elapsed
   * time and distance with the step, then checks the gates against the car's
   * arc length. Once the car has finished the clock stops: the result is the
   * time at the crossing, even if the car rolls on past the line.
   *
   * @param {number} dt  seconds, always CFG.FIXED_STEP_S
   * @param {{s?:number,speed?:number}} [car] the car (or nothing before it loads)
   * @param {{throttle?:number}} [input] the axes this step was driven with
   * @returns {boolean} true if the race state changed on this step
   */
  update(dt, car = null, input = null) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.finished || step === 0) return false;

    const throttle = axis(input && input.throttle);
    if (!this.started && throttle > 0) this.start();
    if (!this.started) return false;

    this.elapsed += step;
    const speed = car && Number.isFinite(car.speed) ? car.speed : 0;
    this.distance += speed * step;

    const s = car && Number.isFinite(car.s) ? car.s : 0;
    return this.cross(s);
  }

  /**
   * Pass every gate the car has reached, in order, and finish on the last one.
   * @param {number} s arc length of the car, metres
   * @returns {boolean} true if a gate flipped
   */
  cross(s) {
    if (!Number.isFinite(s)) return false;
    let changed = false;
    for (let i = 0; i < this.checkpoints.length; i++) {
      const gate = this.checkpoints[i];
      if (gate.passed || s < gate.s) continue;
      gate.passed = true;
      this.crossings.push({ index: i + 1, s: gate.s, elapsed: this.elapsed });
      changed = true;
      if (i === this.checkpoints.length - 1) this.finish();
    }
    return changed;
  }

  /** Cross the line: stop the clock and hand the result to `onFinish`. */
  finish() {
    if (this.finished) return false;
    this.finished = true;
    this.started = true;
    if (typeof this.onFinish === "function") {
      try {
        this.onFinish(this.result());
      } catch {
        // a broken listener must not cost the player the run
      }
    }
    return true;
  }

  /** The finished run, in the shape the results screen and replay both want. */
  result() {
    return {
      finished: this.finished,
      elapsed: this.elapsed,
      penalty: this.penalty,
      total: this.total,
      distance: this.distance,
      progress: this.progress,
      checkpoints: this.count,
      medal: this.medal,
      splits: this.crossings.map((c) => ({ ...c })),
    };
  }

  /** Back to the start line: clock, distance, penalty, gates and crossings. */
  reset() {
    this.elapsed = 0;
    this.distance = 0;
    this.penalty = 0;
    this.started = false;
    this.finished = false;
    this.crossings = [];
    for (const c of this.checkpoints) c.passed = false;
    return this;
  }
}

export default RaceClock;

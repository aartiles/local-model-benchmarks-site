/**
 * src/game/drift.js — braking while steering at speed makes the scooter drift
 * (R35), the slide paints skid marks into the ground layer (R36), throws up
 * dust (R57), and fills a drift meter that pays a bonus on delivery (R37).
 *
 * The rule is deterministic arithmetic on the state, with no randomness at all:
 * the extra heading change is `steer * DRIFT_SLIP_RATE * grip * dt`, where
 * `grip` scales with speed. Same seed, same key input, same drift path and
 * heading (R38). The only randomness in the system is where a puff of dust
 * goes, and that comes from `makeRng(seed).fork('particles')` — a stream keyed
 * on the run seed, so even that replays identically.
 *
 * Controllability, not a spin-out: the slip term is capped at
 * `DRIFT_SLIP_MAX` rad/s and scaled by how hard the wheel is held over, so
 * holding one steer direction gives a monotone, bounded turn. Release the
 * brake and the scooter grips again.
 *
 * `stepDrift(state, dt, deps)` runs *after* `stepScooter()` in the frame: it
 * reads the speed and heading the ride just produced, adds the slip to the
 * heading for the next frame, paints the skid from where the scooter was to
 * where it now is, and emits the particles.
 *
 * DOM-free: Node checks drive it with a state and a ground layer.
 */
import CONFIG from '../config.js';
import { emit } from '../render/particles.js';
import { paintSkid } from '../render/ground.js';

/** Half-width between the two wheel tracks of the scooter, world units. */
export const TRACK_HALF = 2.2;
/** A slide shorter than this paints nothing, so a stutter does not mark the road. */
export const SKID_MIN_STEP = 0.5;
/** Frames of held brake+steer before the tail lets go — it is a slide, not a twitch. */
export const DRIFT_ENTER_FRAMES = 2;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapDeg = (deg) => ((deg % 360) + 360) % 360;

/**
 * Is the scooter drifting? R35's three conditions: the brake is held, the
 * wheel is turned over, and there is speed to lose. Read from the state, so a
 * check that holds the keys gets the same answer as the game does.
 */
export function isDrifting(state) {
  const controls = state.controls ?? {};
  const scooter = state.scooter ?? {};
  const steer = clamp(Number(controls.steer) || 0, -1, 1);
  const speed = Number(scooter.speed) || 0;
  return (
    !!controls.brake &&
    Math.abs(steer) >= CONFIG.DRIFT_STEER_MIN &&
    speed >= CONFIG.DRIFT_MIN_SPEED
  );
}

/** How much extra heading rate the slide adds, rad/s, signed by the steer. */
export function slipRate(state) {
  if (!isDrifting(state)) return 0;
  const steer = clamp(Number(state.controls.steer) || 0, -1, 1);
  const speed = Number(state.scooter.speed) || 0;
  const grip = clamp(speed / CONFIG.SCOOTER_MAX_SPEED, 0, 1);
  return clamp(steer * CONFIG.DRIFT_SLIP_RATE * grip, -CONFIG.DRIFT_SLIP_MAX, CONFIG.DRIFT_SLIP_MAX);
}

/** The two rear-wheel track ends for a pose, perpendicular to its heading. */
export function wheelTracks(pose) {
  const rad = ((pose.angle ?? 0) * Math.PI) / 180;
  const nx = -Math.sin(rad) * TRACK_HALF;
  const ny = Math.cos(rad) * TRACK_HALF;
  return [
    { x: pose.x + nx, y: pose.y + ny },
    { x: pose.x - nx, y: pose.y - ny },
  ];
}

/**
 * One drift step. `deps` is `{ground, particles}` — the persistent ground
 * layer (T011) the marks are painted into, and the particle system the dust is
 * emitted from. Both are optional so a rules check can run the drift with just
 * a state.
 *
 * Mutates `state.drift` and the scooter heading, and returns
 * `state.drift = {drifting, meter, cap, slipDeg, seconds, marks, particles,
 * bonus, total}`.
 */
export function stepDrift(state, dt, deps = {}) {
  const step = clamp(Number(dt) || 0, 0, 0.05);
  const scooter = state.scooter;
  const drift = state.drift ?? (state.drift = createDrift());
  drift.cap = CONFIG.DRIFT_METER_CAP;
  const was = drift.prev ? drift.prev : (drift.prev = { x: scooter.x, y: scooter.y, angle: scooter.angle });

  const drifting = isDrifting(state);
  drift.drifting = drifting;
  if (!drifting) {
    drift.enter = 0;
    /* the tail grips again: the recorded slip angle decays to nothing */
    drift.slipDeg = (drift.slipDeg ?? 0) * 0.6;
    if (Math.abs(drift.slipDeg) < 0.5) drift.slipDeg = 0;
    drift.prev = { x: scooter.x, y: scooter.y, angle: scooter.angle };
    return drift;
  }

  drift.enter = (drift.enter ?? 0) + 1;
  if (drift.enter < DRIFT_ENTER_FRAMES) {
    drift.prev = { x: scooter.x, y: scooter.y, angle: scooter.angle };
    return { ...drift, marks: 0, particles: 0 };
  }

  /* --- the slide: a bounded, steer-scaled extra turn (R35, R38) ----------- */
  const rate = slipRate(state);
  const extraDeg = rate * (180 / Math.PI) * step;
  const heading = wrapDeg((scooter.angle ?? 0) + extraDeg);
  /* the slip angle is what the player sees: heading leading the path, bounded
     so a held steer direction gives a monotone turn and never a spin-out */
  drift.slipDeg = clamp((drift.slipDeg ?? 0) + extraDeg, -60, 60);
  scooter.angle = heading;
  scooter.slipDeg = drift.slipDeg;
  drift.seconds = (drift.seconds ?? 0) + step;

  /* --- the meter fills toward its cap (R37) -------------------------------- */
  drift.meter = clamp((drift.meter ?? 0) + CONFIG.DRIFT_METER_PER_SECOND * step, 0, CONFIG.DRIFT_METER_CAP);
  drift.total = (drift.total ?? 0) + CONFIG.DRIFT_METER_PER_SECOND * step;

  /* --- skid marks into the ground layer, one per wheel track (R36) --------- */
  let marks = 0;
  let pixels = 0;
  const ground = deps.ground;
  const travelled = Math.hypot(scooter.x - was.x, scooter.y - was.y);
  if (ground && travelled >= SKID_MIN_STEP) {
    const from = wheelTracks(was);
    const to = wheelTracks({ x: scooter.x, y: scooter.y, angle: heading });
    for (let i = 0; i < from.length; i += 1) {
      const written = paintSkid(ground, from[i], to[i]);
      if (written > 0) marks += 1;
      pixels += written;
    }
  }
  drift.marks = (drift.marks ?? 0) + marks;
  drift.skidPixels = (drift.skidPixels ?? 0) + pixels;

  /* --- dust and skid spray thrown up by the slide (R57) -------------------- */
  let particles = 0;
  const system = deps.particles;
  if (system) {
    const behind = wrapDeg(heading + 180);
    particles += emit(system, 'skid', scooter.x, scooter.y, {
      count: 2,
      speed: 18 + Math.abs(rate) * 10,
      along: behind,
      spread: 1.2,
      up: 10,
    });
    particles += emit(system, 'dust', scooter.x, scooter.y, {
      count: 2,
      speed: 26,
      along: behind,
      spread: 1.6,
      up: 14,
    });
    drift.particles = (drift.particles ?? 0) + particles;
  }

  drift.prev = { x: scooter.x, y: scooter.y, angle: heading };
  drift.count = (drift.count ?? 0) + 1;
  return drift;
}

/** The drift fields of a fresh game (R70: the meter is part of the state). */
export function createDrift() {
  return {
    meter: 0,
    cap: CONFIG.DRIFT_METER_CAP,
    bonus: 0,
    total: 0,
    seconds: 0,
    marks: 0,
    skidPixels: 0,
    particles: 0,
    count: 0,
    enter: 0,
    drifting: false,
    slipDeg: 0,
    prev: null,
  };
}

/** Is the meter full, i.e. does the next delivery carry the bonus? (R37) */
export function driftDue(state) {
  const drift = state?.drift;
  if (!drift) return false;
  return (drift.meter ?? 0) >= CONFIG.DRIFT_METER_CAP - 1e-9;
}

/**
 * Pay the drift bonus on a delivery (R37, R80): the configured tip is added
 * and the meter is emptied, so the bonus is earned by drifting again.
 * Returns the amount paid, 0 when the meter was not full.
 */
export function payDriftBonus(state) {
  const drift = state.drift ?? (state.drift = createDrift());
  if (!driftDue(state)) return 0;
  const paid = CONFIG.DRIFT_BONUS_TIP;
  drift.meter = 0;
  drift.bonus = (drift.bonus ?? 0) + paid;
  drift.paidCount = (drift.paidCount ?? 0) + 1;
  state.tips = Math.max(0, (state.tips ?? 0) + paid);
  /* No banner line of its own (T049, R52): this runs inside `tryDeliver`, so a
     line pushed here is overwritten by the delivery note in the same frame and
     the player never reads it — and it would leave the banner naming a bonus
     instead of the destination. `deliveryBanner` prints the bonus on the
     delivery line when there is room for it. */
  return paid;
}

export default stepDrift;

/**
 * src/game/scooter.js — the ride: acceleration, braking and steering (R56),
 * with steering relative to the scooter and never to the screen (R45).
 *
 * The whole rule is `stepScooter(scooter, dt, controls, world)`: it reads the
 * scooter's own heading and speed plus what the keys asked for, and nothing
 * else. The camera angle is *not* an input here, which is what makes R45 true
 * by construction — the same seed and the same key sequence give the same world
 * path whatever the camera is doing, because the camera cannot reach this code.
 * Only the renderer subtracts the camera angle from object angles (T003), so
 * turning the view changes what you see and not where the scooter goes.
 *
 * Angles are degrees, y is south-down, world units are framebuffer pixels —
 * the same conventions as `render/stacks.js` and `world/collision.js`.
 *
 * Collision response is applied *after* integration: the position is advanced
 * by the new speed, and only then pushed out of geometry by
 * `collision.resolve()`. So the scooter never ends a frame inside a wall, and
 * the frame's travel is the travel the player asked for, shortened by whatever
 * the wall took (R55, and the second half of this card's acceptance).
 *
 * DOM-free: Node checks import this module directly.
 */
import CONFIG from '../config.js';
import { defaultWorld } from '../world/collision.js';
import { isDrifting } from './drift.js';

/** Speed (units/s) at which steering reaches full authority; below it, less. */
export const TURN_SPEED_REF = 20;
/** Reverse is a manoeuvre, not a racing line (R56 wants it slow). */
export const REVERSE_MAX_SPEED = Math.round(CONFIG.SCOOTER_MAX_SPEED * 0.3);
/** Deceleration (units/s^2) when no key is held, so the scooter settles. */
export const COAST_DRAG = 14;
/** Fraction of speed left after a wall took a bite out of the frame. */
export const HIT_SPEED_KEEP = 0.3;
/** A push-out this small is grazing, not a hit. */
export const HIT_EPS = 0.05;
/** The frame time the responsiveness bound is measured at (60 fps). */
export const MOTION_DT_MS = 16;
/** Frames of held accelerate that must reach 90% of top speed (R56). */
export const REACH_FRAMES = 120; // 2 s at 60 fps: SCOOTER_ACCEL reaches 90% by ~100
/** Frames of held accelerate that must show a real speed change (R56 latency). */
export const RESPONSE_FRAMES = 30;
/** The fraction of top speed `RESPONSE_FRAMES` must get to. */
export const RESPONSE_FRACTION = 0.25;

const clamp = (v, lo, hi) => (v < lo ? lo : hi < v ? hi : v);
const wrapDeg = (deg) => ((deg % 360) + 360) % 360;

/**
 * One physics step. `dt` is seconds (clamped to a frame, so a stalled tab
 * cannot teleport the scooter through a wall). `controls` is
 * `{throttle, steer, brake}` from `input.readInto()`, each axis -1..+1.
 * `world` is a `collision.colliders(town)` object; it defaults to the seeded
 * town so a check can call this with three arguments.
 *
 * Mutates and returns the scooter, and records what happened this frame in
 * `scooter.motion = {hit, pushed, escaped, speed, angle}` for the HUD, the
 * quality rules (T014) and the checks.
 */
export function stepScooter(scooter, dt, controls = {}, world = null) {
  const step = clamp(Number(dt) || 0, 0, 0.05);
  const throttle = clamp(Number(controls.throttle) || 0, -1, 1);
  const steer = clamp(Number(controls.steer) || 0, -1, 1);
  const brake = !!controls.brake;
  const radius = scooter.radius ?? CONFIG.SCOOTER_RADIUS;

  /* --- speed: throttle, brake, then coast (R56) --------------------------- */
  let speed = Number.isFinite(scooter.speed) ? scooter.speed : 0;
  if (brake) {
    /* The hand brake while the tail is loose is a slide, not a stop: braking
       hard with the wheel turned over at speed holds the speed up long enough
       for the drift to happen (R35). With the wheel straight it is a normal
       stop, which is what T013 measures. */
    const rate = isDrifting({ controls, scooter: { speed } }) ? CONFIG.DRIFT_BRAKE : CONFIG.SCOOTER_BRAKE;
    speed = toward(speed, 0, rate * step);
  } else if (throttle > 0) {
    speed = toward(speed, CONFIG.SCOOTER_MAX_SPEED, CONFIG.SCOOTER_ACCEL * step);
  } else if (throttle < 0) {
    /* Down/ArrowDown brakes a forward-moving scooter and reverses a stopped
       one, which is what a delivery rider actually wants at a doorway. */
    const rate = speed > 0 ? CONFIG.SCOOTER_BRAKE : CONFIG.SCOOTER_ACCEL;
    speed = toward(speed, -REVERSE_MAX_SPEED, rate * step);
  } else {
    speed = toward(speed, 0, COAST_DRAG * step);
  }
  speed = clamp(speed, -REVERSE_MAX_SPEED, CONFIG.SCOOTER_MAX_SPEED);

  /* --- heading: scooter-relative, authority scaled by speed (R45, R56) ---- */
  /* Steering turns the scooter about its own heading. There is no camera term
     anywhere in this block, so the path in world space is camera-independent.
     A stopped scooter does not spin in place; reversing swings the nose the
     other way, as it does in a real three-wheeler. */
  const authority = Math.min(1, Math.abs(speed) / TURN_SPEED_REF) * Math.sign(speed);
  const heading = wrapDeg((scooter.angle ?? 0) + steer * CONFIG.SCOOTER_TURN_RATE * authority * (180 / Math.PI) * step);

  /* --- integrate first, then resolve (R55) -------------------------------- */
  const rad = (heading * Math.PI) / 180;
  const rawX = (scooter.x ?? 0) + Math.cos(rad) * speed * step;
  const rawY = (scooter.y ?? 0) + Math.sin(rad) * speed * step;

  const out = world.resolve({ x: rawX, y: rawY }, radius);
  const pushed = out.pushed ?? 0;
  const hit = pushed > HIT_EPS;

  scooter.x = out.x;
  scooter.y = out.y;
  scooter.angle = heading;
  /* A wall takes the speed the frame could not use; the scooter is never left
     inside geometry, because the position written here is the resolved one. */
  scooter.speed = hit ? speed * (1 - HIT_SPEED_KEEP) : speed;
  scooter.braking = brake;
  scooter.motion = { hit, pushed, escaped: !!out.escaped, steps: out.steps, speed: scooter.speed, angle: heading };
  if (hit) scooter.hits = (scooter.hits ?? 0) + 1;
  return scooter;
}

/** The scooter's velocity in world units/s, for the checks and the drift rules. */
export function velocityOf(scooter) {
  const rad = ((scooter.angle ?? 0) * Math.PI) / 180;
  const speed = scooter.speed ?? 0;
  return { vx: Math.cos(rad) * speed, vy: Math.sin(rad) * speed, speed };
}

/** How far the scooter travelled since a recorded position (for drift, T014). */
export function distanceTravelled(from, to) {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/** Move `value` toward `target` by at most `amount`. */
function toward(value, target, amount) {
  if (value < target) return Math.min(target, value + amount);
  if (value > target) return Math.max(target, value - amount);
  return target;
}

export default stepScooter;

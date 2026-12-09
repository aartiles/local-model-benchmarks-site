/**
 * src/game/camera.js — the camera that follows the scooter and turns smoothly (R43).
 *
 * The camera is one object on the state (`state.camera`) with two angles:
 *
 *   `angleDeg`  where the player asked for it to be — `state.turnCamera()` moves
 *               it by CAMERA_TURN_DEG on a Q/E press, and nothing else does;
 *   `angle`     where it actually is, eased toward `angleDeg` each frame.
 *
 * The easing is what makes R43's "smoothly" true: one key press moves the view
 * by a fraction of the turn per frame instead of teleporting 15 degrees, and it
 * settles on the target within a bounded number of frames. The follow is a
 * plain copy of the scooter's position, so the scooter stays put on screen and
 * the town moves past it.
 *
 * The camera is *view only*. `stepScooter()` never reads it, so turning the
 * camera cannot change where the scooter goes (R45); the renderer is the one
 * place the camera angle is subtracted from object angles (T003).
 *
 * DOM-free, like the rest of `src/game/`.
 */
import CONFIG from '../config.js';
import { CAMERA_TURN_DEG } from './state.js';

/** Exponential approach per second toward the requested angle (R43). */
export const CAM_EASE_RATE = 9;
/** Within this many degrees of the target, snap onto it and stop. A quarter
    degree moves the view by less than a pixel, so it is never seen. */
export const CAM_SNAP_DEG = 0.25;
/** Frames in which a 15-degree turn must be settled (R43, bounded). */
export const SETTLE_FRAMES = 30;
/** Screen placement of the follow point, until the HUD owns it (T017). */
export const OFFSET_X = Math.round(CONFIG.INTERNAL_WIDTH / 2);
export const OFFSET_Y = Math.round(CONFIG.INTERNAL_HEIGHT * 0.72);

/**
 * The camera of a fresh game, from the state's starting fields. `angle` starts
 * on the target so the first frame is already where the seed says it is — a
 * camera that eased in from 0 would make the opening frame depend on frames
 * that have not happened (R69).
 */
export function createCamera(scooter, angleDeg = CONFIG.CAM_ANGLE_DEG) {
  const cam = {
    x: scooter?.x ?? 0,
    y: scooter?.y ?? 0,
    angleDeg,
    angle: angleDeg,
    zoom: 1,
  };
  return cam;
}

/** Keep the camera on the scooter (R43). Whole positions, so the view is stable. */
export function followCamera(cam, scooter) {
  cam.x = scooter.x;
  cam.y = scooter.y;
  return cam;
}

/** Ask for the next camera angle: one Q/E press (R43, via state.turnCamera). */
export function requestTurn(cam, direction, degrees = CAMERA_TURN_DEG) {
  cam.angleDeg = wrap(((cam.angleDeg ?? 0) + Math.sign(direction) * degrees));
  return cam.angleDeg;
}

/**
 * Ease the camera toward its target by `dt` seconds. Returns the degrees it
 * actually moved this frame, so a check can see the turn is spread out rather
 * than one jump, and so the frame's motion is auditable.
 */
export function stepCamera(cam, dt) {
  if (!Number.isFinite(cam.angle)) cam.angle = cam.angleDeg ?? 0;
  const target = cam.angleDeg ?? 0;
  const delta = shortestDelta(cam.angle, target);
  if (Math.abs(delta) <= CAM_SNAP_DEG) {
    const moved = delta;
    cam.angle = target;
    return moved;
  }
  const step = clamp(delta * clamp((Number(dt) || 0) * CAM_EASE_RATE, 0, 1), -CAMERA_TURN_DEG, CAMERA_TURN_DEG);
  cam.angle = wrap(cam.angle + step);
  return step;
}

/** One frame of camera: follow the scooter, then ease the turn. */
export function updateCamera(cam, scooter, dt) {
  followCamera(cam, scooter);
  return stepCamera(cam, dt);
}

/**
 * The camera object the renderer and `stacks.groundContact` take: the follow
 * point, the *eased* angle, the zoom and the screen offsets. The renderer
 * subtracts `angle` from every object angle (T003), so this is the one place
 * the view enters the picture.
 */
export function viewOf(cam, offsetX = OFFSET_X, offsetY = OFFSET_Y) {
  return {
    x: cam.x,
    y: cam.y,
    angle: Number.isFinite(cam.angle) ? cam.angle : (cam.angleDeg ?? 0),
    zoom: cam.zoom ?? 1,
    offsetX,
    offsetY,
  };
}

/** The signed shortest way round from `from` to `to`, in (-180, 180]. */
export function shortestDelta(from, to) {
  let d = (to - from) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

const clamp = (v, lo, hi) => (v < lo ? lo : hi < v ? hi : v);
const wrap = (deg) => ((deg % 360) + 360) % 360;

export default updateCamera;

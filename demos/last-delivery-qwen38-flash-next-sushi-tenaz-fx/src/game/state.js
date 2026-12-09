/**
 * src/game/state.js — the one game state object, and the only way to change it.
 *
 * DOM-free on purpose: `src/main.js` owns the canvases and the frame loop, and
 * Node checks import this module directly (R69, R70, R54). Everything the HUD,
 * the rules and the checks need is a plain data field here, so a state can be
 * compared, snapshotted and rebuilt from a seed alone.
 *
 * `newGame(seed)` builds the town through `buildTown(seed)` (T010), so the same
 * seed always gives the same town, the same doors and the same starting pose
 * (R69). Doors and delivery zones are read from `door.anchor` and
 * `town.zones[].rect` — never recomputed — because the town already did that
 * maths against the road graph.
 */
import CONFIG from '../config.js';
import { makeRng } from '../util/rng.js';
import { buildTown } from '../world/town.js';
import { createGate, DISTRICT_IDS } from '../world/roads.js';

/** Phase transitions the state machine allows (R53; the rules arrive later). */
export const TRANSITIONS = {
  title: { start: 'play' },
  play: { pause: 'pause', summary: 'summary', defeat: 'defeat', victory: 'victory' },
  pause: { resume: 'play', defeat: 'defeat' },
  summary: { start: 'play', defeat: 'defeat', victory: 'victory' },
  defeat: { retry: 'play' },
  victory: { retry: 'play' },
};

/** Phases that are a run in progress: restarting one goes straight back to play. */
export const RUNNING_PHASES = ['play', 'pause', 'summary', 'defeat', 'victory'];

/** Time of day a fresh shift starts at: 0 = dawn, 1 = nightfall (R22). */
export const START_TIME_OF_DAY = 0.3;
/** Quality a fresh shift starts with (R31). */
export const START_QUALITY = 100;
/** Degrees one Q/E camera key press turns the camera (R3, R45). */
export const CAMERA_TURN_DEG = 15;

/** The data fields a state carries; `snapshot()` copies exactly these. */
export const DATA_KEYS = [
  'seed',
  'inputSeed',
  'shift',
  'phase',
  'frames',
  'elapsedMs',
  'shiftElapsed',
  'timeOfDay',
  'tips',
  'quality',
  'orders',
  'drift',
  'scooter',
  'camera',
  'controls',
  'unlocks',
  'muted',
  'messages',
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (deg) => ((deg % 360) + 360) % 360;

/**
 * Build a whole game from a seed: town, gate, scooter at the pizzeria spawn,
 * shift 1, no tips, no orders (R69, R70). `shift` is 1-based and only ever set
 * by the progression rules; a fresh game is always shift 1.
 */
export function newGame(seed = CONFIG.SEED, shift = 1) {
  const town = buildTown(seed);
  const spawn = town.spawn;
  return {
    seed,
    inputSeed: seed,
    shift,
    phase: 'title',
    frames: 0,
    elapsedMs: 0,
    shiftElapsed: 0,
    timeOfDay: START_TIME_OF_DAY,
    tips: 0,
    quality: START_QUALITY,
    orders: [],
    drift: { meter: 0, bonus: 0 },
    scooter: {
      x: spawn.x,
      y: spawn.y,
      angle: spawn.angle,
      speed: 0,
      braking: false,
      model: 'scooter',
    },
    camera: { x: spawn.x, y: spawn.y, angleDeg: CONFIG.CAM_ANGLE_DEG },
    /* what the keys asked for this frame; the scooter rules (T013) consume it */
    controls: { throttle: 0, steer: 0, brake: false },
    unlocks: { districts: ['centre'], shiftTarget: CONFIG.DRIFT_TARGET_TIPS[0] },
    muted: false,
    messages: [],
    town,
    gate: createGate(['centre']),
    rng: makeRng(seed).fork('game'),
  };
}

/**
 * A JSON-safe copy of everything that makes this game what it is, town
 * included. Two games from the same seed snapshot identically (R69), and a
 * restart snapshots identically to a fresh game (R54).
 */
export function snapshot(state) {
  const out = {};
  for (const key of DATA_KEYS) out[key] = state[key];
  const town = state.town;
  out.town = {
    seed: town.seed,
    spawn: town.spawn,
    instances: town.instances,
    doors: town.doors,
    zones: town.zones,
    regions: town.regions,
    districtBounds: town.districtBounds,
  };
  out.gate = state.gate.open();
  return JSON.parse(JSON.stringify(out));
}

/** Move the phase machine along an allowed transition; returns the phase (R53). */
export function setPhase(state, event) {
  const next = TRANSITIONS[state.phase] && TRANSITIONS[state.phase][event];
  if (!next) return state.phase;
  state.phase = next;
  return next;
}

/** Run the shift clock: elapsed seconds advance the time of day (R22). */
export function advanceShift(state, seconds) {
  state.shiftElapsed += seconds;
  const span = CONFIG.SHIFT_SECONDS;
  state.timeOfDay = clamp(START_TIME_OF_DAY + (1 - START_TIME_OF_DAY) * (state.shiftElapsed / span), 0, 1);
  return state.timeOfDay;
}

/** Start shift `n` of the same seed: the clock and the tips-per-shift reset. */
export function beginShift(state, n = state.shift + 1) {
  state.shift = Math.max(1, Math.trunc(n));
  state.shiftElapsed = 0;
  state.timeOfDay = START_TIME_OF_DAY;
  state.orders = [];
  state.drift.meter = 0;
  state.unlocks.shiftTarget = CONFIG.DRIFT_TARGET_TIPS[Math.min(state.shift, CONFIG.DRIFT_TARGET_TIPS.length) - 1];
  return state.shift;
}

/** Pay or lose tips; the total never goes below zero. */
export function addTips(state, amount) {
  const n = Number(amount);
  state.tips = Math.max(0, state.tips + (Number.isFinite(n) ? n : 0));
  return state.tips;
}

/** Open a district for the rest of this game (R48). */
export function unlockDistrict(state, district) {
  if (!DISTRICT_IDS.includes(district)) throw new Error(`state: unknown district "${district}"`);
  if (!state.unlocks.districts.includes(district)) state.unlocks.districts.push(district);
  state.gate.unlock(district);
  return state.unlocks.districts;
}

/** Turn the fixed camera by one key press (R3); steering stays scooter-relative. */
export function turnCamera(state, direction) {
  state.camera.angleDeg = wrapAngle(state.camera.angleDeg + Math.sign(direction) * CAMERA_TURN_DEG);
  return state.camera.angleDeg;
}

export function doorById(state, doorId) {
  return state.town.doors.find((door) => door.id === doorId) ?? null;
}

/** The delivery zone of a door, straight from the town — never recomputed. */
export function zoneOf(state, doorId) {
  return state.town.zones.find((zone) => zone.id === `zone-${doorId}`) ?? null;
}

/**
 * Restart: the whole game back to a fresh one from the same seed (R54) —
 * districts locked back to the centre, tips zero, shift 1, orders cleared, the
 * scooter and camera back at the pizzeria. The phase carries over when a run
 * was in progress, so pressing `R` mid-shift starts the fresh game at once.
 */
export function restart(state, options = {}) {
  const fresh = newGame(state?.seed ?? CONFIG.SEED, 1);
  const keep = options.phase ?? (RUNNING_PHASES.includes(state?.phase) ? 'play' : fresh.phase);
  fresh.phase = keep;
  return fresh;
}

export default newGame;

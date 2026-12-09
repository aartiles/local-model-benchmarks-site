/**
 * src/game/shift.js — one shift, start to finish (R22, R23, R24, R48, R49, R50).
 *
 * This *extends*, it does not replace, the clock that already lives in
 * `src/game/state.js`: `beginShift()` and `advanceShift()` there own
 * `shiftElapsed` and `timeOfDay` (0.3 → 1 over `CONFIG.SHIFT_SECONDS`), and
 * nothing here writes `timeOfDay`. What is added is the shift's own books —
 * the tips it started with, the pickup/delivery/collision events it produced
 * and the summary `src/ui/screens.js` (T019) displays when it ends — plus the
 * lighting question the renderer asks every frame.
 *
 * Nightfall is the clock running out, which is also when the shift is scored:
 * `stepShift()` reports it, `main.js` calls `endShift()` on that frame, and
 * `endShift()` asks `progression.js` what the target was worth (R48, R49, R50).
 *
 * DOM-free: the rules check (R82) drives a state through this module and
 * `state.js` alone.
 */
import CONFIG from '../config.js';
import { DUSK_AT, NIGHT_AT, paletteIdFor } from '../render/palette.js';
import { resetOrders } from './orders.js';
import {
  districtForShift,
  earnedTips,
  evaluateShift,
  isNightfall,
  openNextDistrict,
  shiftSeconds,
  targetFor,
} from './progression.js';
import { addTips, advanceShift, beginShift as beginClock, setPhase, START_TIME_OF_DAY } from './state.js';

/** Events kept per shift; the list is capped so a long run cannot grow it. */
export const SHIFT_EVENT_CAP = 120;

/** The time of day the lamps and headlights come on (R24) — palette.js's dusk. */
export const LIGHTS_ON_AT = DUSK_AT;

/** Are the lamps and headlights on at this time of day? (R24) */
export function lightsOn(timeOfDay) {
  return (timeOfDay ?? 0) >= DUSK_AT;
}

/** The palette a frame at this time of day draws with (R17, R23). */
export function paletteIdAt(timeOfDay) {
  return paletteIdFor(timeOfDay ?? 0);
}

/** The lighting stage of a shift: afternoon → dusk → night (R23). */
export function stageAt(timeOfDay) {
  return paletteIdAt(timeOfDay);
}

/** The shift's own books: what it started with, so the target is per shift. */
export function shiftStart(state) {
  return {
    tips: state.shiftStartTips ?? state.tips ?? 0,
    bonus: state.drift?.bonus ?? 0,
    at: state.shiftElapsed ?? 0,
  };
}

/**
 * Start shift `n` of this game: the clock is reset by `state.js`, the order
 * loop's bookkeeping by `orders.js`, and the shift's own books are opened here.
 * Returns the shift number.
 */
export function beginShift(state, n = state.shift) {
  const shift = Math.max(1, Math.trunc(n));
  beginClock(state, shift);
  resetOrders(state);
  state.shiftStartTips = state.tips ?? 0;
  state.shiftStartBonus = state.drift?.bonus ?? 0;
  state.shiftEvents = [];
  state.shiftSummary = null;
  /* progression.js is the owner of the target the HUD shows (R48). */
  state.unlocks.shiftTarget = targetFor(shift);
  return state.shift;
}

/**
 * One frame of the shift clock. Returns `{nightfall, timeOfDay, secondsLeft}`;
 * `nightfall` is the frame the caller ends the shift on (R22).
 */
export function stepShift(state, dtSeconds) {
  const timeOfDay = advanceShift(state, dtSeconds);
  return {
    timeOfDay,
    nightfall: isNightfall(state),
    secondsLeft: Math.max(0, shiftSeconds() - state.shiftElapsed),
  };
}

/** Keep one event for the shift, capped, so the summary can count them. */
export function recordEvent(state, kind, detail = {}) {
  const events = state.shiftEvents ?? (state.shiftEvents = []);
  const event = { kind, at: state.shiftElapsed ?? 0, ...detail };
  events.push(event);
  if (events.length > SHIFT_EVENT_CAP) events.shift();
  return event;
}

/**
 * Fold one `orders.tick()` result and one `tryDeliver()` result into the
 * shift's books. Called every play frame by `main.js`.
 */
export function collectShift(state, step = null, drop = null) {
  if (step) {
    if (step.spawned) recordEvent(state, 'spawned', { count: step.spawned });
    if (step.pickedUp) recordEvent(state, 'pickedUp', { count: step.pickedUp });
    if (step.collision) recordEvent(state, 'collision', { damage: step.collisionDamage ?? 0 });
    if (step.roughDamage) recordEvent(state, 'rough', { damage: step.roughDamage });
  }
  if (drop && drop.delivered) {
    recordEvent(state, 'delivered', { order: drop.delivered, paid: drop.paid, bonus: drop.bonus ?? 0 });
  }
  return state.shiftEvents ?? [];
}

/** The end-of-shift summary the screens show (R52, R86). */
export function shiftSummary(state, result = evaluateShift(state)) {
  const rules = state.orderRules ?? {};
  const start = shiftStart(state);
  return {
    shift: result.shift,
    district: result.district,
    target: result.target,
    earned: result.earned,
    tips: result.tips,
    totalTips: state.tips ?? 0,
    met: result.met,
    outcome: result.outcome,
    opened: result.opened,
    seconds: state.shiftElapsed ?? 0,
    timeOfDay: state.timeOfDay ?? START_TIME_OF_DAY,
    stage: stageAt(state.timeOfDay),
    quality: state.quality ?? 100,
    delivered: rules.delivered ?? 0,
    spawned: rules.spawned ?? 0,
    failed: rules.failed ?? 0,
    collisions: rules.collisionHits ?? 0,
    roughSeconds: rules.roughSeconds ?? 0,
    driftBonus: (state.drift?.bonus ?? 0) - (state.shiftStartBonus ?? 0),
    driftMeter: state.drift?.meter ?? 0,
    startTips: start.tips,
    nextShift: result.outcome === 'defeat' ? result.shift : result.shift + 1,
    retryShift: result.outcome === 'defeat' ? result.shift : null,
    events: (state.shiftEvents ?? []).slice(),
  };
}

/**
 * Nightfall: score the shift and move the phase machine (R48, R49, R50).
 * Meeting the target opens the next district *for the next shift* and ends the
 * shift on the summary screen; meeting it on the last shift is a victory;
 * missing it is a defeat, which the player retries. Returns the summary.
 */
export function endShift(state) {
  const result = evaluateShift(state);
  if (result.outcome === 'advance') openNextDistrict(state, result);
  const event = result.outcome === 'victory' ? 'victory' : result.outcome === 'defeat' ? 'defeat' : 'summary';
  setPhase(state, event);
  const summary = shiftSummary(state, result);
  state.shiftSummary = summary;
  recordEvent(state, result.outcome, { earned: summary.earned, target: summary.target });
  return summary;
}

/**
 * The next shift of the same game, after a met target (R48): the district the
 * last shift opened is already in the gate, so the shift plays in it.
 */
export function startNextShift(state) {
  const shift = beginShift(state, (state.shift ?? 1) + 1);
  setPhase(state, 'start');
  return shift;
}

/**
 * Retry the shift that was lost (R50): the shift's own takings are taken back,
 * so the attempt starts where it did, and the clock restarts at late afternoon.
 * Districts already opened stay open — the retry is of the shift, not a reset
 * of the game (that is `state.js`'s `restart()`, R54).
 */
export function retryShift(state) {
  const shift = Math.max(1, Math.trunc(state.shift ?? 1));
  addTips(state, -earnedTips(state));
  beginShift(state, shift);
  setPhase(state, 'retry');
  return state.shift;
}

/** The shift's clock as the HUD wants it: seconds left, and the stage (R52). */
export function shiftClock(state) {
  const left = Math.max(0, shiftSeconds() - (state.shiftElapsed ?? 0));
  return {
    shift: state.shift ?? 1,
    district: districtForShift(state.shift ?? 1),
    elapsed: state.shiftElapsed ?? 0,
    secondsLeft: left,
    timeOfDay: state.timeOfDay ?? START_TIME_OF_DAY,
    stage: stageAt(state.timeOfDay),
    lightsOn: lightsOn(state.timeOfDay),
    nightfall: isNightfall(state),
    target: targetFor(state.shift ?? 1),
    earned: earnedTips(state),
  };
}

export const SHIFT_SECONDS = CONFIG.SHIFT_SECONDS;
export const NIGHT_AT_SECONDS = NIGHT_AT;

export default {
  beginShift,
  stepShift,
  collectShift,
  endShift,
  startNextShift,
  retryShift,
  shiftSummary,
  shiftClock,
  recordEvent,
  lightsOn,
  paletteIdAt,
  stageAt,
  LIGHTS_ON_AT,
  SHIFT_SECONDS,
};

/**
 * src/game/progression.js — the stakes of a shift (R22, R47, R48, R49, R50).
 *
 * Pure rules, no clock-writing and no rendering: the shift's tip target, which
 * district a shift is played in, what meeting the target opens, and how the
 * third shift ends the game. `src/game/shift.js` runs the clock and applies
 * what is decided here; `src/game/state.js` owns the state fields.
 *
 * The targets are `CONFIG.DRIFT_TARGET_TIPS` (R10) and are measured against the
 * tips *earned during that shift*, which is what "a shift's tip target" means:
 * `state.tips` is the running total for the whole game, so the shift's own
 * takings are `state.tips - state.shiftStartTips` (shift.js records the
 * starting total).
 *
 * Unlocking goes through `state.unlockDistrict`, which moves the district gate
 * too (R48), so a locked district keeps its doors off the route graph and can
 * never be ordered to (R55).
 */
import CONFIG from '../config.js';
import { DISTRICT_ORDER } from '../world/roads.js';
import { unlockDistrict } from './state.js';

/** Shifts in a game: meeting the target of the last one is the win (R49). */
export const SHIFTS_TO_WIN = CONFIG.SHIFTS_TO_WIN;

/** Seconds of play a shift lasts: 3 to 4 minutes, ending at nightfall (R22). */
export function shiftSeconds() {
  return CONFIG.SHIFT_SECONDS;
}

/** The districts, in the order they open (R47, R48). */
export const DISTRICTS = DISTRICT_ORDER;

/** The target a shift must reach to open the next district (R48). */
export function targetFor(shift) {
  const list = CONFIG.DRIFT_TARGET_TIPS;
  const index = Math.min(Math.max(1, Math.trunc(shift || 1)), list.length) - 1;
  return list[index];
}

/** The district a shift is played in: shift 1 the centre, then each new one (R47). */
export function districtForShift(shift) {
  const index = Math.min(Math.max(1, Math.trunc(shift || 1)), DISTRICT_ORDER.length) - 1;
  return DISTRICT_ORDER[index];
}

/**
 * The districts open at the start of a shift: shift 1 the centre alone (R47),
 * and every district a previous shift earned. Derived from the shift number so
 * a fresh game and a replayed one agree; the gate itself is only ever widened
 * by `openNextDistrict`, which is what makes meeting the target the cause (R48).
 */
export function districtsForShift(shift) {
  const n = Math.min(Math.max(1, Math.trunc(shift || 1)), DISTRICT_ORDER.length);
  return DISTRICT_ORDER.slice(0, n);
}

/** The district meeting this shift's target opens, or null on the last shift. */
export function nextDistrictFor(shift) {
  return DISTRICT_ORDER[Math.trunc(shift || 1)] ?? null;
}

/** Tips earned during the current shift (R48). */
export function earnedTips(state) {
  return Math.max(0, (state?.tips ?? 0) - (state?.shiftStartTips ?? 0));
}

/** Has this shift reached its own target? (R48, R49) */
export function targetMet(state) {
  return earnedTips(state) >= targetFor(state?.shift ?? 1);
}

/** Is it nightfall, i.e. has the shift's clock run out? (R22) */
export function isNightfall(state) {
  if (!state) return false;
  return state.timeOfDay >= 1 || state.shiftElapsed >= shiftSeconds();
}

/**
 * How a shift ends (R48, R49, R50):
 *   - target met on the last shift  -> 'victory'
 *   - target met, more shifts left  -> 'advance', and `opened` names the
 *     district that opens for the next shift
 *   - target missed                 -> 'defeat', the player retries this shift
 */
export function evaluateShift(state) {
  const shift = Math.max(1, Math.trunc(state?.shift ?? 1));
  const target = targetFor(shift);
  const earned = earnedTips(state);
  const met = earned >= target;
  const last = shift >= SHIFTS_TO_WIN;
  const outcome = met ? (last ? 'victory' : 'advance') : 'defeat';
  return {
    shift,
    district: districtForShift(shift),
    target,
    earned,
    tips: state?.tips ?? 0,
    met,
    outcome,
    opened: outcome === 'advance' ? nextDistrictFor(shift) : null,
    seconds: state?.shiftElapsed ?? 0,
    timeOfDay: state?.timeOfDay ?? 0,
  };
}

/**
 * Open the district a met shift earned, for the next shift (R48). Through
 * `state.unlockDistrict`, so the gate moves with the record: a district that is
 * not open has no doors on the route graph and no order can be sent to it.
 */
export function openNextDistrict(state, result = evaluateShift(state)) {
  if (!result.opened) return null;
  unlockDistrict(state, result.opened);
  return state.unlocks.districts.slice();
}

/** Is this district open to the player right now? (R47, R48) */
export function districtIsOpen(state, district) {
  return !!state?.gate?.isOpen(district);
}

export default {
  SHIFTS_TO_WIN,
  DISTRICTS,
  shiftSeconds,
  targetFor,
  districtForShift,
  districtsForShift,
  nextDistrictFor,
  earnedTips,
  targetMet,
  isNightfall,
  evaluateShift,
  openNextDistrict,
  districtIsOpen,
};

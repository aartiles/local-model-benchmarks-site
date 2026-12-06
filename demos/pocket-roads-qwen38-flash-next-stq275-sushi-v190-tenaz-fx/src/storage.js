// src/storage.js — the persistence layer (R23).
//
// Every value the game keeps between reloads goes through here, under one
// `pr.` namespace so a page hosted beside another app cannot collide:
//
//   pr.calibration     {x, y} normalized inside CFG.PLAY_AREA (T013)
//   pr.sound           {muted: boolean}          (the mute toggle, T016)
//   pr.mode            "physical" | "virtual"    (the mode control, T015)
//   pr.best.physical   {time, medal}             (personal bests, T017)
//   pr.best.virtual    {time, medal}             (R23: bests are per mode)
//
// The contract is `load(key, fallback)` / `save(key, value)`: JSON in, JSON
// out, and *never* an exception. localStorage is absent in a private tab,
// throws when it is full, and throws outright on a `file://` origin in some
// browsers, so every access is guarded and a failure degrades to the
// fallback / `false` instead of breaking boot.
//
// No DOM, no THREE: this file imports nothing, so a check (or a future Node
// tool) can import it directly and hand it a fake backend.

/** The namespace every key of this game lives under. */
export const NAMESPACE = "pr";

/** The keys the game owns. Cards use these constants, never a literal. */
export const KEYS = Object.freeze({
  calibration: `${NAMESPACE}.calibration`,
  sound: `${NAMESPACE}.sound`,
  mode: `${NAMESPACE}.mode`,
  bestPhysical: `${NAMESPACE}.best.physical`,
  bestVirtual: `${NAMESPACE}.best.virtual`,
});

/** The personal-best key for a mode (R23: physical and virtual are separate). */
export function bestKey(mode) {
  return mode === "physical" ? KEYS.bestPhysical : KEYS.bestVirtual;
}

/** The two modes a personal best can be recorded for (R23). */
export const BEST_MODES = Object.freeze(["physical", "virtual"]);

/** The mode a best belongs to: anything that is not physical is virtual. */
export function bestMode(mode) {
  return mode === "physical" ? "physical" : "virtual";
}

/**
 * True when a stored value is a usable best: an object with a positive,
 * finite `time` in seconds. `medal` is carried along when it is there.
 */
export function isBest(value) {
  return !!value && typeof value === "object" && Number.isFinite(value.time) && value.time > 0;
}

/**
 * A best in the shape the store keeps — `{time, medal}`, and nothing else.
 * A finished run (`raceResult()`) is accepted as is: only these two fields
 * are persisted, so the stored value stays small and stable across builds.
 * @returns {{time:number,medal:string|null}|null}
 */
export function normalizeBest(value) {
  if (!isBest(value)) return null;
  return { time: value.time, medal: typeof value.medal === "string" && value.medal ? value.medal : null };
}

/** One mode's stored best, or null when there is none (or the value is junk). */
export function loadBest(mode) {
  return normalizeBest(load(bestKey(mode), null));
}

/** Both bests, keyed by mode: `{physical, virtual}`, each one or null. */
export function loadBests() {
  const out = {};
  for (const mode of BEST_MODES) out[mode] = loadBest(mode);
  return out;
}

/**
 * Offer a finished run to the store (R23). The best of a mode is replaced only
 * by a *faster* time for that same mode, so a slower run changes nothing and
 * the two keys never cross over.
 *
 * @param {string} mode "physical" | "virtual" (anything else counts as virtual)
 * @param {object} result a finished run: `{time, medal}` (extra fields ignored)
 * @returns {{best: object|null, record: boolean, stored: boolean}} the best now
 *   in force for that mode, whether this run beat it, and whether the write
 *   reached the store (false when localStorage is unavailable)
 */
export function recordBest(mode, result) {
  const key = bestKey(mode);
  const current = loadBest(mode);
  const candidate = normalizeBest(result);
  if (!candidate) return { best: current, record: false, stored: false };
  if (current && current.time <= candidate.time) return { best: current, record: false, stored: false };
  return { best: candidate, record: true, stored: save(key, candidate) };
}

/**
 * The backing store, or null when there is none. Resolved per call so a fake
 * can be installed by a test and so a store that appears late still works.
 * @returns {Storage|null}
 */
export function backend() {
  try {
    const ls = globalThis.localStorage;
    if (!ls || typeof ls.getItem !== "function" || typeof ls.setItem !== "function") return null;
    return ls;
  } catch {
    return null; // a denied storage access throws on the getter itself
  }
}

/**
 * Read one key.
 * @param {string} key a KEYS value
 * @param {*} [fallback] what to return when the key is absent, unparseable or
 *   the store is unavailable (default null)
 */
export function load(key, fallback = null) {
  const store = backend();
  if (!store) return fallback;
  let raw;
  try {
    raw = store.getItem(key);
  } catch {
    return fallback;
  }
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback; // a value written by an older build, or garbage
  }
}

/**
 * Write one key. Values are JSON-encoded, so only JSON-safe data is stored.
 * @returns {boolean} true when the value is in the store
 */
export function save(key, value) {
  const store = backend();
  if (!store) return false;
  let raw;
  try {
    raw = JSON.stringify(value);
  } catch {
    return false; // a cycle or a function: nothing sensible to persist
  }
  if (raw === undefined) return false;
  try {
    store.setItem(key, raw);
    return true;
  } catch {
    return false; // quota exceeded, or storage disabled
  }
}

/** Drop one key (a reset-to-defaults control). @returns {boolean} */
export function remove(key) {
  const store = backend();
  if (!store || typeof store.removeItem !== "function") return false;
  try {
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** True when a store is reachable at all. */
export function available() {
  return backend() !== null;
}

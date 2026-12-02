// localStorage wrapper for calibration, mute and per-mode personal bests (R29).
//
// Storage can be unavailable (private browsing, disabled cookies, quota errors),
// so every read and write falls back to an in-memory copy. The fallback only
// lasts for the page session; when localStorage works the values survive a
// reload as R29 requires.

import { MODES, STORAGE_KEYS } from './config.js';

const memory = new Map();

function readRaw(key) {
  try {
    if (typeof localStorage !== 'undefined') {
      const value = localStorage.getItem(key);
      if (value !== null) return value;
    }
  } catch (_) {
    /* localStorage is unavailable; use the in-memory copy */
  }
  return memory.has(key) ? memory.get(key) : null;
}

function writeRaw(key, value) {
  memory.set(key, value);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch (_) {
    /* keep the in-memory copy so the current session still works */
  }
}

function parse(raw, fallback) {
  if (raw === null || raw === undefined) return fallback;
  try {
    const value = JSON.parse(raw);
    return value === null ? fallback : value;
  } catch (_) {
    return fallback;
  }
}

function isMode(mode) {
  return mode === MODES.physical || mode === MODES.virtual;
}

function readBests() {
  const value = parse(readRaw(STORAGE_KEYS.bests), {});
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

// R29: calibration, mute and the per-mode bests in one snapshot.
export function loadSettings() {
  const settings = parse(readRaw(STORAGE_KEYS.settings), {}) || {};
  return {
    mute: !!settings.mute,
    calibration: parse(readRaw(STORAGE_KEYS.calibration), null),
    bests: readBests(),
  };
}

// Persist only the fields the caller supplies, so saving mute does not clear
// calibration or bests. Returns the merged snapshot.
export function saveSettings(settings = {}) {
  if (!settings || typeof settings !== 'object') return loadSettings();
  if ('mute' in settings) {
    writeRaw(STORAGE_KEYS.settings, JSON.stringify({ mute: !!settings.mute }));
  }
  if ('calibration' in settings) {
    writeRaw(STORAGE_KEYS.calibration, JSON.stringify(settings.calibration));
  }
  if ('bests' in settings) {
    writeRaw(STORAGE_KEYS.bests, JSON.stringify(settings.bests || {}));
  }
  return loadSettings();
}

export function getBest(mode) {
  if (!isMode(mode)) return null;
  const best = readBests()[mode];
  return Number.isFinite(best) && best >= 0 ? best : null;
}

// Keep the fastest time per mode; a slower run never replaces it. Returns the
// best time now stored for that mode (null when the input is unusable).
export function recordBest(mode, seconds) {
  if (!isMode(mode) || !Number.isFinite(seconds) || seconds < 0) return getBest(mode);
  const bests = readBests();
  const current = Number.isFinite(bests[mode]) ? bests[mode] : null;
  if (current === null || seconds < current) {
    bests[mode] = seconds;
    writeRaw(STORAGE_KEYS.bests, JSON.stringify(bests));
    return seconds;
  }
  return current;
}

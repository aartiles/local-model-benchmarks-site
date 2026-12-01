// localStorage persistence for calibration, sound setting and the separate
// physical/virtual personal bests. Every access is guarded so a browser with
// storage disabled (private mode) still runs with in-memory defaults.
import { STORAGE_KEYS } from './config.js';

function storageAvailable() {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

function readJSON(key) {
  if (!storageAvailable()) return null;
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw === '') return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJSON(key, value) {
  if (!storageAvailable()) return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeKey(key) {
  if (!storageAvailable()) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable; nothing to remove.
  }
}

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.min(Math.max(number, 0), 1);
}

function readCalibration() {
  const parsed = readJSON(STORAGE_KEYS.calibration);
  if (!parsed || typeof parsed !== 'object') return null;
  const x = clamp01(parsed.x);
  const y = clamp01(parsed.y);
  if (x === null || y === null) return null;
  return { x, y };
}

function readMuted() {
  const parsed = readJSON(STORAGE_KEYS.muted);
  if (typeof parsed === 'boolean') return parsed;
  if (parsed === 'true') return true;
  if (parsed === 'false') return false;
  return false;
}

function bestKey(mode) {
  if (mode === 'physical') return STORAGE_KEYS.bestPhysical;
  if (mode === 'virtual') return STORAGE_KEYS.bestVirtual;
  return null;
}

export function loadSettings() {
  return {
    calibration: readCalibration(),
    muted: readMuted(),
  };
}

export function saveSettings(patch = {}) {
  const source = patch || {};
  if (Object.prototype.hasOwnProperty.call(source, 'calibration')) {
    if (source.calibration == null) {
      removeKey(STORAGE_KEYS.calibration);
    } else {
      const x = clamp01(source.calibration.x);
      const y = clamp01(source.calibration.y);
      if (x !== null && y !== null) writeJSON(STORAGE_KEYS.calibration, { x, y });
    }
  }
  if (Object.prototype.hasOwnProperty.call(source, 'muted')) {
    writeJSON(STORAGE_KEYS.muted, !!source.muted);
  }
  return loadSettings();
}

export function loadBest(mode) {
  const key = bestKey(mode);
  if (!key) return null;
  const parsed = readJSON(key);
  const seconds = typeof parsed === 'number' ? parsed : Number(parsed);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return seconds;
}

export function saveBest(mode, seconds) {
  const key = bestKey(mode);
  const value = Number(seconds);
  if (!key || !Number.isFinite(value) || value < 0) return loadBest(mode);
  writeJSON(key, value);
  return value;
}

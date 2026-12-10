// js/storage.js — localStorage persistence helpers (calibration, sound preference).
// Personal bests (separate per mode) live in js/storage.js as well, used by T009.
import { STORAGE_KEYS } from './config.js';

export function loadCalibration() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.calibration);
    if (!raw) return null;
    const a = JSON.parse(raw);
    if (a && typeof a.x === 'number' && typeof a.y === 'number' &&
        a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1) return { x: a.x, y: a.y };
    return null;
  } catch { return null; }
}

export function saveCalibration(anchor) {
  try { localStorage.setItem(STORAGE_KEYS.calibration, JSON.stringify({ x: anchor.x, y: anchor.y })); } catch {}
}

export function clearCalibration() {
  try { localStorage.removeItem(STORAGE_KEYS.calibration); } catch {}
}

export function loadSoundMuted() {
  try { return localStorage.getItem(STORAGE_KEYS.sound) === '1'; } catch { return false; }
}

export function saveSoundMuted(muted) {
  try { localStorage.setItem(STORAGE_KEYS.sound, muted ? '1' : '0'); } catch {}
}

export function loadBest(mode) {
  try {
    const key = mode === 'physical' ? STORAGE_KEYS.bestPhysical : STORAGE_KEYS.bestVirtual;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const v = parseFloat(raw);
    return isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

// Saves elapsed if it is a new best for this mode. Returns the current best (seconds).
export function saveBest(mode, elapsed) {
  const prev = loadBest(mode);
  if (isFinite(elapsed) && elapsed > 0 && (prev === null || elapsed < prev)) {
    try {
      const key = mode === 'physical' ? STORAGE_KEYS.bestPhysical : STORAGE_KEYS.bestVirtual;
      localStorage.setItem(key, String(elapsed));
    } catch { /* ignore */ }
    return elapsed;
  }
  return prev === null ? elapsed : prev;
}

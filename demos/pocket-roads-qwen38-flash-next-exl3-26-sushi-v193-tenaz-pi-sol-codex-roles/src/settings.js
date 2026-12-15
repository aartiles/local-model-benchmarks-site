// Persistent player settings (R11/R12): the normalized play-area
// placement anchor, the audio mute flag, and the personal best time
// per mode. Storage is localStorage when available; every read is
// validated against the defaults below so a corrupt or hostile value
// falls back instead of poisoning the game, and every write is
// best-effort so an unavailable or throwing storage (private mode,
// quota) cannot break play.

const STORAGE_KEY = 'midnight-pass.settings.v1';

// Defaults. The anchor is the marker's centre in play-area normalized
// coordinates: x from the left edge, y from the top edge, both in
// [0, 1]. 0.5 / 0.72 matches the marker's CSS resting position.
export const DEFAULT_SETTINGS = {
  anchor: { x: 0.5, y: 0.72 },
  mute: false,
  bests: { physical: null, virtual: null },
};

function storage() {
  try {
    const ls = globalThis.localStorage;
    return ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function'
      ? ls
      : null;
  } catch {
    return null; // access itself throws (e.g. disabled cookies)
  }
}

function isFiniteUnit(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

function validAnchor(a) {
  return a !== null && typeof a === 'object' && isFiniteUnit(a.x) && isFiniteUnit(a.y)
    ? { x: a.x, y: a.y }
    : null;
}

function validBest(b) {
  return (typeof b === 'number' && Number.isFinite(b) && b > 0) || b === null ? b : undefined;
}

// A settings object coerced to the schema; any invalid or missing part
// falls back to its default.
export function sanitize(raw) {
  const out = {
    anchor: validAnchor(raw && raw.anchor) || { ...DEFAULT_SETTINGS.anchor },
    mute: !!(raw && raw.mute === true),
    bests: { ...DEFAULT_SETTINGS.bests },
  };
  const bests = raw && raw.bests;
  if (bests !== null && typeof bests === 'object') {
    for (const mode of ['physical', 'virtual']) {
      const b = validBest(bests[mode]);
      if (b !== undefined) out.bests[mode] = b;
    }
  }
  return out;
}

export function loadSettings() {
  const ls = storage();
  if (!ls) return sanitize(null);
  let raw = null;
  try {
    const text = ls.getItem(STORAGE_KEY);
    if (typeof text === 'string') raw = JSON.parse(text);
  } catch {
    raw = null; // unreadable or unparseable: defaults
  }
  return sanitize(raw && typeof raw === 'object' ? raw : null);
}

// Best-effort persist; returns true when the value reached storage.
export function saveSettings(settings) {
  const ls = storage();
  if (!ls) return false;
  try {
    ls.setItem(STORAGE_KEY, JSON.stringify(sanitize(settings)));
    return true;
  } catch {
    return false;
  }
}

export const SETTINGS_STORAGE_KEY = STORAGE_KEY;

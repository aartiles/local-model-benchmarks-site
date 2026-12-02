// HUD: speed, elapsed time, distance and checkpoint progress (R20/R21).
//
// `createHud(el)` binds the four `[data-hud]` fields inside the HUD root and
// `updateHud(hud, state)` writes the current vehicle state into them. The
// frame loop calls updateHud every frame, so the readout always follows the
// shared game state, including after deterministic ticks in checks.

import { getBest } from './storage.js';

const pad2 = (value) => String(value).padStart(2, '0');

// m:ss.cc — minutes without padding, seconds and centiseconds two digits.
export function formatTime(seconds) {
  const total = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const centis = Math.floor((total * 100) % 100);
  return `${minutes}:${pad2(secs)}.${pad2(centis)}`;
}

// Distance is shown in kilometres with two decimals.
export function formatDistance(metres) {
  const value = Math.max(0, Number.isFinite(metres) ? metres : 0);
  return `${(value / 1000).toFixed(2)} km`;
}

export function formatSpeed(metresPerSecond) {
  const value = Math.max(0, Number.isFinite(metresPerSecond) ? metresPerSecond : 0);
  return String(Math.round(value * 3.6));
}

export function formatCheckpoint(state) {
  const checkpoints = state && Array.isArray(state.checkpoints) ? state.checkpoints : [];
  const total = checkpoints.length || 4;
  const done = state && Number.isFinite(state.checkpoint) ? state.checkpoint : 0;
  return `${Math.min(Math.max(0, done), total)}/${total}`;
}

function setText(hud, name, value) {
  const node = hud.fields[name];
  if (!node || hud.last[name] === value) return;
  node.textContent = value;
  hud.last[name] = value;
}

function setNodeText(node, value) {
  if (node && node.textContent !== value) node.textContent = value;
}

// R24/R25: the result overlay shows the medal and the penalised time; it is
// hidden whenever the run is not finished, including after a replay.
function updateResult(hud, state) {
  const result = hud.result;
  if (!result || !result.el) return;
  const finished = !!state && state.phase === 'finished';
  if (!finished) {
    if (!result.el.hidden) result.el.hidden = true;
    return;
  }
  const medal = state.medal || 'bronze';
  const label = medal.charAt(0).toUpperCase() + medal.slice(1);
  setNodeText(result.medal, label);
  if (result.medal) result.medal.dataset.medal = medal;
  setNodeText(result.time, formatTime(state.elapsed));
  // R29: the result card shows the personal best for the mode just driven; the
  // line stays hidden until a best exists for that mode.
  if (result.best) {
    const best = getBest(state.mode);
    if (Number.isFinite(best)) {
      setNodeText(result.best, `Best ${formatTime(best)}`);
      result.best.hidden = false;
    } else {
      result.best.hidden = true;
    }
  }
  if (result.el.hidden) result.el.hidden = false;
}

function bindResult() {
  const overlay = document.getElementById('result-overlay');
  if (!overlay) return null;
  return {
    el: overlay,
    medal: overlay.querySelector('[data-result="medal"]'),
    time: overlay.querySelector('[data-result="time"]'),
    best: overlay.querySelector('[data-result="best"]'),
    replay: overlay.querySelector('[data-action="replay"]'),
  };
}

export function createHud(el, options = {}) {
  const root = el || document.getElementById('hud');
  if (!root) throw new Error('HUD root element not found');
  const fields = {
    speed: root.querySelector('[data-hud="speed"]'),
    time: root.querySelector('[data-hud="time"]'),
    distance: root.querySelector('[data-hud="distance"]'),
    checkpoint: root.querySelector('[data-hud="checkpoint"]'),
  };
  for (const [name, node] of Object.entries(fields)) {
    if (!node) throw new Error(`HUD field "${name}" is missing (data-hud="${name}")`);
  }
  const result = bindResult();
  const hud = { el: root, fields, last: {}, result, game: options.game || null };
  if (result && result.replay) {
    result.replay.addEventListener('click', () => {
      if (hud.game) hud.game.restart();
      updateHud(hud, hud.game ? hud.game.state : null);
    });
  }
  updateHud(hud, null);
  return hud;
}

export function updateHud(hud, state) {
  if (!hud || !hud.fields) return hud;
  const s = state || {};
  setText(hud, 'speed', formatSpeed(s.speed));
  setText(hud, 'time', formatTime(s.elapsed));
  setText(hud, 'distance', formatDistance(s.distance));
  setText(hud, 'checkpoint', formatCheckpoint(s));
  updateResult(hud, state);
  return hud;
}

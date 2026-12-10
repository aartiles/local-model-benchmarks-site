// js/modes.js — physical vs virtual mode, calibration, placement marker.
// Physical: player picks the toy's position within the play area; road contact point
// stays pinned under the saved anchor (recomputed on steer/camera/viewport change).
// Virtual: chase camera + textured coupe. Calibration persists via js/storage.js.
import { loadCalibration, saveCalibration } from './storage.js';

export const MODES = { PHYSICAL: 'physical', VIRTUAL: 'virtual' };

export function initModes({ stageEl, world, car, readyOverlay, onModeChange }) {
  const modeBtn = document.getElementById('btn-mode-toggle');
  const marker = document.getElementById('placement-marker');

  const state = { mode: 'virtual', anchor: null };

  function applyAnchor(anchor) {
    state.anchor = anchor;
    if (world) world.setPhysicalAnchor(state.mode === MODES.PHYSICAL ? anchor : null);
    if (state.mode === MODES.PHYSICAL) {
      if (marker && anchor) {
        marker.style.left = (anchor.x * 100) + '%';
        marker.style.top = (anchor.y * 100) + '%';
        marker.style.display = 'block';
      } else if (marker) marker.style.display = 'none';
    } else if (marker) marker.style.display = 'none';
    updateModeUI();
  }

  function updateModeUI() {
    if (modeBtn) modeBtn.textContent = state.mode === MODES.PHYSICAL ? 'Physical mode' : 'Virtual mode';
    if (readyOverlay) readyOverlay.classList.toggle('physical-setup', state.mode === MODES.PHYSICAL);
    stageEl.dataset.mode = state.mode;
    stageEl.dataset.anchorSet = state.anchor ? '1' : '0';
  }

  function setMode(mode) {
    state.mode = mode;
    applyAnchor(state.anchor);
    if (car) {
      if (mode === MODES.PHYSICAL) car.hide();
      else if (readyOverlay && readyOverlay.classList.contains('hidden')) car.show();
    }
    if (onModeChange) onModeChange(mode);
    if (world) world.setPhysicalAnchor(mode === MODES.PHYSICAL ? state.anchor : null);
    updateModeUI();
  }

  function saveAnchor(anchor) {
    state.anchor = anchor;
    saveCalibration(anchor);
    applyAnchor(anchor);
  }

  // Placement marker setup: click on stage captures the toy position.
  function bindSetup() {
    marker.addEventListener('click', (e) => e.stopPropagation());
    stageEl.addEventListener('click', (e) => {
      if (state.mode !== MODES.PHYSICAL) return;
      const rect = stageEl.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      if (x < 0.02 || x > 0.98 || y < 0.02 || y > 0.98) return;
      marker.style.left = (x * 100) + '%';
      marker.style.top = (y * 100) + '%';
      marker.style.display = 'block';
      stageEl.dataset.markerX = String(x);
      stageEl.dataset.markerY = String(y);
    });
  }

  const saveBtn = document.getElementById('btn-save-anchor');
  if (saveBtn) saveBtn.addEventListener('click', () => {
    const x = parseFloat(stageEl.dataset.markerX || (state.anchor ? state.anchor.x : NaN));
    const y = parseFloat(stageEl.dataset.markerY || (state.anchor ? state.anchor.y : NaN));
    if (!isFinite(x) || !isFinite(y)) return;
    saveAnchor({ x, y });
  });

  const modeToggleBtn = document.getElementById('btn-mode-toggle');
  if (modeToggleBtn) modeToggleBtn.addEventListener('click', () => {
    const next = state.mode === MODES.PHYSICAL ? MODES.VIRTUAL : MODES.PHYSICAL;
    setMode(next);
  });

  bindSetup();

  // Restore saved calibration
  function markersOk() { return true; }
  // URL test hooks — headless checks only (?mode=physical|virtual&set=x,y&save=1)
  const params = new URLSearchParams(location.search);
  const forcedMode = params.get('mode');
  const setPos = params.get('set');
  if (forcedMode === 'physical' && markersOk()) {
    setMode('physical');
    const sep = setPos ? setPos.indexOf(',') : -1;
    if (sep > 0) {
      const x = parseFloat(setPos.slice(0, sep));
      const y = parseFloat(setPos.slice(sep + 1));
      if (isFinite(x) && isFinite(y)) {
        stageEl.dataset.markerX = String(x);
        stageEl.dataset.markerY = String(y);
        if (marker) { marker.style.left = (x * 100) + '%'; marker.style.top = (y * 100) + '%'; marker.style.display = 'block'; }
        if (params.get('save') === '1') saveAnchor({ x, y });
        else if (state.anchor) applyAnchor(state.anchor);
      } else setMode('virtual');
    } else if (params.get('save') === '1' && state.anchor) {
      saveAnchor(state.anchor);
    }
  } else if (forcedMode === 'physical') {
    setMode('physical');
  }
  if (forcedMode === 'virtual') setMode('virtual');

  // URL test hook — headless check only: simulate a stage click through the
  // real handler, optionally followed by the save button (?click=x,y&save=1)
  const clickPos = params.get('click');
  if (clickPos && state.mode === MODES.PHYSICAL && marker) {
    const sep = clickPos.indexOf(',');
    const cx = sep > 0 ? parseFloat(clickPos.slice(0, sep)) : NaN;
    const cy = sep > 0 ? parseFloat(clickPos.slice(sep + 1)) : NaN;
    if (isFinite(cx) && isFinite(cy) && cx >= 0 && cx <= 1 && cy >= 0 && cy <= 1) {
      const rect = stageEl.getBoundingClientRect();
      stageEl.dispatchEvent(new MouseEvent('click', {
        bubbles: true, clientX: rect.left + cx * rect.width, clientY: rect.top + cy * rect.height,
      }));
      if (params.get('save') === '1') {
        const saveBtn2 = document.getElementById('btn-save-anchor');
        if (saveBtn2) saveBtn2.click();
      }
    }
  }

  const saved = loadCalibration();
  state.anchor = saved;
  if (saved) applyAnchor(saved);
  else updateModeUI();
  if (marker && state.anchor) stageEl.dataset.markerX = String(state.anchor.x), stageEl.dataset.markerY = String(state.anchor.y);

  return { state, setMode, applyAnchor, saveAnchor, isPhysical: () => state.mode === MODES.PHYSICAL };
}

// Physical-mode setup overlay (R13/R14): the player drags a placement marker to
// choose where the road meets their screen, confirms it, and the normalized
// anchor is saved so it survives a reload (R29).
//
// The anchor is normalized to the viewport (0..1 on both axes) and clamped so
// the physical camera stays above the road: x in [0.05, 0.95], y in
// [0.55, 0.96]. One `normalizeAnchor` serves the drag, `setAnchor` and boot.

import { ANCHOR_DEFAULT } from './config.js';

export const MIN_ANCHOR_X = 0.05;
export const MAX_ANCHOR_X = 0.95;
export const MIN_ANCHOR_Y = 0.55;
export const MAX_ANCHOR_Y = 0.96;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Normalize an anchor to the viewport, clamping both axes. Missing or invalid
// coordinates fall back to the configured default.
export function normalizeAnchor(x, y) {
  const nx = Number.isFinite(x) ? x : ANCHOR_DEFAULT.x;
  const ny = Number.isFinite(y) ? y : ANCHOR_DEFAULT.y;
  return {
    x: clamp(nx, MIN_ANCHOR_X, MAX_ANCHOR_X),
    y: clamp(ny, MIN_ANCHOR_Y, MAX_ANCHOR_Y),
  };
}

// Normalized anchor -> CSS pixels inside the given viewport.
export function anchorToScreen(anchor, viewport) {
  const normalized = normalizeAnchor(anchor && anchor.x, anchor && anchor.y);
  const width = viewport && Number.isFinite(viewport.width) ? viewport.width : 0;
  const height = viewport && Number.isFinite(viewport.height) ? viewport.height : 0;
  return { x: normalized.x * width, y: normalized.y * height };
}

const PANEL_MARKUP = `
  <div class="setup-panel" role="dialog" aria-modal="true" aria-label="Physical setup">
    <p class="setup-eyebrow">Physical setup</p>
    <h2 class="setup-title">Place the road</h2>
    <p class="setup-copy">Drag the marker to where the road should meet your screen, then confirm.</p>
    <button class="setup-confirm" type="button" data-action="confirm">Confirm placement</button>
  </div>
  <div id="placement-marker" class="placement-marker" aria-hidden="true" hidden></div>
`;

let current = null;

// Convenience for callers that only have the module: opens the most recently
// created calibration handle.
export function openCalibration() {
  return current ? current.open() : null;
}

export function createCalibration(deps = {}) {
  const game = deps.game || null;
  const storage = deps.storage || null;
  const doc = deps.document || (typeof document !== 'undefined' ? document : null);
  const overlay = deps.overlay || (doc && doc.getElementById('setup-overlay'));
  const initial = normalizeAnchor(
    deps.anchor && deps.anchor.x,
    deps.anchor && deps.anchor.y
  );

  const anchor = { x: initial.x, y: initial.y };
  let isOpen = false;
  let pausedForSetup = false;
  let marker = null;
  let panel = null;
  let confirmButton = null;

  if (overlay) {
    overlay.innerHTML = PANEL_MARKUP;
    panel = overlay.querySelector('.setup-panel');
    marker = overlay.querySelector('#placement-marker');
    confirmButton = overlay.querySelector('[data-action="confirm"]');
  }

  function viewport() {
    if (typeof window === 'undefined') return { width: 0, height: 0 };
    return { width: window.innerWidth, height: window.innerHeight };
  }

  function updateMarker() {
    if (!marker) return;
    marker.style.left = `${anchor.x * 100}%`;
    marker.style.top = `${anchor.y * 100}%`;
  }

  function setAnchor(x, y) {
    const next = normalizeAnchor(x, y);
    anchor.x = next.x;
    anchor.y = next.y;
    updateMarker();
    return anchor;
  }

  function open() {
    if (!overlay || isOpen) return handle;
    isOpen = true;
    overlay.hidden = false;
    if (marker) marker.hidden = false;
    updateMarker();
    // R13: setup pauses a run in progress; confirm/close resumes only if we
    // paused it here.
    pausedForSetup = !!(game && game.state && game.state.phase === 'driving');
    if (pausedForSetup && game && typeof game.pause === 'function') game.pause();
    return handle;
  }

  function close() {
    if (!isOpen) return handle;
    isOpen = false;
    if (overlay) overlay.hidden = true;
    if (marker) marker.hidden = true;
    if (pausedForSetup) {
      pausedForSetup = false;
      if (game && game.state && game.state.phase === 'paused' && typeof game.resume === 'function') {
        game.resume();
      }
    }
    return handle;
  }

  // The single emitter: save, close, then emit `calibration` so main.js can
  // copy the live anchor into the camera rig. `game.confirmCalibration()`
  // delegates here and must not emit again.
  function confirm() {
    const saved = { x: anchor.x, y: anchor.y };
    if (storage && typeof storage.saveSettings === 'function') {
      storage.saveSettings({ calibration: saved });
    }
    close();
    if (game && typeof game.emitCalibration === 'function') game.emitCalibration();
    return saved;
  }

  function applyFromPointer(event) {
    const size = viewport();
    if (!size.width || !size.height) return;
    setAnchor(event.clientX / size.width, event.clientY / size.height);
  }

  let dragPointer = null;

  if (marker) {
    marker.addEventListener('pointerdown', (event) => {
      if (!isOpen) return;
      event.preventDefault();
      dragPointer = event.pointerId;
      try {
        marker.setPointerCapture(event.pointerId);
      } catch (_) {
        /* pointer capture is best-effort */
      }
      applyFromPointer(event);
    });

    marker.addEventListener('pointermove', (event) => {
      if (dragPointer === null || event.pointerId !== dragPointer) return;
      event.preventDefault();
      applyFromPointer(event);
    });

    function endDrag(event) {
      if (dragPointer === null || (event && event.pointerId !== dragPointer)) return;
      const pointerId = dragPointer;
      dragPointer = null;
      try {
        marker.releasePointerCapture(pointerId);
      } catch (_) {
        /* already released */
      }
    }

    marker.addEventListener('pointerup', endDrag);
    marker.addEventListener('pointercancel', endDrag);
  }

  if (confirmButton) {
    confirmButton.addEventListener('click', () => confirm());
  }

  // Keep the panel above the marker so the confirm button stays the hit target
  // even when the marker is dragged underneath it.
  if (panel) panel.style.zIndex = '2';
  if (marker) marker.style.zIndex = '1';

  const handle = {
    anchor,
    get markerVisible() {
      return !!(isOpen && marker && !marker.hidden);
    },
    open,
    close,
    setAnchor,
    confirm,
  };

  current = handle;
  updateMarker();
  return handle;
}

export default { createCalibration, openCalibration, anchorToScreen, normalizeAnchor };

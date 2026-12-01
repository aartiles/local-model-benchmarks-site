// Physical-mode calibration: a full-screen setup overlay with a placement
// marker. The player picks a toy position inside the play area; the position
// is stored as normalized coordinates (0..1) so it survives viewport changes
// and reloads. Confirming saves it under `pocketRoads.calibration` and hides
// the marker.
import { loadSettings, saveSettings } from './storage.js';

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

function readSavedAnchor() {
  return loadSettings().calibration;
}

function writeSavedAnchor(anchor) {
  saveSettings({ calibration: anchor });
}

function anchorFromEvent(event) {
  const width = Math.max(window.innerWidth, 1);
  const height = Math.max(window.innerHeight, 1);
  const clientX = Number(event && event.clientX);
  const clientY = Number(event && event.clientY);
  return {
    x: clamp((Number.isFinite(clientX) ? clientX : width / 2) / width, 0, 1),
    y: clamp((Number.isFinite(clientY) ? clientY : height / 2) / height, 0, 1),
  };
}

export function createCalibration(dom) {
  const doc = dom && dom.getElementById ? dom : document;
  const overlay = doc.getElementById('calibration');
  const surface = doc.getElementById('calibration-surface');
  const marker = doc.getElementById('calibration-marker');
  const confirmButton = doc.getElementById('calibration-confirm');

  let anchor = readSavedAnchor() || { x: 0.5, y: 0.5 };
  let markerVisible = false;
  let activePointer = null;

  function pixelPosition(value) {
    return {
      x: value.x * Math.max(window.innerWidth, 1),
      y: value.y * Math.max(window.innerHeight, 1),
    };
  }

  function positionMarker() {
    if (!marker) return;
    const pixels = pixelPosition(anchor);
    marker.style.left = `${pixels.x}px`;
    marker.style.top = `${pixels.y}px`;
  }

  function showMarker() {
    markerVisible = true;
    activePointer = null;
    if (overlay) overlay.hidden = false;
    positionMarker();
  }

  function hideMarker() {
    markerVisible = false;
    activePointer = null;
    if (overlay) overlay.hidden = true;
  }

  function pickAnchor(event) {
    anchor = anchorFromEvent(event);
    writeSavedAnchor(anchor);
    positionMarker();
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    return { ...anchor };
  }

  function confirm() {
    writeSavedAnchor(anchor);
    hideMarker();
    return { ...anchor };
  }

  function getAnchor() {
    const pixels = pixelPosition(anchor);
    return {
      x: anchor.x,
      y: anchor.y,
      normalizedX: anchor.x,
      normalizedY: anchor.y,
      pixelX: pixels.x,
      pixelY: pixels.y,
      saved: readSavedAnchor() !== null,
    };
  }

  function markerInfo() {
    const pixels = pixelPosition(anchor);
    return {
      visible: markerVisible,
      x: anchor.x,
      y: anchor.y,
      pixelX: pixels.x,
      pixelY: pixels.y,
    };
  }

  if (surface) {
    surface.addEventListener('pointerdown', (event) => {
      activePointer = event.pointerId;
      pickAnchor(event);
    });
    surface.addEventListener('pointermove', (event) => {
      if (activePointer === event.pointerId) pickAnchor(event);
    });
    const endPointer = (event) => {
      if (activePointer === event.pointerId) activePointer = null;
    };
    surface.addEventListener('pointerup', endPointer);
    surface.addEventListener('pointercancel', endPointer);
  }

  if (confirmButton) {
    confirmButton.addEventListener('click', (event) => {
      event.preventDefault();
      confirm();
    });
  }

  window.addEventListener('resize', () => {
    if (markerVisible) positionMarker();
  });

  return {
    showMarker,
    hideMarker,
    pickAnchor,
    confirm,
    getAnchor,
    markerInfo,
    destroy() {
      hideMarker();
    },
  };
}

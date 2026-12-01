import * as THREE from 'three';
import { buildRoute, sampleRoute } from './route.js';
import { createStage } from './stage.js';
import { createRoad } from './road.js';
import { createVehicle } from './vehicle.js';
import { createInput } from './input.js';
import { createHud } from './hud.js';
import { createDebugSurface } from './debug.js';
import { createGame } from './game.js';
import { createCameraRig, applyVirtual, applyPhysical } from './camera.js';
import { createCoupe, updateCoupe } from './coupe.js';
import { createCalibration } from './calibration.js';
import { createAudio, setEngineSpeed, playImpact, playCheckpoint } from './audio.js';
import { collisionEvents } from './vehicle.js';

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  4000,
);

const route = buildRoute();
const start = sampleRoute(route, 0);
camera.position.copy(start.position).add(new THREE.Vector3(0, 4, 0));
camera.lookAt(start.position.clone().add(start.tangent.clone().multiplyScalar(20)));

const stageInfo = createStage(scene, renderer, route);
const road = createRoad(scene, route);
const vehicle = createVehicle(road.hazards);
const hud = createHud(document);
const game = createGame({ vehicle, hud, getMode: () => mode });

// R2: the supplied opening artwork is shown on the ready screen (it paints
// above the canvas via styles.css) and hidden as soon as driving begins.
const preview = document.getElementById('stage-preview');
function syncPreview() {
  if (!preview) return;
  preview.hidden = game.getState() !== 'ready';
}
syncPreview();

createAudio();
let lastCheckpoint = 0;
let lastCollisionCount = 0;
// R19: engine hum follows speed, each new collision thuds, each newly passed
// checkpoint chimes. Counters live in audio.js and are read by the debug surface.
function syncAudio() {
  setEngineSpeed(vehicle.speed);
  if (collisionEvents.length < lastCollisionCount) lastCollisionCount = collisionEvents.length;
  if (collisionEvents.length > lastCollisionCount) {
    playImpact();
    lastCollisionCount = collisionEvents.length;
  }
  const checkpoint = game.state().checkpoint;
  if (checkpoint < lastCheckpoint) lastCheckpoint = checkpoint;
  if (checkpoint > lastCheckpoint) {
    playCheckpoint();
    lastCheckpoint = checkpoint;
  }
}
const input = createInput(document, {
  onPause: () => {
    game.togglePause();
  },
});

const rig = createCameraRig(route);
const coupe = createCoupe(scene, route);
const calibration = createCalibration(document);
const modeToggle = document.getElementById('mode-toggle');
let mode = 'virtual';

// The logical viewport used for physical anchoring. It follows the window and
// can be overridden by the debug surface (checks resize it explicitly).
const viewport = { width: window.innerWidth, height: window.innerHeight };

// Virtual mode shows the digital coupe and the chase camera; physical mode
// hides it (the toy car is the real vehicle) and anchors the road contact
// point under the saved calibration anchor.
function syncCamera() {
  rig.initialized = false;
  if (mode === 'virtual') {
    camera.clearViewOffset();
    camera.aspect = viewport.width / viewport.height;
    camera.updateProjectionMatrix();
    applyVirtual(camera, vehicle, rig);
  } else {
    applyPhysical(camera, vehicle, calibration.getAnchor(), viewport, rig);
  }
}

function setMode(next) {
  mode = next === 'physical' ? 'physical' : 'virtual';
  const virtual = mode === 'virtual';
  coupe.object.visible = virtual;
  if (virtual) {
    calibration.hideMarker();
  } else {
    calibration.showMarker();
  }
  if (modeToggle) {
    modeToggle.textContent = virtual ? 'Virtual' : 'Physical';
    modeToggle.setAttribute('aria-pressed', virtual ? 'true' : 'false');
  }
  syncCamera();
}

if (modeToggle) {
  modeToggle.addEventListener('click', () => {
    setMode(mode === 'virtual' ? 'physical' : 'virtual');
  });
}

setMode('virtual');

createDebugSurface(route, stageInfo, scene, road, vehicle, {
  camera,
  rig,
  coupe,
  calibration,
  renderer,
  viewport,
  getMode: () => mode,
  setMode,
  syncCamera,
  game,
  syncAudio,
  setManual: (value) => {
    manual = !!value;
  },
});

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  viewport.width = width;
  viewport.height = height;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  syncCamera();
}

window.addEventListener('resize', resize);

// R18: going into the background pauses automatically. Coming back to the
// foreground stays paused (no auto-resume) so the player resumes deliberately;
// `pauseInfo().canResume` on the debug surface is the resume affordance.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    game.pause('visibility');
  }
});

let lastFrame = performance.now();
let manual = false;

function frame(now) {
  requestAnimationFrame(frame);
  const time = typeof now === 'number' ? now : performance.now();
  const dt = Math.min(Math.max((time - lastFrame) / 1000, 0), 0.05);
  lastFrame = time;
  if (!manual) game.update(dt, input.state);
  syncPreview();
  syncAudio();
  updateCoupe(coupe, vehicle);
  if (mode === 'virtual') {
    applyVirtual(camera, vehicle, rig);
  } else {
    applyPhysical(camera, vehicle, calibration.getAnchor(), viewport, rig);
  }
  renderer.render(scene, camera);
}

requestAnimationFrame(frame);

// Minimal boot surface used by checks and later modules.
window.__pocketRoads = window.__pocketRoads || {};
window.__pocketRoads.booted = true;
window.__pocketRoads.threeRevision = THREE.REVISION;

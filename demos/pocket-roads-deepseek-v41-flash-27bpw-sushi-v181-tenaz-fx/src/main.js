// Boots the Midnight Pass stage: renderer, scene, camera, frame loop.
// Later tasks attach route, world, vehicle, input, HUD, audio and storage to
// the same `window.__pocketRoads` handle; field names here must not change.

import * as THREE from 'three';
import { DUSK } from './config.js';
import { buildRoute, sampleRoute } from './route.js';
import { buildRoad } from './road.js';
import { buildWorld } from './world.js';
import { createGame } from './game.js';
import { createCameraRig, updateCamera } from './camera.js';
import { createInput } from './input.js';
import { createHud, updateHud } from './hud.js';
import { createCalibration, normalizeAnchor } from './calibration.js';
import { createAudio } from './audio.js';
import * as storage from './storage.js';

const canvas = document.getElementById('stage');
const preview = document.getElementById('stage-preview');

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(DUSK.sky);
scene.fog = new THREE.Fog(DUSK.fog, DUSK.fogNear, DUSK.fogFar);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 1200);
camera.position.set(0, 6.5, 14);
camera.lookAt(0, 1.2, 0);

// R16-R18: the rig owns the per-frame camera pose for both modes.
const cameraRig = createCameraRig({ camera });

// The world builder supplies the dusk sky dome; the scene background colour
// covers the first frames before it loads.

const debug = {
  errors: [],
  log: [],
  note(message) {
    this.log.push(String(message));
    if (this.log.length > 50) this.log.shift();
  },
};

// The game owns the vehicle state; `state` is the same object the rest of the
// app (HUD, camera, checks) reads, so phases and the clock never diverge.
const game = createGame({ cameraRig });
const state = game.state;

// Checks place the car just before a hazard without clearing its collision
// memory: only distance and lateral move, so hitIds survives the jump.
debug.teleport = (distance, lateral) => {
  if (Number.isFinite(distance)) state.distance = distance;
  if (Number.isFinite(lateral)) state.lateral = lateral;
  return state;
};

// Checks set the clock just below a medal threshold, then tick across the
// finish; the finishing tick adds its own dt, so the caller accounts for it.
debug.setElapsed = (seconds) => {
  if (Number.isFinite(seconds)) state.elapsed = Math.max(0, seconds);
  return state;
};

const app = {
  ready: null,
  frames: 0,
  state,
  scene,
  camera,
  renderer,
  // Filled in by later tasks; present from the first frame so checks can
  // probe the handle without waiting for a specific module.
  game,
  cameraRig,
  route: null,
  input: null,
  hud: null,
  calibration: null,
  // T012b: world road contact point and its current CSS-pixel projection,
  // refreshed after every updateCamera call.
  contactPoint: null,
  anchorScreen: null,
  audio: null,
  storage,
  debug,
  three: THREE,
};

window.__pocketRoads = app;

// R16/R17: checks read whether the digital coupe is on screen.
Object.defineProperty(app, 'carVisible', {
  enumerable: true,
  get() {
    return !!(app.car && app.car.visible && app.car.parent);
  },
});

// R18: the HUD button switches modes and reflects the current one.
const modeButton = document.getElementById('mode-button');
function syncModeButton() {
  if (!modeButton) return;
  const physical = state.mode === 'physical';
  modeButton.textContent = physical ? 'Physical' : 'Virtual';
  modeButton.setAttribute('aria-pressed', physical ? 'true' : 'false');
  modeButton.setAttribute('aria-label', physical ? 'Switch to virtual chase view' : 'Switch to physical view');
}
if (modeButton) {
  modeButton.addEventListener('click', () => game.toggleMode());
  game.on((event) => {
    if (event === 'mode') syncModeButton();
  });
  syncModeButton();
}

// R20/R21: the HUD reads the shared vehicle state every frame.
const hud = createHud(document.getElementById('hud'), { game });
app.hud = hud;
updateHud(hud, state);
const appEl = document.getElementById('app');

// R29: a finished run records its penalised time as the best for its own mode;
// physical and virtual bests stay independent. The listener runs inside
// game.tick, before the frame loop renders the result card.
game.on((event) => {
  if (event === 'finished') storage.recordBest(state.mode, state.elapsed);
});

// R13/R14/R29: physical setup. The saved anchor is normalized on boot and
// shared by the calibration handle and the camera rig, so a reload keeps the
// player's placement without waiting for a frame.
const savedCalibration = storage.loadSettings().calibration;
const bootAnchor = normalizeAnchor(
  savedCalibration && savedCalibration.x,
  savedCalibration && savedCalibration.y
);
cameraRig.anchor = { x: bootAnchor.x, y: bootAnchor.y };
const calibration = createCalibration({
  game,
  storage,
  overlay: document.getElementById('setup-overlay'),
  anchor: bootAnchor,
});
calibration.setAnchor(bootAnchor.x, bootAnchor.y);
app.calibration = calibration;
game.setCalibration(calibration);

// The handle is the single emitter of `calibration`; copy the live anchor into
// the rig so a confirm applies immediately, not only after a reload. The frame
// loop also mirrors the handle so a drag shows live before the confirm.
function syncAnchorToRig() {
  if (!app.calibration || !cameraRig.anchor) return;
  cameraRig.anchor.x = app.calibration.anchor.x;
  cameraRig.anchor.y = app.calibration.anchor.y;
}
game.on((event) => {
  if (event === 'calibration') syncAnchorToRig();
});

// R13: player entry to physical setup from the HUD.
const setupButton = document.getElementById('setup-button');
if (setupButton) {
  setupButton.addEventListener('click', () => game.openCalibration());
}

// R28/R29: synthesized engine/wind/impact/checkpoint sounds, with a mute
// toggle whose setting persists through storage.js.
const muteButton = document.getElementById('mute-button');
function syncMuteButton() {
  if (!muteButton) return;
  const off = audio.muted;
  muteButton.textContent = off ? 'Sound off' : 'Sound on';
  muteButton.setAttribute('aria-pressed', off ? 'true' : 'false');
  muteButton.setAttribute('aria-label', off ? 'Unmute sound' : 'Mute sound');
}
const audio = createAudio({ storage, onMuteChange: syncMuteButton });
app.audio = audio;
syncMuteButton();
if (muteButton) {
  muteButton.addEventListener('click', () => audio.setMuted(!audio.muted));
}
// Browsers that block autoplay need a gesture; headless Chrome does not.
document.addEventListener('pointerdown', () => audio.resume(), { once: true });
document.addEventListener('keydown', () => audio.resume(), { once: true });

game.on((event) => {
  if (event === 'driving') audio.setEngine(true, state.speed);
  else if (event === 'paused' || event === 'finished' || event === 'restart') {
    audio.setEngine(false, state.speed);
  }
  if (event === 'finished') audio.impact();
});

// Pads and keyboard feed the game's controls. Steering is a -1/0/1 axis, so
// releasing one direction only clears that direction.
const input = createInput(document.getElementById('app'), {
  onSteer(value) {
    game.setControl('left', value < 0);
    game.setControl('right', value > 0);
  },
  onThrottle(active) {
    game.setControl('throttle', active);
  },
  onBrake(active) {
    game.setControl('brake', active);
  },
  onPause() {
    if (state.phase === 'driving') game.pause();
    else if (state.phase === 'paused') game.resume();
  },
});
app.input = input;

// R26/R27: the pause overlay is the visible pause/resume flow. It follows the
// shared phase every frame (including auto-pause from game.handleVisibilityChange)
// and its Resume button continues the run.
const pauseOverlay = document.getElementById('pause-overlay');
const resumeButton = pauseOverlay ? pauseOverlay.querySelector('[data-action="resume"]') : null;
if (resumeButton) {
  resumeButton.addEventListener('click', () => game.resume());
}
function syncPauseOverlay() {
  if (!pauseOverlay) return;
  const paused = state.phase === 'paused';
  if (pauseOverlay.hidden !== !paused) pauseOverlay.hidden = !paused;
}
syncPauseOverlay();

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// Move the coupe along the route from the shared vehicle state. The nose is
// local +Z, so yaw follows the tangent (same convention as world.js).
function placeCar() {
  if (!app.car || !app.route || !app.route.curve) return;
  const length = state.length || app.route.length || 1;
  const t = Math.min(1, Math.max(0, (state.distance || 0) / length));
  const sample = sampleRoute(app.route, t);
  const right = new THREE.Vector3(sample.tangent.z, 0, -sample.tangent.x).normalize();
  app.car.position.copy(sample.position).addScaledVector(right, state.lateral || 0);
  app.car.position.y += 0.75;
  app.car.rotation.y = Math.atan2(sample.tangent.x, sample.tangent.z);
}

// T012b: expose the road contact point (world Vector3) and where it currently
// projects on screen (CSS px), using the camera pose the frame just rendered.
function syncCameraReadouts() {
  app.contactPoint = cameraRig.contactPoint;
  app.anchorScreen = cameraRig.anchorScreen;
}

let lastFrame = performance.now();
// R28: checkpoint blips and collision impacts follow the shared state; the
// counters reset on restart, so a decrease only re-arms the trackers.
let lastCheckpoint = 0;
let lastCollisions = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  app.frames += 1;
  // The game steps the vehicle; checks suspend autoTick to tick by hand.
  if (app.game && app.game.autoTick) app.game.tick(dt);
  // R28: the engine follows the phase and speed every frame.
  audio.setEngine(state.phase === 'driving', state.speed);
  if (state.checkpoint !== lastCheckpoint) {
    if (state.checkpoint > lastCheckpoint) audio.blip();
    lastCheckpoint = state.checkpoint;
  }
  if (state.collisions !== lastCollisions) {
    if (state.collisions > lastCollisions) audio.impact();
    lastCollisions = state.collisions;
  }
  // The HUD follows the same state, including hand-driven ticks.
  updateHud(app.hud, state);
  // R26: the pause overlay is shown only while the run is paused.
  syncPauseOverlay();
  // Keep the app's phase attribute in sync so the ready screen fades out.
  if (appEl.dataset.state !== state.phase) appEl.dataset.state = state.phase;
  // The coupe and the camera follow the same state every frame.
  placeCar();
  syncAnchorToRig();
  updateCamera(app.cameraRig, state, {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  syncCameraReadouts();
  // The sky dome is a fixed-radius sphere; keep it centred on the camera so it
  // stays in front of the camera over the whole 3.2 km pass.
  if (app.world && app.world.sky) app.world.sky.position.copy(camera.position);
  renderer.render(scene, camera);
});

function previewLoaded() {
  if (!preview) return Promise.resolve();
  if (preview.complete && preview.naturalWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    preview.addEventListener('load', () => resolve(), { once: true });
    preview.addEventListener('error', () => resolve(), { once: true });
  });
}

app.ready = previewLoaded()
  .then(async () => {
    const route = buildRoute();
    app.route = route;
    game.setRoute(route);

    const road = await buildRoad(route);
    scene.add(road);

    const world = await buildWorld(scene, route);
    app.world = world;
    app.car = world.car;
    // R16/R17: hand the coupe to the game so mode switches control visibility,
    // then place the car and camera for the first frame.
    game.setCar(world.car);
    game.setMode(state.mode);
    placeCar();
    updateCamera(cameraRig, state, {
      width: window.innerWidth,
      height: window.innerHeight,
    });
    syncCameraReadouts();

    state.phase = 'ready';
    document.body.dataset.ready = 'true';
    debug.note('ready');
    return app;
  })
  .catch((err) => {
    debug.errors.push(String((err && err.message) || err));
    debug.note(`world failed: ${err}`);
    return app;
  });

window.addEventListener('error', (event) => {
  debug.errors.push(String(event.message || event.error || 'error'));
});

export default app;

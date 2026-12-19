// Boot: create the renderer, scene and camera, hand them to the game, and run
// the requestAnimationFrame loop with a clamped delta.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { createGame } from './game.js';
import { createAtmosphere } from './atmosphere.js';
import { createPlayer } from './player.js';
import { createOpponents, updateOpponentIdle } from './opponents.js';
import { createNPCs, updateNPCs } from './npc.js';
import { createCameraRig } from './camera.js';
import { createInput } from './input.js';
import { createEffects } from './effects.js';
import { initAudio, play, setAmbient, isReady, getState } from './audio.js';
import { createUI } from './ui.js';
import { createDuel } from './duel.js';
import { createStore } from './store.js';
import { getUnlockedOpponents } from './state.js';

const canvas = document.getElementById('game-canvas');

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.render.maxPixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = CONFIG.render.toneMappingExposure;

const scene = new THREE.Scene();
scene.background = new THREE.Color(CONFIG.colors.sky);
scene.fog = new THREE.Fog(CONFIG.colors.fog, 55, 190);

const camera = new THREE.PerspectiveCamera(
  CONFIG.camera.fov,
  window.innerWidth / Math.max(window.innerHeight, 1),
  CONFIG.camera.near,
  CONFIG.camera.far
);

const game = createGame({ canvas, renderer, scene, camera, config: CONFIG });
const atmosphere = createAtmosphere(scene, game.world, CONFIG);
const player = createPlayer(scene, CONFIG, game.world);
const opponents = createOpponents(scene, game.world, CONFIG);
const npcs = createNPCs(scene, game.world, CONFIG);
const cameraRig = createCameraRig(camera, CONFIG, game.world);
const input = createInput({ canvas, config: CONFIG });
const effects = createEffects(scene, CONFIG);
const ui = createUI(document);
game.setVictoryHandler((stats) => {
  ui.showVictory(stats);
});
const duel = createDuel({
  scene,
  config: CONFIG,
  world: game.world,
  player,
  opponents,
  cameraRig,
  ui,
  effects,
  audio: { play },
  game,
  state: game.state,
});
const store = createStore({
  state: game.state,
  config: CONFIG,
  ui,
  audio: { play },
  onChange: (effects) => {
    if (player && typeof player.applyUpgrades === 'function') player.applyUpgrades(effects);
    if (duel && typeof duel.setUpgradeEffects === 'function') duel.setUpgradeEffects(effects);
    if (cameraRig && typeof cameraRig.setAimSensitivity === 'function') {
      cameraRig.setAimSensitivity(effects && effects.aimSensitivity);
    }
    game.updateHUD();
  },
});
if (player && typeof player.applyUpgrades === 'function') player.applyUpgrades(store.getEffects());
if (duel && typeof duel.setUpgradeEffects === 'function') duel.setUpgradeEffects(store.getEffects());
if (cameraRig && typeof cameraRig.setAimSensitivity === 'function') {
  cameraRig.setAimSensitivity(store.getEffects().aimSensitivity);
}

// T020: PLAY AGAIN resets all progression and runtime systems, then drops the
// player straight back into a fresh exploration game.
ui.onPlayAgain(() => {
  game.restart();
});

game.onRestart(() => {
  paused = false;
  storePaused = false;
  storeWasOpen = false;
  duelReacting = false;
  duelWasActive = false;
  duelSettled = false;
  settledSession = 0;
  nearOpponentId = null;
  nearOpponentLocked = false;
  duel.reset();
  opponents.reset();
  npcs.reset();
  const spawn = game.world && game.world.spawn ? game.world.spawn : { x: 0, y: 0, z: 0 };
  player.setPosition(spawn.x, spawn.y, spawn.z);
  player.setPose('idle');
  const resetEffects = store.getEffects();
  player.applyUpgrades(resetEffects);
  if (duel && typeof duel.setUpgradeEffects === 'function') duel.setUpgradeEffects(resetEffects);
  if (cameraRig && typeof cameraRig.setAimSensitivity === 'function') {
    cameraRig.setAimSensitivity(resetEffects && resetEffects.aimSensitivity);
  }
  cameraRig.reset();
  store.close();
  store.render();
  ui.hideVictory();
  ui.hideReward();
  ui.hideDuel();
  ui.hideBossIntro();
  ui.hidePause();
  ui.hideStore();
  ui.hideChallengePrompt();
  ui.hideLockedHint();
  ui.setReticleOffset(0, 0);
  input.consumeInteract();
  input.consumeShoot();
  input.consumePause();
  input.setInteractVisible(false);
});
let paused = false;
let storePaused = false;
let storeWasOpen = false;
let duelReacting = false;
let duelWasActive = false;
let duelSettled = false;
let settledSession = 0;
let nearOpponentId = null;
let nearOpponentLocked = false;
const CHALLENGE_RANGE = 3.4;

// Nearest opponent within challenge range of the player, or null. Locked
// opponents are returned too so the HUD can show a reputation hint.
function findNearbyOpponent() {
  const pos = player.getPosition();
  const unlocked = getUnlockedOpponents(game.state, CONFIG.opponents);
  const unlockedIds = new Set(unlocked.map((o) => o.id));
  let best = null;
  let bestDist = CHALLENGE_RANGE;
  for (const def of CONFIG.opponents) {
    const mesh = opponents.getOpponent(def.id);
    if (!mesh) continue;
    const dx = mesh.position.x - pos.x;
    const dz = mesh.position.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= bestDist) {
      bestDist = dist;
      best = {
        id: def.id,
        name: def.name,
        locked: !unlockedIds.has(def.id),
        unlockReputation: Number(def.unlockReputation ?? def.unlockAt) || 0,
      };
    }
  }
  return best;
}

function pauseGame() {
  if (paused) return;
  paused = true;
  ui.showPause();
}

function resumeGame() {
  if (!paused) return;
  paused = false;
  ui.hidePause();
}

// Opening the store freezes exploration/duel simulation without showing the
// pause overlay; closing it resumes only if the store caused the pause.
function syncStorePause() {
  const open = store.isOpen();
  // A duel started programmatically while the store is open (tests/hooks) must
  // still run; the store only freezes exploration.
  if (open && storePaused && duel.getState().active) {
    storePaused = false;
    paused = false;
    ui.hidePause();
  }
  if (open && !storeWasOpen) {
    if (!paused) {
      paused = true;
      storePaused = true;
      ui.hidePause();
    } else {
      storePaused = false;
    }
  } else if (!open && storeWasOpen) {
    if (storePaused) {
      storePaused = false;
      paused = false;
      ui.hidePause();
    }
  }
  storeWasOpen = open;
}

// T012/T013: audio is initialized from the START click (a user gesture) so
// browser autoplay policies allow the AudioContext to run; the UI controller
// owns the start button wiring.
ui.onStart(() => {
  initAudio();
  setAmbient(true);
  game.start();
});
ui.onResume(() => {
  resumeGame();
});
ui.onPause(() => {
  if (store.isOpen()) return;
  if (paused) resumeGame();
  else pauseGame();
});

// Duel orchestration (T017) can signal NPC reactions either through these
// window events or by switching game.state.phase to a duel phase.
window.addEventListener('ww:duel-start', () => npcs.reactToDuel(true));
window.addEventListener('ww:duel-end', () => npcs.reactToDuel(false));

// T017: apply a duel's win/loss exactly once when it reaches result/return.
// Rewards update money/reputation/HUD/objective and show the reward toast;
// defeats apply the small penalty, keep progress and let the duel's return
// phase restore the player to the pre-duel spot with the camera cleared.
function settleDuel() {
  const ds = duel.getState();
  if (!ds.active) return;
  if (ds.phase !== 'result' && ds.phase !== 'return') return;
  if (ds.outcome !== 'win' && ds.outcome !== 'loss') return;
  // Settle each duel session exactly once. Tracking the session id (instead of
  // a boolean cleared when a new duel becomes active) means a duel that starts
  // and ends between two frames can never inherit the previous duel's flag.
  if (settledSession === ds.session) return;
  settledSession = ds.session;
  duelSettled = true;
  const def = ds.opponent || { id: ds.opponentId };
  if (ds.outcome === 'win') {
    const reward = game.recordReward(def, ds.clock);
    if (game.state.victory) {
      // T020: beating the final gunslinger opens the completion screen.
      game.enterVictory();
    } else {
      ui.showReward({ title: 'Victory', money: reward.money, reputation: reward.reputation });
    }
    play('reward');
  } else {
    game.recordDefeat(def);
    play('dryfire');
  }
}

function resize() {
  const width = window.innerWidth;
  const height = Math.max(window.innerHeight, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.render.maxPixelRatio));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);
resize();

let lastTime = performance.now();
let rafId = 0;

function frame(now) {
  rafId = requestAnimationFrame(frame);
  const rawDelta = (now - lastTime) / 1000;
  lastTime = now;
  const dt = Math.min(Math.max(rawDelta, CONFIG.timing.minDelta), CONFIG.timing.maxDelta);
  input.update(dt);
  syncStorePause();
  if (input.consumePause()) {
    if (store.isOpen()) {
      store.close();
      syncStorePause();
    } else if (paused) {
      resumeGame();
    } else {
      pauseGame();
    }
  }
  if (!paused) {
    game.update(dt);
    const duelNow = duel.getState();
    if (duelNow.active && !duelWasActive) {
      duelSettled = false;
    }
    duelWasActive = duelNow.active;
    const duelActive = duelNow.active;
    if (duelActive) {
      // Drop any interact queued during the duel so it cannot auto-restart a
      // duel once we return to exploration.
      input.consumeInteract();
      duel.update(dt, input, now);
      // T018: show the aim offset on the reticle so touch/desktop drags are
      // visible while aiming.
      const aim = duel.getAimState();
      const rx = Math.max(-180, Math.min(180, -aim.yaw * 900));
      const ry = Math.max(-140, Math.min(140, -aim.pitch * 900));
      ui.setReticleOffset(rx, ry);
      settleDuel();
    } else if (ui.getReticleOffset && (ui.getReticleOffset().x !== 0 || ui.getReticleOffset().y !== 0)) {
      ui.setReticleOffset(0, 0);
    }
    if (game.state.phase === 'exploring' && !duel.getState().active) {
      const near = findNearbyOpponent();
      if (near) {
        if (nearOpponentId !== near.id || nearOpponentLocked !== near.locked) {
          // Entering challenge range: discard presses/clicks queued while far
          // so only a fresh E near the opponent can start the duel.
          input.consumeInteract();
          input.consumeShoot();
        }
        nearOpponentId = near.id;
        nearOpponentLocked = near.locked;
        if (near.locked) {
          ui.hideChallengePrompt();
          ui.showLockedHint(near.name, near.unlockReputation);
          input.setInteractVisible(false);
          // Locked opponents ignore E/tap: drain the press so it cannot fire
          // later when the player reaches an unlocked opponent.
          input.consumeInteract();
          input.consumeShoot();
        } else {
          ui.hideLockedHint();
          ui.showChallengePrompt(near.name, input.isTouchMode() ? 'Tap DUEL to challenge' : undefined);
          input.setInteractVisible(true);
          if (input.consumeInteract()) {
            // Drop any exploration click so it cannot false-start this duel.
            input.consumeShoot();
            input.setInteractVisible(false);
            ui.hideChallengePrompt();
            duel.challenge(near.id);
          }
        }
      } else {
        if (nearOpponentId !== null) input.setInteractVisible(false);
        nearOpponentId = null;
        nearOpponentLocked = false;
        ui.hideChallengePrompt();
        ui.hideLockedHint();
      }
    } else {
      if (nearOpponentId !== null) input.setInteractVisible(false);
      nearOpponentId = null;
      nearOpponentLocked = false;
      ui.hideChallengePrompt();
      ui.hideLockedHint();
    }
    if (game.state.phase === 'exploring') {
      player.update(dt, input, cameraRig.getYaw());
      cameraRig.update(dt, player.getPosition(), input);
    } else if (game.state.phase !== 'start') {
      cameraRig.update(dt, player.getPosition(), input);
    }
    atmosphere.update(dt);
    updateOpponentIdle(dt);
    if (duel.getState().active) duel.refreshOpponentPose();
    const duelPhase = typeof game.state.phase === 'string' && game.state.phase.startsWith('duel');
    if (duelPhase !== duelReacting) {
      duelReacting = duelPhase;
      npcs.reactToDuel(duelPhase);
    }
    updateNPCs(dt, game.state.time);
    effects.update(dt);
  } else {
    // Paused: discard queued actions so they cannot fire after resuming.
    input.consumeInteract();
    input.consumeShoot();
  }
  game.render();
}

rafId = requestAnimationFrame(frame);

// Test hooks are exposed only when the page is opened with ?test=1.
if (location.search.includes('test=1')) {
  window.__WW = {
    game,
    world: game.world,
    atmosphere,
    player,
    opponents,
    npcs,
    state: game.state,
    renderer,
    scene,
    camera,
    config: CONFIG,
    THREE,
    cameraRig,
    input,
    effects,
    ui,
    duel,
    store,
    audio: { initAudio, play, setAmbient, isReady, getState },
    getAudioState: () => getState(),
    getCameraState: () => cameraRig.getState(),
    getInputState: () => ({ ...input.getState(), paused }),
    isPaused: () => paused,
    teleportPlayer: (x, y, z) => {
      player.setPosition(x, y, z);
      return player.getPosition();
    },
    setDuelTiming: (timings) => duel.setTestTiming(timings),
    getPositions: () => ({
      player: player.getPosition(),
      opponents: opponents.getSnapshot(),
    }),
    getDuelState: () => duel.getState(),
  };
}

export { game, renderer, scene, camera };

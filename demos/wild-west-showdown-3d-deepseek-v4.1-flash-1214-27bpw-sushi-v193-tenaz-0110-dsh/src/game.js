// Core game orchestration. T001 provides the boot, start screen transition and
// a minimal desert backdrop; later tasks replace the placeholder world and wire
// exploration, duels, store and victory.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { buildWorld } from './world.js';
import {
  createState,
  resetState,
  applyReward,
  applyDefeat,
  getObjective,
} from './state.js';

export function createGame({ canvas, renderer, scene, camera, config = CONFIG, dom = null } = {}) {
  const elements = {
    startScreen: document.getElementById('start-screen'),
    startButton: document.getElementById('start-button'),
    hud: document.getElementById('hud'),
    hudMoney: document.getElementById('hud-money'),
    hudReputation: document.getElementById('hud-reputation'),
    hudObjective: document.getElementById('hud-objective'),
    ...(dom || {}),
  };

  const state = {
    phase: 'start',
    ...createState(),
    objective: config.hud.defaultObjective,
    elapsed: 0,
    time: 0,
    startedAt: 0,
  };

  // Lighting and backdrop are owned by the game so later tasks can swap the
  // placeholder world without touching the boot code in main.js.
  const hemi = new THREE.HemisphereLight(0xffe3b0, 0x5a3a28, 1.05);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(config.colors.sun, 2.4);
  sun.position.set(-28, 38, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(config.render.shadowMapSize, config.render.shadowMapSize);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 140;
  sun.shadow.camera.left = -55;
  sun.shadow.camera.right = 55;
  sun.shadow.camera.top = 55;
  sun.shadow.camera.bottom = -55;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  scene.add(sun.target);
  sun.target.position.set(0, 0, 0);

  // T019: the boss showdown shifts the whole town to a blood-red sunset.
  // Remember the exploration lighting so it can be restored cleanly.
  const baseLighting = {
    sunColor: sun.color.getHex(),
    sunIntensity: sun.intensity,
    hemiSky: hemi.color.getHex(),
    hemiGround: hemi.groundColor.getHex(),
    hemiIntensity: hemi.intensity,
    fogColor: scene && scene.fog && scene.fog.color ? scene.fog.color.getHex() : null,
  };
  let bossLightingActive = false;
  let onVictory = null;
  const restartHooks = [];

  function setVictoryHandler(fn) {
    onVictory = typeof fn === 'function' ? fn : null;
  }

  function onRestart(fn) {
    if (typeof fn === 'function') restartHooks.push(fn);
    return () => {
      const i = restartHooks.indexOf(fn);
      if (i >= 0) restartHooks.splice(i, 1);
    };
  }

  function setBossLighting(active) {
    bossLightingActive = !!active;
    if (bossLightingActive) {
      sun.color.setHex(0xff6a3a);
      sun.intensity = 3.4;
      hemi.color.setHex(0xff8a5a);
      hemi.groundColor.setHex(0x3a1a12);
      hemi.intensity = 0.65;
      if (scene && scene.fog && scene.fog.color) scene.fog.color.setHex(0x7a2a1a);
    } else {
      sun.color.setHex(baseLighting.sunColor);
      sun.intensity = baseLighting.sunIntensity;
      hemi.color.setHex(baseLighting.hemiSky);
      hemi.groundColor.setHex(baseLighting.hemiGround);
      hemi.intensity = baseLighting.hemiIntensity;
      if (scene && scene.fog && scene.fog.color && baseLighting.fogColor !== null) {
        scene.fog.color.setHex(baseLighting.fogColor);
      }
    }
    return getLightingState();
  }

  function getLightingState() {
    return {
      boss: bossLightingActive,
      sunColor: sun.color.getHex(),
      sunIntensity: sun.intensity,
      hemiColor: hemi.color.getHex(),
      hemiGroundColor: hemi.groundColor.getHex(),
      hemiIntensity: hemi.intensity,
      fogColor: scene && scene.fog && scene.fog.color ? scene.fog.color.getHex() : null,
    };
  }

  const world = buildWorld(scene, config);

  // Starting camera framing: a slow, warm overview of the town.
  const startCamPos = new THREE.Vector3(0, 9.5, 22);
  const startCamTarget = new THREE.Vector3(0, 3.2, -4);
  camera.position.copy(startCamPos);
  camera.lookAt(startCamTarget);

  function refreshObjective() {
    state.objective = getObjective(state, config.opponents);
    return state.objective;
  }

  function updateHUD() {
    refreshObjective();
    if (elements.hudMoney) elements.hudMoney.textContent = '$' + Math.round(state.money);
    if (elements.hudReputation) elements.hudReputation.textContent = String(Math.round(state.reputation));
    if (elements.hudObjective) elements.hudObjective.textContent = state.objective;
  }

  // Apply a duel win to persistent state and refresh the HUD/objective. Returns
  // the reward amounts so the caller can show the reward toast.
  function recordReward(opponent, duelTimeSec) {
    const def = opponent || {};
    applyReward(state, def, duelTimeSec, config.opponents);
    updateHUD();
    return {
      money: Number(def.rewardMoney ?? def.money ?? 0) || 0,
      reputation: Number(def.rewardReputation ?? def.reputation ?? 0) || 0,
    };
  }

  // Apply a duel loss: small money penalty (never below 0), loss stat, and
  // keep reputation/wins/defeated/upgrades intact.
  function recordDefeat(opponent) {
    const before = Number(state.money) || 0;
    applyDefeat(state, opponent, config.opponents);
    updateHUD();
    return { penalty: before - (Number(state.money) || 0), money: state.money };
  }

  function getVictoryStats() {
    return {
      totalPlayTime: Number(state.playTime) || 0,
      playTime: Number(state.playTime) || 0,
      duelsWon: Number(state.wins) || 0,
      wins: Number(state.wins) || 0,
      duelsLost: Number(state.losses) || 0,
      losses: Number(state.losses) || 0,
      fastestDuel: state.fastestDuel === undefined ? null : state.fastestDuel,
      moneyEarned: Number(state.moneyEarned) || 0,
      money: Number(state.moneyEarned) || 0,
    };
  }

  // T020: enter the completion screen after the final gunslinger is beaten.
  function enterVictory() {
    if (state.phase !== 'victory') state.phase = 'victory';
    updateHUD();
    const stats = getVictoryStats();
    if (typeof onVictory === 'function') onVictory(stats);
    return stats;
  }

  // Test hook (?test=1): force a boss win through the same reward/victory path
  // as a real duel so checks can reach the completion screen quickly.
  function debugWinBoss(duelTimeSec) {
    const boss =
      config.opponents.find((o) => o && (o.isBoss || o.id === config.progression.bossId)) ||
      { id: config.progression.bossId, isBoss: true };
    const time = Number.isFinite(Number(duelTimeSec)) && Number(duelTimeSec) > 0 ? Number(duelTimeSec) : 1.5;
    recordReward(boss, time);
    return enterVictory();
  }

  function showStartScreen() {
    state.phase = 'start';
    if (elements.startScreen) {
      elements.startScreen.classList.remove('hidden');
      elements.startScreen.removeAttribute('aria-hidden');
    }
    if (elements.hud) elements.hud.classList.add('hidden');
    if (canvas) canvas.setAttribute('aria-hidden', 'true');
  }

  function start() {
    if (state.phase === 'exploring') return;
    state.phase = 'exploring';
    state.startedAt = state.time;
    if (elements.startScreen) {
      elements.startScreen.classList.add('hidden');
      elements.startScreen.setAttribute('aria-hidden', 'true');
    }
    if (elements.hud) elements.hud.classList.remove('hidden');
    if (canvas) canvas.setAttribute('aria-hidden', 'false');
    updateHUD();
  }

  function restart() {
    const time = state.time;
    resetState(state);
    setBossLighting(false);
    // T020: PLAY AGAIN starts a fresh exploration game directly (no start
    // screen detour); see DECISIONS.md.
    state.phase = 'exploring';
    state.time = time;
    state.elapsed = 0;
    state.startedAt = time;
    state.objective = config.hud.defaultObjective;
    if (elements.startScreen) {
      elements.startScreen.classList.add('hidden');
      elements.startScreen.setAttribute('aria-hidden', 'true');
    }
    if (elements.hud) elements.hud.classList.remove('hidden');
    if (canvas) canvas.setAttribute('aria-hidden', 'false');
    for (const hook of restartHooks.slice()) {
      try {
        hook();
      } catch (_) {}
    }
    updateHUD();
    return state;
  }

  function update(dt) {
    const step = Math.min(Math.max(dt || 0, config.timing.minDelta), config.timing.maxDelta);
    state.time += step;
    if (state.phase === 'start') {
      // Gentle camera sway on the start screen.
      const t = state.time;
      camera.position.x = startCamPos.x + Math.sin(t * 0.18) * 1.6;
      camera.position.y = startCamPos.y + Math.sin(t * 0.27) * 0.35;
      camera.position.z = startCamPos.z;
      camera.lookAt(startCamTarget);
    } else if (state.phase === 'exploring' || state.phase === 'duel') {
      state.elapsed += step;
      state.playTime = (Number(state.playTime) || 0) + step;
    }
  }

  function render() {
    if (renderer && scene && camera) renderer.render(scene, camera);
  }

  if (elements.startButton) {
    elements.startButton.addEventListener('click', start);
  }

  showStartScreen();
  updateHUD();

  return {
    start,
    restart,
    update,
    render,
    state,
    world,
    sun,
    hemi,
    elements,
    updateHUD,
    refreshObjective,
    getObjective: refreshObjective,
    recordReward,
    recordDefeat,
    enterVictory,
    getVictoryStats,
    debugWinBoss,
    setVictoryHandler,
    onRestart,
    setBossLighting,
    getLightingState,
  };
}

export default createGame;

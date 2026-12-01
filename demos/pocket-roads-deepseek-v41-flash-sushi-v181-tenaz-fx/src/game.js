// Race state machine: ready -> driving -> paused/resumed -> finished.
// The clock starts on the first throttle input (R10), checkpoints are counted
// along the route (R12), and each distinct collision adds exactly two seconds
// (R14). The vehicle itself is stepped here so the real loop and the debug
// surface share one code path.
import { CHECKPOINT_M, MEDALS, ROUTE_LENGTH_M } from './config.js';
import { stepVehicle, collisionEvents } from './vehicle.js';
import { loadBest, saveBest } from './storage.js';

// Live snapshot shared with the debug surface (window.__pocketRoads.state()).
export const gameState = {
  state: 'ready',
  elapsed: 0,
  distance: 0,
  checkpoint: 0,
  penalties: 0,
  paused: false,
  finished: false,
  pauseReason: null,
};

export function createGame(deps = {}) {
  const vehicle = deps.vehicle || null;
  const hud = deps.hud || null;
  const onFinish = typeof deps.onFinish === 'function' ? deps.onFinish : null;
  const getMode = typeof deps.getMode === 'function' ? deps.getMode : () => 'virtual';
  const routeLength = Number(deps.routeLength) || ROUTE_LENGTH_M;
  const checkpoints = (Array.isArray(deps.checkpoints) ? deps.checkpoints : CHECKPOINT_M).slice();

  let state = 'ready';
  let elapsed = 0;
  let distance = 0;
  let checkpoint = 0;
  let penalties = 0;
  let pauseReason = null;
  let processedEvents = collisionEvents.length;

  function publish() {
    gameState.state = state;
    gameState.elapsed = elapsed;
    gameState.distance = distance;
    gameState.checkpoint = checkpoint;
    gameState.penalties = penalties;
    gameState.paused = state === 'paused';
    gameState.finished = state === 'finished';
    gameState.pauseReason = state === 'paused' ? pauseReason : null;
  }

  function countCheckpoints(distanceM) {
    let passed = 0;
    for (const mark of checkpoints) {
      if (distanceM >= mark) passed += 1;
    }
    return passed;
  }

  function syncHud() {
    if (!hud) return;
    hud.update({
      speed: vehicle ? vehicle.speed : 0,
      elapsed,
      distance,
      checkpoint,
    });
  }

  // Each new entry in the shared collision array is a distinct collision; the
  // vehicle already dedupes by hazard id, so this adds two seconds once each.
  function consumeCollisions() {
    if (processedEvents > collisionEvents.length) processedEvents = collisionEvents.length;
    for (let i = processedEvents; i < collisionEvents.length; i += 1) {
      if (state === 'driving') {
        penalties += 1;
        elapsed += 2;
      }
    }
    processedEvents = collisionEvents.length;
  }

  // R15: gold at 1:55 (115 s) or faster, silver at 2:15 (135 s) or faster,
  // bronze for any slower time.
  function medalFor(seconds) {
    if (seconds <= MEDALS.gold) return 'gold';
    if (seconds <= MEDALS.silver) return 'silver';
    return 'bronze';
  }

  function finish() {
    if (state === 'finished') return;
    state = 'finished';
    const medal = medalFor(elapsed);
    // R20: a personal best is kept separately for physical and virtual mode.
    const mode = getMode() === 'physical' ? 'physical' : 'virtual';
    const previousBest = loadBest(mode);
    if (previousBest === null || elapsed < previousBest) saveBest(mode, elapsed);
    const best = loadBest(mode);
    publish();
    syncHud();
    if (hud && typeof hud.showResult === 'function') {
      hud.showResult({ medal, time: elapsed, best, mode });
    }
    if (onFinish) onFinish({ elapsed, distance, checkpoint, penalties, medal, best, mode });
  }

  // Debug/test helper: force a finish at a given elapsed time without driving
  // the whole route (the result and medal logic stay exactly the same).
  function finishAt(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    elapsed = value;
    distance = routeLength;
    checkpoint = checkpoints.length;
    state = 'driving';
    finish();
    publish();
    syncHud();
    return gameState;
  }

  function start() {
    if (state === 'ready' || state === 'paused') {
      state = 'driving';
      pauseReason = null;
      publish();
    }
    return state;
  }

  // R18: the reason is kept so the UI can tell an automatic background pause
  // ('visibility') from a deliberate one ('manual').
  function pause(reason = 'manual') {
    if (state === 'driving') {
      state = 'paused';
      pauseReason = typeof reason === 'string' && reason ? reason : 'manual';
      publish();
    }
    return state;
  }

  function resume() {
    if (state === 'paused') {
      state = 'driving';
      pauseReason = null;
      publish();
    }
    return state;
  }

  function togglePause() {
    return state === 'paused' ? resume() : pause('manual');
  }

  function reset() {
    state = 'ready';
    elapsed = 0;
    distance = 0;
    checkpoint = 0;
    penalties = 0;
    pauseReason = null;
    processedEvents = collisionEvents.length;
    if (hud && typeof hud.hideResult === 'function') hud.hideResult();
    publish();
    syncHud();
    return gameState;
  }

  function restart() {
    if (vehicle) {
      vehicle.distance = 0;
      vehicle.lateral = 0;
      vehicle.speed = 0;
      vehicle.heading = 0;
      vehicle.throttle = 0;
      vehicle.brake = 0;
      vehicle.steer = 0;
      vehicle.collisions.clear();
    }
    collisionEvents.length = 0;
    return reset();
  }

  // R16/R17: replay is a restart that also clears the finish panel, without
  // reloading the page.
  function replay() {
    return restart();
  }

  function update(dt, inputs = {}) {
    const delta = Math.max(0, Number(dt) || 0);
    const controls = inputs || {};
    const throttle = Math.max(0, Number(controls.throttle) || 0);

    if (state === 'ready' && throttle > 0) start();

    if (state === 'ready' || state === 'driving') {
      if (vehicle) stepVehicle(vehicle, delta, controls);
      if (state === 'driving') elapsed += delta;
      consumeCollisions();
      if (vehicle) {
        distance = Math.min(Math.max(vehicle.distance, 0), routeLength);
        checkpoint = countCheckpoints(distance);
        if (distance >= routeLength) finish();
      }
    }

    publish();
    syncHud();
    return gameState;
  }

  publish();
  if (hud && typeof hud.setReplayHandler === 'function') hud.setReplayHandler(replay);
  return {
    update,
    start,
    pause,
    resume,
    togglePause,
    reset,
    restart,
    replay,
    finishAt,
    medalFor,
    getState: () => state,
    getPauseReason: () => pauseReason,
    state: () => gameState,
  };
}

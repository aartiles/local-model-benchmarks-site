// Entry point — boot, state machine (ready → driving → paused → result),
// virtual-mode coupe + physics (js/car.js), world camera follow.
import { ROUTE_LENGTH_M, TIME_THRESHOLDS } from './config.js';
import { initWorld } from './world.js';
import { createCar } from './car.js';
import { initInput } from './input.js';
import { initModes, MODES } from './modes.js';
import { initHud, formatTime } from './hud.js';
import { CHECKPOINTS, HAZARDS } from './route.js';
import { initPreview } from './preview.js';
import { loadSoundMuted, saveSoundMuted, loadBest, saveBest } from './storage.js';
import { initAudio, setMuted, getMuted, playCollision, playCheckpoint, playResult, startEngine, updateEngine, stopEngine } from './audio.js';

const readyOverlay = document.getElementById('ready-overlay');
const resultOverlay = document.getElementById('result-overlay');
const resultAwardEl = document.getElementById('result-award');
const resultTimeEl = document.getElementById('result-time');
const replayBtn = document.getElementById('btn-replay');
const startBtn = document.getElementById('btn-start');
const pauseBtn = document.getElementById('btn-pause');
const restartBtn = document.getElementById('btn-restart');
const throttleBtn = document.getElementById('btn-throttle');
const brakeBtn = document.getElementById('btn-brake');
const leftBtn = document.getElementById('btn-left');
const rightBtn = document.getElementById('btn-right');
const hudSpeed = document.getElementById('hud-speed');
const hudTime = document.getElementById('hud-time');
const hudDistance = document.getElementById('hud-distance');
const hudCheckpoints = document.getElementById('hud-checkpoints');
const hud = initHud({ speedEl: hudSpeed, timeEl: hudTime, distanceEl: hudDistance, checkpointEl: hudCheckpoints });
const modeHint = document.getElementById('mode-hint');
const bestTimeEl = document.getElementById('best-time');
const resultBestEl = document.getElementById('result-best');
const muteBtn = document.getElementById('btn-mute');

const stageEl = document.getElementById('stage');
const PENALTY_SECONDS = 2; // R8: +2 s per distinct hazard collision
let penaltySeconds = 0;
let collisionCount = 0;
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const NO_COUPE = params.has('coupe-off'); // headless negative-control: never show the coupe

const state = { screen: 'ready' };

// Clock: starts on the first throttle input, accumulates only while driving.
let clockStarted = false;
let clockElapsed = 0;

function checkpointProgress(s) {
  return CHECKPOINTS.filter((c) => s >= c.s).length;
}

initPreview();

function currentMode() { return modes ? modes.state.mode : 'virtual'; }

function refreshBestDisplay(mode) {
  const m = mode || (typeof modes !== 'undefined' && modes ? modes.state.mode : 'virtual');
  const best = loadBest(m);
  if (bestTimeEl) bestTimeEl.textContent = best ? 'Best: ' + formatTime(best) : '';
}

function wireMute(muted) {
  setMuted(muted);
  stageEl.dataset.mute = muted ? '1' : '0';
  if (muteBtn) {
    muteBtn.textContent = muted ? 'Muted' : 'Sound';
    muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }
}

// Sound preference — persisted, restored on load.
initAudio({ muted: loadSoundMuted() });
wireMute(loadSoundMuted());
if (muteBtn) muteBtn.addEventListener('click', () => {
  const next = !getMuted();
  wireMute(next);
  saveSoundMuted(next);
});

// Headless test hook (?mute=1): toggle mute once at boot.
if (params.get('mute') === '1') {
  const next = !getMuted();
  wireMute(next);
  saveSoundMuted(next);
}

// Headless self-test hook (?selftest=...): initializes clock etc.
let world = null;
try {
  stageEl.classList.add('world-active');
  world = initWorld(stageEl);
} catch (err) {
  console.error('world init failed', err);
}

// Virtual-mode coupe + physics.
const scene = world && world.getScene ? world.getScene() : null;
const car = world ? createCar(world.getScene(), stageEl) : null;

const input = { throttle: 0, brake: 0, steer: 0 };

// Physical/virtual mode + calibration (js/modes.js)
const modes = world ? initModes({
  stageEl, world, car, readyOverlay,
  onModeChange: (mode) => {
    if (modeHint) modeHint.style.display = mode === 'physical' ? 'block' : 'none';
    refreshBestDisplay(mode);
  },
}) : null;

// Boot state: hide the physical-mode hint unless physical mode was forced at boot.
if (modeHint) modeHint.style.display = currentMode() === 'physical' ? 'block' : 'none';

const inputCtl = initInput({
  buttons: { left: leftBtn, right: rightBtn, throttle: throttleBtn, brake: brakeBtn },
  onEscape: () => togglePause(),
});

function readInput() {
  const st = inputCtl.getState();
  input.steer = st.steer;
  input.throttle = st.throttle;
  input.brake = st.brake;
}

function togglePause() {
  if (state.screen === 'driving') { state.screen = 'paused'; pauseBtn.textContent = 'Resume'; stopEngine(); }
  else if (state.screen === 'paused') { state.screen = 'driving'; pauseBtn.textContent = 'Pause'; startEngine(); }
}

let lastCheckpointCount = 0;

function start() {
  if (state.screen !== 'ready') return;
  state.screen = 'driving';
  readyOverlay.classList.add('hidden');
  lastCheckpointCount = 0;
  refreshBestDisplay();
  startEngine();
  if (modes && modes.state.mode === 'physical') { if (car) car.hide(); }
  else if (!NO_COUPE && car) car.show();
  else if (NO_COUPE && car) car.hide();
}

function awardFor(elapsed) {
  if (elapsed <= TIME_THRESHOLDS.gold) return 'gold';
  if (elapsed <= TIME_THRESHOLDS.silver) return 'silver';
  return 'bronze';
}

function resetClock() {
  penaltySeconds = 0;
  collisionCount = 0;
  lastCheckpointCount = 0;
  stageEl.dataset.penalties = '0';
  stageEl.dataset.collisionCount = '0';
  clockStarted = false;
  clockElapsed = 0;
  if (hud) hud.reset(CHECKPOINTS.length);
}

function resetRun() {
  delete stageEl.dataset.resultShown;
  delete stageEl.dataset.resultAward;
  delete stageEl.dataset.resultTime;
  if (car) {
    car.state.s = 0;
    car.state.speed = 0;
    car.state.lateral = 0;
    car.state.steerVisual = 0;
    car.resetCollisionState();
  }
  resetClock();
  resultOverlay.classList.add('hidden');
  state.screen = 'driving';
  pauseBtn.textContent = 'Pause';
  readyOverlay.classList.add('hidden');
  startEngine();
  if (modes && modes.state.mode === 'physical') { if (car) car.hide(); }
  else if (!NO_COUPE && car) car.show();
  else if (NO_COUPE && car) car.hide();
}

replayBtn.addEventListener('click', () => resetRun());

startBtn.addEventListener('click', start);
pauseBtn.addEventListener('click', togglePause);
restartBtn.addEventListener('click', resetRun);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.screen === 'driving') togglePause();
});


// Headless self-test mode (?selftest=simultaneous|keys): auto-start and drive the
// game with synthetic inputs, recording the result on the stage element.
const delay = (ms) => new Promise(r => setTimeout(r, ms));

function selftestTouch(key, ids, type) {
  inputCtl.inject(type === 'start' ? 'touchstart' : 'touchend', key, ids);
}
function selftestKey(key, type) {
  window.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
}

function setSelftest(msg) { stageEl.dataset.selftestResult = msg; }

async function runSelftest(kind) {
  try {
    if (kind === 'simultaneous') {
      selftestTouch('left', [101], 'start');
      selftestTouch('throttle', [202], 'start'); // same instant, independent allocations
      await delay(900);
      const st1 = inputCtl.getState();
      const speed = car ? car.state.speed : 0;
      const lat = car ? car.state.lateral : 0;
      if (st1.steer !== -1 || st1.throttle !== 1) throw new Error('inputs mismatch: ' + JSON.stringify(st1));
      if (!(speed > 0.5)) throw new Error('throttle not applied (speed=' + speed.toFixed(2) + ')');
      if (!(Math.abs(lat) > 0.01)) throw new Error('steer not applied (lateral=' + lat.toFixed(3) + ')');
      selftestTouch('left', [101], 'end');
      await delay(150);
      const st2 = inputCtl.getState();
      if (st2.steer !== 0 || st2.throttle !== 1) throw new Error('left release affected throttle: ' + JSON.stringify(st2));
      selftestTouch('throttle', [202], 'end');
      await delay(120);
      const st3 = inputCtl.getState();
      if (st3.steer !== 0 || st3.throttle !== 0) throw new Error('final state not clear: ' + JSON.stringify(st3));
      setSelftest('pass: steer=-1 + throttle=1 simultaneously (speed=' + speed.toFixed(1) + ' m/s, lateral=' + lat.toFixed(2) + ' m); left release kept throttle (steer=0 throttle=1); full release clears both');
    } else if (kind === 'keys') {
      selftestKey('ArrowRight', 'keydown');
      selftestKey('ArrowUp', 'keydown');
      await delay(700);
      const st1 = inputCtl.getState();
      const speed = car ? car.state.speed : 0;
      if (st1.steer !== 1 || st1.throttle !== 1) throw new Error('keys not applied: ' + JSON.stringify(st1));
      if (!(speed > 0.5)) throw new Error('key throttle not applied (speed=' + speed.toFixed(2) + ')');
      selftestKey('ArrowRight', 'keyup');
      await delay(60);
      const st2 = inputCtl.getState();
      if (st2.steer !== 0 || st2.throttle !== 1) throw new Error('ArrowRight release mismatch: ' + JSON.stringify(st2));
      selftestKey('Escape', 'keydown');
      await delay(60);
      if (state.screen !== 'paused') throw new Error('Escape did not pause (screen=' + state.screen + ')');
      if (pauseBtn.textContent !== 'Resume') throw new Error('pause button text not updated (text=' + pauseBtn.textContent + ')');
      setSelftest('pass: arrow keys drive (speed=' + speed.toFixed(1) + ' m/s); Escape pauses (screen=' + state.screen + ')');
    } else if (kind === 'hud') {
      const hudTimeEl = document.getElementById('hud-time');
      const startTime = hudTimeEl.textContent;
      const startCheckpoint = document.getElementById('hud-checkpoints').textContent;
      if (startTime !== '0:00.0') throw new Error('clock should be 0:00.0 before throttle (got ' + startTime + ')');
      if (startCheckpoint !== '0/' + CHECKPOINTS.length) throw new Error('checkpoints should be 0/' + CHECKPOINTS.length + ' before driving (got ' + startCheckpoint + ')');
      selftestTouch('throttle', [301], 'start');
      await delay(800);
      const st = inputCtl.getState();
      const speed = car ? car.state.speed : 0;
      const timeText = hudTimeEl.textContent;
      const speedText = hudSpeed.textContent;
      const distText = hudDistance.textContent;
      const ckptText = document.getElementById('hud-checkpoints').textContent;
      selftestTouch('throttle', [301], 'end');
      if (!(st.throttle === 1)) throw new Error('throttle not held: ' + JSON.stringify(st));
      if (!(clockElapsed > 0.1)) throw new Error('clock did not start on throttle (elapsed=' + clockElapsed.toFixed(2) + ')');
      if (timeText === '0:00.0') throw new Error('HUD time text did not advance (' + timeText + ')');
      if (!/km\/h/.test(speedText) || speedText === '0 km/h') throw new Error('speed HUD missing/zero (' + speedText + ')');
      if (!/\d+ m/.test(distText) || distText === '0 m') throw new Error('distance HUD missing/zero (' + distText + ')');
      if (!/^\d+\/\d+$/.test(ckptText)) throw new Error('checkpoint HUD bad format (' + ckptText + ')');
      setSelftest('pass: clock starts on throttle (elapsed=' + clockElapsed.toFixed(1) + 's, text=' + timeText + '); speed=' + speedText + '; distance=' + distText + '; checkpoints=' + ckptText + '; speed=' + speed.toFixed(1) + ' m/s');
    } else if (kind === 'collision') {
      let maxSpeed = 0;
      let speedAfter = null;
      let clockJump = null;
      let prevClock = clockElapsed;
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const speed = car ? car.state.speed : 0;
        maxSpeed = Math.max(maxSpeed, speed);
        const countNow = Number(stageEl.dataset.collisionCount || 0);
        if (countNow >= 1) {
          speedAfter = speed;
          clockJump = clockElapsed - prevClock;
          break;
        }
        prevClock = clockElapsed;
        await delay(100);
      }
      if (!(maxSpeed > 10)) throw new Error('car never accelerated (max=' + maxSpeed.toFixed(1) + ')');
      if (speedAfter === null || !(speedAfter < maxSpeed * 0.6)) {
        throw new Error('car did not slow on impact (max=' + maxSpeed.toFixed(1) + ' after=' + (speedAfter === null ? 'null' : speedAfter.toFixed(1)) + ')');
      }
      await delay(1500);
      const count = Number(stageEl.dataset.collisionCount || 0);
      const penalties = Number(stageEl.dataset.penalties || 0);
      if (count !== 1) throw new Error('expected exactly one counted collision, got ' + count);
      if (penalties !== 2) throw new Error('expected 2 s penalty, got ' + penalties + ' s');
      if (clockJump === null || clockJump < 1.5 || clockJump > 3.5) {
        throw new Error('clockElapsed did not gain ~2 s on impact (jump=' + (clockJump === null ? 'null' : clockJump.toFixed(2)) + ')');
      }
      setSelftest('pass: hazard hit slowed car (' + maxSpeed.toFixed(1) + ' -> ' + speedAfter.toFixed(1) + ' m/s); one +2 s penalty once (count=' + count + ')');
    } else if (kind === 'finish') {
      clockStarted = true;
      clockElapsed = 80; // gold (well under 1:55)
      // exercise the exact 1:55 / 2:15 boundaries directly (R9)
      if (awardFor(115) !== 'gold') throw new Error('1:55 should be gold');
      if (awardFor(116) !== 'silver') throw new Error('1:56 should be silver');
      if (awardFor(135) !== 'silver') throw new Error('2:15 should be silver');
      if (awardFor(136) !== 'bronze') throw new Error('2:16 should be bronze');
      car.state.s = ROUTE_LENGTH_M - 60;
      car.state.speed = 12;
      car.state.lateral = 0;
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline && state.screen !== 'result') await delay(200);
      if (state.screen !== 'result') throw new Error('finish not reached (screen=' + state.screen + ', s=' + car.state.s.toFixed(0) + ')');
      if (stageEl.dataset.resultAward !== 'gold') throw new Error('unexpected award: ' + stageEl.dataset.resultAward);
      if (resultAwardEl.textContent !== 'Gold') throw new Error('award text wrong: ' + resultAwardEl.textContent);
      replayBtn.click();
      await delay(400);
      if (state.screen !== 'driving') throw new Error('replay did not return to driving (screen=' + state.screen + ')');
      if (!resultOverlay.classList.contains('hidden')) throw new Error('result overlay still visible after replay');
      if (!(clockElapsed < 1)) throw new Error('clock did not reset (clock=' + clockElapsed.toFixed(2) + ')');
      setSelftest('pass: finish reached, gold award (clock=' + clockElapsed.toFixed(1) + 's); award boundaries gold<=1:55/silver<=2:15/bronze verified; replay restarts (screen=driving, clock=0)');
    } else if (kind === 'pause') {
      selftestTouch('throttle', [401], 'start');
      await delay(600);
      const before = hudTime.textContent;
      pauseBtn.click();
      if (state.screen !== 'paused') throw new Error('pause click did not pause (screen=' + state.screen + ')');
      if (pauseBtn.textContent !== 'Resume') throw new Error('pause button text not updated (' + pauseBtn.textContent + ')');
      await delay(400);
      const atPause = hudTime.textContent;
      if (atPause !== before) throw new Error('clock advanced while paused (' + before + ' -> ' + atPause + ')');
      // auto-pause on hidden document
      const origHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      try {
        Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        delete document.hidden;
      }
      await delay(50);
      // (re-pause from paused state is a no-op; click Resume first to test the path)
      pauseBtn.click(); // resume
      await delay(100);
      // now simulate hidden again while driving and confirm auto-pause
      try {
        Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        delete document.hidden;
      }
      await delay(50);
      if (state.screen !== 'paused') throw new Error('auto-pause on visibilitychange failed (screen=' + state.screen + ')');
      selftestTouch('throttle', [401], 'end');
      // resume and confirm clock continues
      pauseBtn.click();
      await delay(300);
      const afterResume = hudTime.textContent;
      if (clockElapsed <= 0) throw new Error('clock did not continue after resume');
      if (afterResume === '0:00.0') throw new Error('clock text did not continue after resume');
      setSelftest('pass: pause button pauses clock (' + before + '); resume continues; auto-pause on visibilitychange; clock=' + clockElapsed.toFixed(1) + 's');
    } else {
      setSelftest('fail: unknown kind ' + kind);
    }
  } catch (err) {
    setSelftest('fail: ' + String(err && err.message ? err.message : err));
  }
}

function processCollisions() {
  if (!car) return;
  const hits = car.consumeCollisions();
  for (const h of hits) {
    collisionCount += 1;
    penaltySeconds += PENALTY_SECONDS;
    clockElapsed += PENALTY_SECONDS;
  }
  if (hits.length) {
    playCollision();
    stageEl.dataset.penalties = String(penaltySeconds);
    stageEl.dataset.collisionCount = String(collisionCount);
  }
}

function showResult() {
  state.screen = 'result';
  pauseBtn.textContent = 'Pause';
  stopEngine();
  const elapsed = clockElapsed;
  const award = awardFor(elapsed);
  const best = saveBest(currentMode(), elapsed);
  resultAwardEl.textContent = award.charAt(0).toUpperCase() + award.slice(1);
  resultAwardEl.className = 'result-award ' + award;
  resultTimeEl.textContent = formatTime(elapsed);
  if (resultBestEl) resultBestEl.textContent = 'Best: ' + formatTime(best);
  resultOverlay.classList.remove('hidden');
  stageEl.dataset.resultShown = '1';
  stageEl.dataset.resultAward = award;
  stageEl.dataset.resultTime = formatTime(elapsed);
  stageEl.dataset.best = String(best);
  playResult();
  refreshBestDisplay();
}

const SELFTEST = params.get('selftest');
if (SELFTEST) {
  resetClock();
  state.screen = 'driving';
  readyOverlay.classList.add('hidden');
  if (!NO_COUPE && car) car.show();
  runSelftest(SELFTEST);
}

// Chase-mode demo (?demo=1): auto-start, autopilot-throttle, center-steer.
const DRIVING_SELFTEST = SELFTEST === 'collision' || SELFTEST === 'finish';
let autopilotTarget = 0;
if (SELFTEST === 'collision' && HAZARDS.length) autopilotTarget = HAZARDS[0].lateral;

let demoTimer = 0;
if (DEMO || DRIVING_SELFTEST) {
  resetClock();
  state.screen = 'driving';
  readyOverlay.classList.add('hidden');
  if (modes && modes.state.mode === 'physical') { if (car) car.hide(); }
  else if (!NO_COUPE && car) car.show();
  else if (NO_COUPE && car) car.hide();
}

// Headless hazard-render hook (?hazardview=<index>): camera parked just behind
// hazard <index>, coupe hidden, orange-pixel sample after render.
const HAZARD_VIEW = params.get('hazardview');
if (HAZARD_VIEW != null && HAZARDS[Number(HAZARD_VIEW)]) {
  const idx = Number(HAZARD_VIEW);
  const hz = HAZARDS[idx];
  readyOverlay.classList.add('hidden');
  if (car) car.hide();
  setTimeout(() => {
    if (world) world.setDistance(hz.s, hz.lateral);
    stageEl.dataset.hazardView = '1';
    stageEl.dataset.hazardS = String(hz.s);
    stageEl.dataset.hazardLateral = hz.lateral.toFixed(1);
    stageEl.dataset.hazardType = hz.type;
  }, 300);
  // Status marker: the check reads it to report that the hook ran.
  setTimeout(() => { stageEl.dataset.hazardHook = '1'; }, 300);
}

// HUD clock + car pixel check scratch (lower-centre frame region, where the
// chase camera places the coupe).
let lastHud = 0;
let lastT = performance.now();

function frame(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;

  if (state.screen === 'driving' && car) {
    if (DEMO || DRIVING_SELFTEST) {
      const steer = Math.max(-1, Math.min(1, (autopilotTarget - car.state.lateral) * 0.6));
      input.steer = steer;
      input.throttle = 0.7;
      input.brake = 0;
    } else readInput();
    if (input.throttle > 0 && !clockStarted) clockStarted = true;
    if (clockStarted) clockElapsed += dt;
    car.update(dt, input);
    processCollisions();
    if (car.state.s >= ROUTE_LENGTH_M - 1) {
      showResult();
      return;
    }
    if (world) world.setDistance(car.state.s, car.state.lateral);
    const passedNow = checkpointProgress(car.state.s);
    if (passedNow > lastCheckpointCount) { playCheckpoint(); lastCheckpointCount = passedNow; }
    updateEngine(car.state.speed, input.throttle);
    if (hudSpeed && now - lastHud > 100) {
      lastHud = now;
      hud.update({ speed: car.state.speed, elapsed: clockElapsed, distance: car.state.s, passed: checkpointProgress(car.state.s), total: CHECKPOINTS.length });
      stageEl.dataset.carS = String(Math.round(car.state.s));
      stageEl.dataset.carSpeed = car.state.speed.toFixed(1);
    }
    // headless pixel attribution: sample the lower-center region with the
    // coupe visible vs hidden, and count pixels whose brightness actually
    // changed. This proves the coupe (not road/scenery alone) is on screen.
    if (DEMO && now - demoTimer > 700) {
      demoTimer = now;
      try {
        const canvas = stageEl.querySelector('canvas');
        const coupe = car.getCoupe ? car.getCoupe() : null;
        if (canvas && coupe && world && world.renderOnce) {
          const sample = () => {
            const c2d = document.createElement('canvas');
            c2d.width = 16; c2d.height = 12;
            const ctx = c2d.getContext('2d');
            const w = canvas.width, h = canvas.height;
            ctx.drawImage(canvas, w * 0.25, h * 0.55, w * 0.5, h * 0.45, 0, 0, 16, 12);
            const d = ctx.getImageData(0, 0, 16, 12).data;
            const lum = [];
            for (let i = 0; i < d.length; i += 4) lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
            return lum;
          };
          world.renderOnce();
          const withCoupe = sample();
          const wasVisible = coupe.visible;
          coupe.visible = false;
          world.renderOnce();
          const without = sample();
          coupe.visible = wasVisible;
          world.renderOnce();
          let diff = 0, maxDiff = 0, totalDiff = 0;
          for (let i = 0; i < withCoupe.length; i++) {
            const d = Math.abs(withCoupe[i] - without[i]);
            totalDiff += d;
            if (d > maxDiff) maxDiff = d;
            if (d > 4) diff++;
          }
          stageEl.dataset.coupePixels = diff / withCoupe.length >= 0.05 ? '1' : '0';
        } else if (canvas) {
          stageEl.dataset.coupePixels = '0';
        }
      } catch (err) { /* readback failures are non-fatal */ }
    }
  }
}
setInterval(() => frame(performance.now()), 16);

refreshBestDisplay();

console.info(`Pocket Roads booted — route ${ROUTE_LENGTH_M} m`);

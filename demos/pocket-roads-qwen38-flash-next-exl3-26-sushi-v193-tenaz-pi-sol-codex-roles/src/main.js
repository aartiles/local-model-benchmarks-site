// Entry module. Wires the static shell: stage selection, play area,
// calibration save, pause and result regions. The 3D scene is created
// lazily on mode selection (WebGL setup stays behind that choice), and
// mode selection also starts the browser frame loop (T006bb): each
// requestAnimationFrame tick advances the race on a fixed 1/60 s
// simulation clock from the held controls, draws the race pose and
// syncs the HUD.

import { stage } from './stage.js';
import { createScene } from './scene.js';
import { createRace } from './race.js';
import { bindInput } from './input.js';
import { loadSettings, saveSettings } from './settings.js';
import { updateCamera } from './camera.js';
import { createRaceAudio } from './audio.js';

const SCREENS = ['preview-screen', 'play-screen', 'pause-screen', 'result-screen'];

// Frame-clock constants (R17/R18/R24).
// FIXED_DT — the simulation always advances in exact 1/60 s steps, so
// the race stays deterministic regardless of display refresh rate.
// MAX_FRAME_DT — a single frame's wall-clock delta is clamped to this
// many seconds before it enters the accumulator: after a long gap
// (tab hidden, debugger pause) the run loses at most this much
// simulated time instead of teleporting or stalling the loop.
// CLOCK_EPS — rounding tolerance for the accumulator comparison, far
// below any value the HUD displays (time shows 0.01 s, speed 1 km/h,
// distance 1 m). Fixture timestamps built as base + k*(1/60) can land
// a few ULPs short of one step; the tolerance keeps that tick at
// exactly one step, and the remainder is kept valid (zeroed) when it
// rounds up rather than leaving a negative sliver.
const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.25;
const CLOCK_EPS = 1e-9;

// Physical camera (R13, T008): the anchored view from src/camera.js,
// at its default eye distance and eye height above the road plane.
const PHYSICAL_DISTANCE = 6;
const PHYSICAL_EYE_HEIGHT = 1.5;

export function init(doc) {
  const screens = new Map();
  for (const id of SCREENS) {
    const el = doc.getElementById(id);
    if (el) screens.set(id, el);
  }

  let activeScreen = 'preview-screen';
  let currentMode = null;
  let scene3d = null;
  let sceneCanvas = null;
  let lastPose = stage.poseAt(0);
  let race = null; // created on mode selection (R24 ready state)
  let inputBinding = null;
  let loopRunning = false;
  let rafId = 0;
  let lastTs = null;   // last frame timestamp (ms); null = no baseline yet
  let accumulator = 0; // seconds of un-stepped frame time
  // Finish boundary (T010, R23): each completed run is presented once.
  // Set when the result screen is shown for the current race; cleared
  // by restart() so the next run can finish again.
  let finishShown = false;

  // Placement calibration (R11/R12). The anchor is the marker centre
  // in play-area normalized coordinates ([0,1] both axes). It starts
  // at the restored (or default) saved value; dragging in the play
  // area moves it; Save placement persists it. T008 consumes the
  // normalized anchor through the controller's `anchor` getter.
  //
  // The saved anchor is the camera's reference for the whole run (R13),
  // so it is only editable while the setup is open and the race has not
  // started (T050, R11/R12/R13): see placementEditable().
  const playArea = doc.getElementById('play-area');
  const marker = doc.getElementById('placement-marker');
  const calibrationBar = doc.getElementById('calibration-bar');
  const calibrationHint = doc.getElementById('calibration-hint');
  const saveCalibration = doc.getElementById('save-calibration');
  // The HUD button group (Pause/Sound) sits inside the play area; its
  // pointerdown bubbles to the placement handler (T047).
  const hudButtons = doc.getElementById('hud-buttons');
  const storedSettings = loadSettings();
  let anchor = { ...storedSettings.anchor };
  let placementActive = false;
  // Whether the driving UI currently shows the placement as locked.
  // Cached so the frame loop only touches the DOM when it changes.
  let placementLocked = false;
  const HINT_EDITABLE = 'Drag the marker to place your car, then save.';
  const HINT_LOCKED = 'Placement locked during the run — Restart to place it again.';

  // Race audio (R26/R27). The audio instance is created lazily on the
  // first mode selection — a user gesture — so no AudioContext exists
  // before the player interacts. The mute flag is restored from the
  // shared settings store at init and persisted on every toggle.
  let audio = null;
  let muted = storedSettings.mute;
  // Best completed times (R28, T045): the fastest official time per
  // mode, restored from the shared settings store at init. Physical
  // and virtual keep separate values; a finish replaces only the
  // selected mode's best, and only when its official time (driving
  // time + assessed penalty) is faster.
  let bests = { ...storedSettings.bests };
  // Race-event bookkeeping for audio cues: cues fire when the race's
  // impact / checkpoint counters move past these marks.
  let lastImpacts = 0;
  let lastCheckpoints = 0;
  let placingPointer = null;

  function applyAnchor() {
    if (!marker || !marker.style) return; // T001's stub DOM has no .style
    marker.style.left = (anchor.x * 100).toFixed(4) + '%';
    marker.style.top = (anchor.y * 100).toFixed(4) + '%';
  }
  applyAnchor();

  // Placement is editable only in physical setup with the run still at
  // ready — before the first driving frame, and again after Restart.
  // Once the run is under way (driving, paused or finished) the saved
  // anchor is the camera's reference for the contact point (R13), so a
  // stray press on the view must not move it (T050).
  function placementEditable() {
    return placementActive && !!race && race.state === 'ready';
  }

  // Reflect the lock in the driving UI: a class on the play area (the
  // marker is drawn as a fixed reference), a hint that says so, and a
  // disabled Save control. Idempotent; only writes on a change so the
  // frame loop can call it every advanced tick.
  function refreshPlacementLock() {
    const locked = placementActive && !placementEditable();
    if (locked === placementLocked) return;
    placementLocked = locked;
    if (playArea && playArea.classList) {
      playArea.classList.toggle('placement-locked', locked);
    }
    if (calibrationHint) calibrationHint.textContent = locked ? HINT_LOCKED : HINT_EDITABLE;
    if (saveCalibration) {
      saveCalibration.disabled = locked;
      saveCalibration.setAttribute('aria-disabled', locked ? 'true' : 'false');
    }
  }

  // The marker and calibration bar belong to physical setup; they are
  // shown only while a physical-mode play screen is up. The marker
  // stays on screen during driving as the locked reference point.
  function setPlacementVisible(visible) {
    placementActive = visible;
    if (playArea) playArea.classList.toggle('placement-active', visible);
    refreshPlacementLock();
  }

  function pointToAnchor(clientX, clientY) {
    if (!playArea || typeof playArea.getBoundingClientRect !== 'function') return null;
    const rect = playArea.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    const clamp = (v) => Math.min(1, Math.max(0, v));
    return {
      x: clamp((clientX - rect.left) / rect.width),
      y: clamp((clientY - rect.top) / rect.height),
    };
  }

  function movePlacement(event) {
    const a = pointToAnchor(event.clientX, event.clientY);
    if (a) {
      anchor = a;
      applyAnchor();
    }
  }

  if (playArea && typeof playArea.addEventListener === 'function') {
    playArea.addEventListener('pointerdown', (event) => {
      if (!placementEditable()) return;
      // The calibration bar (hint + Save button) and the HUD button
      // group (Pause/Sound, T047/R11/R24/R27) are chrome, not a
      // placement gesture; taps on them must not move the marker.
      // Anywhere else in the area, placement dragging stays active.
      for (const chrome of [calibrationBar, hudButtons]) {
        if (chrome && event.target !== playArea
          && chrome.contains(event.target)) return;
      }
      placingPointer = event.pointerId;
      if (typeof playArea.setPointerCapture === 'function') {
        try { playArea.setPointerCapture(event.pointerId); } catch { /* synthetic or stale pointer */ }
      }
      if (event.cancelable) event.preventDefault();
      movePlacement(event);
    });
    playArea.addEventListener('pointermove', (event) => {
      if (placingPointer === null || event.pointerId !== placingPointer) return;
      movePlacement(event);
    });
    const endPlacement = (event) => {
      if (placingPointer === null || event.pointerId !== placingPointer) return;
      placingPointer = null;
    };
    playArea.addEventListener('pointerup', endPlacement);
    playArea.addEventListener('pointercancel', endPlacement);
  }

  function sizeSceneToCanvas() {
    if (!scene3d || !sceneCanvas) return;
    const width = sceneCanvas.clientWidth || 960;
    const height = sceneCanvas.clientHeight || 600;
    sceneSize = { width, height };
    scene3d.resize(width, height);
  }

  // The canvas size the last draw used; the physical camera's view
  // rectangle (kept in step with sizeSceneToCanvas).
  let sceneSize = { width: 960, height: 600 };

  // Physical-mode camera (R13): the anchored view from src/camera.js
  // projects the current contact point under the saved anchor. The
  // ready view, live driving and resize all reach the camera through
  // this one placer, so every physical frame is the same path. The
  // anchor closure reads the live value (drags and reloads apply).
  function physicalPlacer(pose, contact) {
    updateCamera(scene3d.camera, contact, pose, {
      mode: 'physical',
      anchor,
      width: sceneSize.width,
      height: sceneSize.height,
      distance: PHYSICAL_DISTANCE,
      eyeHeight: PHYSICAL_EYE_HEIGHT,
    });
  }

  // Virtual-mode camera (R15, T028): the chase view from src/camera.js,
  // running on the same world pose the car is drawn at (the drawn
  // pose's position = race contact), so the camera follows the car
  // through driving and steering.
  function virtualPlacer(pose, contact) {
    updateCamera(scene3d.camera, contact, pose, {
      mode: 'chase',
      width: sceneSize.width,
      height: sceneSize.height,
    });
  }

  // Install the camera for the selected mode: physical gets the
  // anchored placer and hides the digital car (R14); virtual gets the
  // chase placer and shows it (R15). Visibility is mode-dependent from
  // the moment of the choice, even while the model is still loading.
  function applyCameraMode() {
    if (!scene3d) return;
    const virtual = currentMode === 'virtual';
    if (typeof scene3d.setCameraPlacer === 'function') {
      scene3d.setCameraPlacer(
        currentMode === 'physical' ? physicalPlacer : virtual ? virtualPlacer : null);
    }
    if (typeof scene3d.setCarVisible === 'function') {
      scene3d.setCarVisible(virtual);
    }
  }

  // Build the 3D stage on demand (mode selection). Returns false when
  // WebGL is unavailable (e.g. a minimal DOM without canvas contexts).
  function mountScene() {
    if (scene3d) return true;
    const canvas = doc.getElementById('game-canvas');
    if (!canvas || typeof canvas.getContext !== 'function') return false;
    try {
      scene3d = createScene(canvas, stage);
    } catch {
      return false;
    }
    sceneCanvas = canvas;
    sizeSceneToCanvas();
    // The physical camera must be in place before the first draw so
    // the ready view is already anchored (R13).
    applyCameraMode();
    // Show the ready view: the road as it looks from the start line.
    scene3d.render(stage.poseAt(0));
    if (globalThis.addEventListener) {
      globalThis.addEventListener('resize', () => {
        sizeSceneToCanvas();
        scene3d.render(lastPose);
      });
    }
    return true;
  }

  // Render one frame for a race pose ({x,y,z,forward,...} from
  // stage.poseAt / race.pose). Usable before the scene is mounted only
  // if a mode has been selected; otherwise a no-op.
  function renderPose(pose) {
    if (!scene3d) return false;
    if (pose) lastPose = pose;
    sizeSceneToCanvas();
    scene3d.render(lastPose);
    return true;
  }

  // One simulation step from the held controls. A completed throttle
  // press (onset between samples) ORs with the held getter so the clock
  // starts on the first throttle input (R17). While paused the race
  // refuses steps; the pending press is still consumed so a press made
  // before the pause boundary cannot silently start the next run's
  // clock (R24). T006c owns clear() at those boundaries.
  function advanceStep() {
    if (!race || !inputBinding) return;
    if (race.state === 'paused') {
      inputBinding.consumeThrottlePress();
      return;
    }
    const held = inputBinding.throttle;
    const press = inputBinding.consumeThrottlePress() ? 1 : 0;
    race.step(FIXED_DT, {
      throttle: Math.max(held, press),
      brake: inputBinding.brake,
      steer: inputBinding.steer,
    });
  }

  // Draw the current race pose. race.pose is the road-contact point
  // (no orientation), so the heading comes from the centerline pose at
  // the race's arc length; the drawn position matches race.pose exactly.
  // The contact rides along on the pose object so the physical camera
  // anchors it (R13) even when the car is off the centerline.
  function drawRacePose() {
    if (!race) return false;
    const contact = race.pose;
    const center = stage.poseAt(race.distance);
    return renderPose({
      x: contact.x, y: contact.y, z: contact.z,
      forward: center.forward,
      contact,
    });
  }

  // One frame-clock tick: clamp the delta, step the fixed-rate
  // simulation, then draw and sync the HUD once if anything advanced.
  // A tick whose steps leave the race unchanged (ready with no throttle,
  // paused) consumes input but draws nothing — the ready view stays the
  // single production draw until driving begins. Exposed on the
  // controller so timing checks (T006bb/T006c) can drive it with fixture
  // timestamps after stopLoop().
  // Mirror the race's audible state each advanced tick (R26): the
  // engine drone runs only while driving and tracks speed; impact and
  // checkpoint cues fire when their counters advance. Every call is
  // safe when audio is unavailable or denied (the module no-ops).
  function syncAudio() {
    if (!audio || !race) return;
    const driving = race.state === 'driving';
    if (driving && !audio.engineActive) audio.startEngine();
    if (!driving && audio.engineActive) audio.stopEngine();
    if (driving) audio.setEngineSpeed(race.speed);
    if (race.impacts > lastImpacts) audio.cue('impact');
    if (race.checkpointsPassed > lastCheckpoints) audio.cue('checkpoint');
    lastImpacts = race.impacts;
    lastCheckpoints = race.checkpointsPassed;
  }

  function frameStep(ts) {
    if (!race || !inputBinding) return 0;
    let dt = lastTs === null ? 0 : (ts - lastTs) / 1000;
    lastTs = ts;
    if (!(dt > 0)) dt = 0; // same or backwards timestamp: no advance
    if (dt > MAX_FRAME_DT) dt = MAX_FRAME_DT;
    accumulator += dt;
    let steps = 0;
    const was = { state: race.state, time: race.time, distance: race.distance };
    while (accumulator + CLOCK_EPS >= FIXED_DT) {
      // When the accumulator rounds up to exactly one step, keep the
      // remainder valid (zero) instead of a negative sliver.
      accumulator = accumulator >= FIXED_DT ? accumulator - FIXED_DT : 0;
      advanceStep();
      steps += 1;
    }
    const advanced = race.state !== was.state || race.time !== was.time ||
      race.distance !== was.distance;
    if (advanced) {
      drawRacePose();
      syncHud();
      syncAudio();
      // The ready → driving transition locks the placement (T050).
      refreshPlacementLock();
    }
    // The finish is detected at the frame boundary, after impact and
    // checkpoint accounting for the steps this tick (T023 freezes the
    // result on the step that reaches the line).
    if (race.state === 'finished') handleFinish();
    return steps;
  }

  function startLoop() {
    if (loopRunning || typeof globalThis.requestAnimationFrame !== 'function') return;
    loopRunning = true;
    lastTs = null;
    accumulator = 0;
    const tick = (ts) => {
      if (!loopRunning) return;
      frameStep(ts);
      rafId = globalThis.requestAnimationFrame(tick);
    };
    rafId = globalThis.requestAnimationFrame(tick);
  }

  // Stop the loop and reset the clock state (lastTs/accumulator).
  // This is the timing reset point later tasks (T006c pause/restart)
  // reuse: a restarted run re-baselines on its first tick.
  function stopLoop() {
    loopRunning = false;
    if (rafId && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(rafId);
    }
    rafId = 0;
    lastTs = null;
    accumulator = 0;
  }

  function showScreen(name) {
    if (!screens.has(name)) return;
    activeScreen = name;
    for (const [id, el] of screens) {
      const active = id === name;
      el.hidden = !active;
      if (active) el.classList.add('screen-active');
      else el.classList.remove('screen-active');
    }
  }

  // Extension points filled in by later tasks.
  const hooks = {
    modeSelected(mode) {},
    calibrationSaved() {},
    resumed() {},
    restarted() {},
    replayed() {},
    finished(result) {},
    controls: { left: false, right: false, throttle: false, brake: false },
  };

  // On-screen control elements, kept for bindInput's per-pointer state.
  const controlElements = {};

  for (const id of ['mode-physical', 'mode-virtual']) {
    const button = doc.getElementById(id);
    if (!button) continue;
    button.addEventListener('click', () => {
      currentMode = button.getAttribute('data-mode') ?? id.replace('mode-', '');
      showScreen('play-screen');
      setPlacementVisible(currentMode === 'physical');
      applyAnchor();
      mountScene();
      applyCameraMode();
      // Entering a mode creates the race in its ready state (R24) and
      // presents the zeroed HUD (R18) before any driving input.
      if (!race) race = createRace(stage);
      // The fresh run is at ready, so the setup is editable (T050).
      refreshPlacementLock();
      syncHud();
      // Bind the real input controls once and start the frame loop on
      // mode selection (R24): held controls step the race, draw its
      // pose and update the HUD each tick (R17/R18).
      if (!inputBinding) inputBinding = bindInput(controlElements);
      // Race audio is instantiated on this user gesture (R26): the
      // Web Audio context is created at most once, and the stored
      // mute flag is applied from the first sound.
      if (!audio) audio = createRaceAudio(muted);
      startLoop();
      hooks.modeSelected(currentMode);
    });
  }

  // The save control is fetched with the rest of the placement chrome
  // (its disabled state mirrors the placement lock, T050).
  if (saveCalibration) {
    saveCalibration.addEventListener('click', () => {
      // Persist the chosen anchor alongside the rest of the settings
      // (mute and bests keep their stored values). R12: a later
      // reload restores this position.
      const s = loadSettings();
      s.anchor = { ...anchor };
      saveSettings(s);
      // The anchored camera reads the live anchor, but a ready or
      // paused race draws no new frame: redraw the current view so the
      // saved placement shows on screen immediately (R13).
      if (scene3d && currentMode === 'physical') renderPose(lastPose);
      hooks.calibrationSaved();
    });
  }

  // Mute toggle (R27): flips the flag, applies it to the live audio
  // output immediately, and persists it through the shared settings
  // store so a reload restores the same setting.
  const muteButton = doc.getElementById('mute-toggle');
  function updateMuteButton() {
    if (!muteButton) return;
    muteButton.textContent = muted ? 'Sound: Off' : 'Sound: On';
    muteButton.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }
  function applyMute(value) {
    muted = !!value;
    if (audio) audio.setMuted(muted);
    const s = loadSettings();
    s.mute = muted;
    saveSettings(s); // anchor and bests keep their stored values
    updateMuteButton();
  }
  if (muteButton) {
    muteButton.addEventListener('click', () => applyMute(!muted));
  }
  updateMuteButton();

  for (const [id, fn] of [
    // Touch pause (R24/R34): the on-screen Pause control drives the
    // same pause() boundary as Escape and backgrounding — it only
    // pauses a driving race, clears input and stops the loop.
    ['pause-button', () => pause()],
    ['resume-button', () => resume()],
    ['restart-button', () => restart()],
    ['result-restart-button', () => restart()],
    // Replay (R23): an immediate fresh run through the same restart
    // path T006c established — race back to ready, input cleared,
    // clock re-baselined, ready view and zeroed HUD redrawn, loop
    // started — then the replay hook fires.
    ['replay-button', () => { restart(); hooks.replayed(); }],
  ]) {
    const button = doc.getElementById(id);
    if (button) button.addEventListener('click', fn);
  }

  for (const [id, key] of [
    ['control-left', 'left'],
    ['control-right', 'right'],
    ['control-throttle', 'throttle'],
    ['control-brake', 'brake'],
  ]) {
    const button = doc.getElementById(id);
    if (!button) continue;
    controlElements[key] = button;
    const set = (value) => () => { hooks.controls[key] = value; };
    button.addEventListener('pointerdown', set(true));
    button.addEventListener('pointerup', set(false));
    button.addEventListener('pointercancel', set(false));
    button.addEventListener('lostpointercapture', set(false));
  }

  // Pause / resume / restart boundaries (R10/R24/R25). Every boundary
  // clears held and pending input (so activity during the pause cannot
  // carry into play, and a key still physically down stays cleared via
  // input.js's physicallyDown tracking), stops the loop and resets the
  // timing baseline (stopLoop) so the paused interval is never caught
  // up, and moves the race state through race.pause()/resume()/
  // restart().
  function pause() {
    if (!race || !inputBinding) return;
    if (race.state !== 'driving') return; // Escape only pauses driving
    race.pause();
    inputBinding.clear();
    stopLoop();
    // The frozen clock draws no new frames, so the engine drone is
    // suspended here rather than waiting for a tick that never comes
    // (R26: no driving sound while paused or backgrounded).
    if (audio) audio.suspendDriving();
    showScreen('pause-screen');
    // A paused run keeps the placement locked (T050).
    refreshPlacementLock();
  }

  function resume() {
    if (!race || !inputBinding) return;
    if (race.state === 'paused') {
      race.resume();
      inputBinding.clear(); // drop anything that happened while paused
      showScreen('play-screen');
      startLoop();          // lastTs/accumulator were reset at pause
    }
    // Driving again: the placement stays locked for the run (T050).
    refreshPlacementLock();
    hooks.resumed();
  }

  function restart() {
    if (!race || !inputBinding) return;
    finishShown = false; // a fresh run can finish and be presented again
    race.restart();
    inputBinding.clear();
    stopLoop(); // re-baseline the clock for the fresh run
    if (audio) audio.suspendDriving();
    lastImpacts = 0;
    lastCheckpoints = 0;
    // Reset the scene pose to the start line (R24): the ready view is
    // drawn again so the play screen shows the fresh run's start.
    lastPose = stage.poseAt(0);
    renderPose(lastPose);
    syncHud();  // visible ready HUD back to zero speed/time/distance
    showScreen('play-screen');
    startLoop();
    // Back at ready: the setup path is open again (T050).
    refreshPlacementLock();
    hooks.restarted();
  }

  function finish(summaryText) {
    const summary = doc.getElementById('result-summary');
    if (summary && summaryText != null) summary.textContent = summaryText;
    showScreen('result-screen');
  }

  // Result line (R23): the official time — driving time plus the
  // assessed impact penalty, as frozen by the race at the finish —
  // with its parts and the simulation's medal.
  function formatResult(result) {
    const medal = result.medal.charAt(0).toUpperCase() + result.medal.slice(1);
    const penalty = result.penalty > 0
      ? ` (+${result.penalty.toFixed(2)} s penalty on ${result.time.toFixed(2)} s)`
      : '';
    return `Official time ${result.officialTime.toFixed(2)} s${penalty} — ` +
      `${medal} medal · Checkpoints ${result.checkpointsPassed} / ${result.checkpointCount}`;
  }

  // Finish boundary (R23): when the race reaches its terminal result,
  // present it once — stop the clock, show the result screen with the
  // official time and medal, and fire the hook (T045 persists best
  // times here). Idempotent per run; restart() re-arms it.
  function handleFinish() {
    if (finishShown || !race || race.state !== 'finished') return;
    finishShown = true;
    const result = race.result;
    recordBest(result);
    stopLoop();
    if (audio) audio.cue('finish');
    finish(formatResult(result));
    hooks.finished(result);
  }

  // Best-time persistence (R28): the fastest completed official time
  // is stored separately for physical and virtual modes. The current
  // mode's best is replaced only by a strictly faster official time —
  // penalties count, so a slower driving clock with fewer impact
  // seconds can legitimately beat a faster one — and the other
  // mode's best is never touched. Written through the shared settings
  // store (anchor/mute keep their stored values) so a reload
  // restores both.
  function recordBest(result) {
    if (!result || !currentMode) return;
    const official = result.officialTime;
    if (typeof official !== 'number' || !Number.isFinite(official) || official <= 0) return;
    const best = bests[currentMode];
    if (best !== null && best !== undefined && official >= best) return;
    bests[currentMode] = official;
    const s = loadSettings();
    s.bests = { ...s.bests, [currentMode]: official };
    saveSettings(s);
  }

  // HUD sync path (R18): mirror the race's read-only observations into
  // the HUD fields. Speed arrives in km/h; the race reports m/s, so
  // callers pass the converted value. T006bb's loop calls this each
  // tick; T010 owns live checkpoint progress through the same path.
  function syncHud() {
    if (!race) return false;
    setHud({
      speed: race.speed * 3.6,
      time: race.time,
      distance: race.distance,
      checkpoints: { passed: race.checkpointsPassed, total: race.checkpointCount },
    });
    return true;
  }

  function setHud({ speed, time, distance, checkpoints }) {
    if (speed != null) {
      const el = doc.getElementById('hud-speed');
      if (el) el.textContent = Math.round(speed) + ' km/h';
    }
    if (time != null) {
      const el = doc.getElementById('hud-time');
      if (el) el.textContent = time.toFixed(2) + ' s';
    }
    if (distance != null) {
      const el = doc.getElementById('hud-distance');
      if (el) el.textContent = Math.round(distance) + ' m';
    }
    if (checkpoints != null) {
      const el = doc.getElementById('hud-checkpoints');
      if (el) el.textContent = checkpoints.passed + ' / ' + checkpoints.total;
    }
  }

  // Escape pauses driving (R10). It never resumes: repeated keydowns
  // (fresh or OS auto-repeat from a held Escape) while paused leave the
  // race paused; resume goes through the Resume control. Repeats are
  // ignored so a held Escape cannot even re-enter pause().
  const win = (typeof doc.defaultView === 'object' && doc.defaultView)
    ? doc.defaultView
    : (typeof globalThis === 'object' ? globalThis : null);
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('keydown', (event) => {
      if (event.code !== 'Escape' && event.key !== 'Escape') return;
      if (event.repeat) return;
      pause();
    });
  }

  // Auto-pause when the document goes into the background (R25).
  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) pause();
    });
  }

  showScreen('preview-screen');

  return {
    hooks,
    showScreen,
    pause,
    resume,
    restart,
    finish,
    setHud,
    renderPose,
    mountScene,
    get mode() { return currentMode; },
    get activeScreen() { return activeScreen; },
    get scene() { return scene3d; },
    // Read-only observations for later tasks: the race (null until a
    // mode is selected), and the pose the last draw used.
    get race() { return race; },
    get lastRenderedPose() { return lastPose; },
    get input() { return inputBinding; },
    get loopActive() { return loopRunning; },
    // Placement calibration (R11/R12, consumed by T008): the current
    // normalized anchor, and whether the setup marker is on screen.
    get anchor() { return { ...anchor }; },
    get placementActive() { return placementActive; },
    // Placement lock (T050, R11/R13): true while the physical run holds
    // its saved anchor — driving, paused or finished — so setup gestures
    // are ignored and the UI says the placement is locked.
    get placementLocked() { return placementLocked; },
    // Race audio (R26/R27, consumed by T013's check): the audio
    // instance (null until a mode gesture creates it) and the live
    // mute flag.
    get audio() { return audio; },
    get muted() { return muted; },
    // Best completed official times (R28, T045): { physical, virtual },
    // each null until that mode first finishes.
    get bests() { return { ...bests }; },
    syncHud,
    // Frame-clock surface: startLoop/stopLoop toggle the scheduled
    // loop (stopLoop also resets the timing baseline — the reset point
    // T006c uses at pause/restart); frameStep(ts) runs one tick with an
    // explicit timestamp for deterministic timing checks.
    startLoop,
    stopLoop,
    frameStep,
  };
}

// Self-start in the browser (or any host that already has a document).
let controller = null;
if (globalThis.document) {
  controller = init(globalThis.document);
}

export function getController() {
  return controller;
}

// src/main.js — boot: WebGL renderer, the fixed-step loop, and window.__PR.
//
// Later cards extend this module and add fields to __PR in place
// (see .tenaz/notes/PLAN.md); keep the file small enough to grow into.
import * as THREE from "../vendor/three.module.min.js";
import { CFG, medalFor } from "./config.js";
import { road } from "./road.js";
import { loadAssets } from "./assets.js";
import { buildStage } from "./stage.js";
import { Car } from "./car.js";
import { InputState, createInputController } from "./input.js";
import { RaceClock } from "./timing.js";
import { CollisionSystem } from "./collision.js";
import { Hud } from "./hud.js";
import { Calibration } from "./calibration.js";
import { CameraRig } from "./camera.js";
import { Audio } from "./audio.js";
import { KEYS, load, save, bestMode, loadBests, recordBest } from "./storage.js";

const canvas = document.getElementById("scene");

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  // checks read the frame back with gl.readPixels, so the buffer must survive
  // compositing; T020 can drop this once it is not needed.
  preserveDrawingBuffer: true,
});
renderer.setClearColor(CFG.DUSK_SKY_COLOR, 1);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(CFG.DUSK_FOG_COLOR, CFG.DUSK_FOG_NEAR, CFG.DUSK_FOG_FAR);
const camera = new THREE.PerspectiveCamera(52, 1, CFG.NEAR_PLANE, CFG.FAR_PLANE);

// ---- the world: filled in by the stage build below (T004) -------------------
const world = new THREE.Group();
world.name = "world";
scene.add(world);

camera.position.set(0, 3.4, -10);
camera.lookAt(0, 0.5, 45);

// ---- viewport sizing (the canvas is fixed and full-bleed in main.css) -------
function resize() {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// ---- fixed-step simulation + one render per animation frame -----------------
const loop = { simTime: 0, frames: 0, acc: 0, last: 0, raf: 0, running: false };
let stage = null;
let car = null;

/**
 * The controls the live loop feeds the car: one `InputState` written in place by
 * the T007 input layer (thumb pads + keyboard); the test hooks pass their own
 * input instead. `controls` is that layer (reset, debug view, key bindings).
 */
const liveInput = new InputState();
const controls = createInputController({ state: liveInput });

/**
 * The race clock (R13, R15): elapsed time, distance, the four checkpoint gates
 * and the penalty T009 adds. It is stepped from `simulate()` so it runs on the
 * simulation clock, and it is reset by the restart/replay path (T011, T012)
 * together with `car.reset()` and `controls.reset()`.
 */
const race = new RaceClock({ road });

/**
 * The personal bests (R23): `{physical, virtual}`, each `{time, medal}` or
 * null. Read from `pr.best.physical` / `pr.best.virtual` at boot, so a reload
 * comes back with the records of the previous session, and written by
 * `recordFinish()` on a finish that beats the current best of *that mode*.
 * The two keys never touch each other (R23). Published as `__PR.best` — the
 * live object, mutated in place.
 */
const bests = loadBests();

/**
 * Offer a finished run to the bests and attach the outcome to the result, so
 * the results card can say "PB" (R23). Called from `updateHud()` — the same
 * place the card is filled — and never inside `simulate()`, which keeps the
 * whole `__PR.test.autoRun` burst free of storage writes.
 * @param {object} result a `raceResult()`; gains `best` and `record`
 */
function recordFinish(result) {
  const mode = bestMode(result.mode);
  const out = recordBest(mode, result);
  bests[mode] = out.best;
  result.mode = mode;
  result.best = out.best;
  result.record = out.record;
  return out;
}

/**
 * The hazard system (R16, R17): cones, barriers and the road edge. Built in
 * `start()` from the stage's hazard list, so it sees exactly the meshes that
 * are drawn. Penalties go to `race`, which is why it is stepped after the car
 * and before the clock.
 */
let collisions = null;

/**
 * The DOM HUD (R14): speed, the M:SS.T clock, distance and checkpoint progress,
 * plus the "+2.0s" penalty flash. Refreshed once per *rendered* frame from
 * `draw()`, never per fixed step, so a `__PR.test.autoRun` burst costs no DOM
 * work at all. A restart must call `hud.reset()`.
 */
const hud = new Hud();

/**
 * Toy placement (R8, R9) and the persisted settings (R23). The saved anchor is
 * read from localStorage at construction, so a reload starts calibrated;
 * `#btn-setup` opens setup (marker shown) and confirms it (marker hidden,
 * anchor saved). Published as `__PR.calibration`.
 */
const calibration = new Calibration();

/**
 * The synthesized sound (R22): one engine voice whose pitch tracks the car's
 * speed, plus a one-shot for an impact, a checkpoint and the finish. No audio
 * files and, until the first real gesture, no AudioContext either — browsers
 * keep a context suspended before one, so `init()` is called from a one-shot
 * gesture listener below and every other method is a no-op while there is no
 * context.
 *
 * The mute flag is the only state it owns and it is restored from `pr.sound`
 * (R23) at construction, which does not create a context. Published as
 * `__PR.debug.audio` (the live object, like `__PR.debug.collisions`); R22 is
 * asserted through its `counters`, never by listening.
 */
const audio = new Audio();

// the button label matches the stored flag from the very first frame
hud.setMuteIcon(audio.muted);

/** The first real gesture is the only thing that may start the AudioContext. */
function onFirstGesture() {
  audio.init();
  for (const type of GESTURE_TYPES) window.removeEventListener(type, onFirstGesture, GESTURE_OPTS);
}
const GESTURE_TYPES = ["pointerdown", "touchstart", "keydown", "mousedown", "click"];
const GESTURE_OPTS = { capture: true };
for (const type of GESTURE_TYPES) window.addEventListener(type, onFirstGesture, GESTURE_OPTS);

const muteButton = document.getElementById("btn-mute");
if (muteButton) {
  muteButton.addEventListener("click", () => {
    // tapping the mute button is itself a gesture, so it may start the context
    audio.init();
    hud.setMuteIcon(audio.toggleMuted());
  });
}

/**
 * What the sound watcher last saw, so an event is announced once per *rendered*
 * frame and not once per fixed step: one `__PR.test.autoRun` burst runs ~6550
 * steps synchronously and would otherwise queue thousands of oscillators.
 */
const heard = { hits: 0, progress: 0, finished: false };

/** Announce whatever happened since the previous rendered frame (R22). */
function updateAudio(state) {
  audio.setSpeed(state.speed);
  const hits = collisions ? collisions.hits : 0;
  if (hits > heard.hits) audio.collision();
  heard.hits = hits;
  if (state.progress > heard.progress && !state.finished) audio.checkpoint();
  heard.progress = state.progress;
  if (state.finished && !heard.finished) {
    heard.finished = true;
    audio.finish();
  }
  if (!state.finished) heard.finished = false;
}

/**
 * The camera rig (R12, R10): `virtual` is the chase view behind the coupe,
 * `physical` is the anchored branch (T014b). Stepped once per fixed
 * step from `simulate()`, before `draw()` calls `stage.update(camera.position)`,
 * so the sky dome and the spruce billboards re-face the viewer on the very
 * frame the car moved. `__PR.mode` is this rig's mode: writing
 * `__PR.mode = "physical"` switches the whole mode (see `setMode`).
 *
 * The boot mode is the persisted one when it is valid, otherwise `"virtual"`
 * (R12: the first frame shows the chase camera and the textured coupe).
 */
const MODES = ["physical", "virtual"];

/** The mode stored by a previous session (R23), or null. */
function storedMode() {
  const v = load(KEYS.mode, null);
  return MODES.includes(v) ? v : null;
}

const rig = new CameraRig({ camera, road, mode: storedMode() || "virtual" });

/** The `#btn-mode` segments T002 put in the HUD, in DOM order. */
const modeSegments = Array.from(document.querySelectorAll("#btn-mode [data-mode]"));

/** Move the `.is-on` highlight onto the segment that matches `mode`. */
function paintModeSegments(mode) {
  for (const el of modeSegments) el.classList.toggle("is-on", el.dataset.mode === mode);
  return mode;
}

/**
 * The ONE code path that changes the play mode (R11, R12, R23). The camera
 * branch, the coupe's visibility, the HUD segment and the stored choice all
 * move together, so every way of switching — a tap on `#btn-mode`,
 * `__PR.mode = "physical"`, `__PR.test.setMode(...)`, `__PR.camera.setMode(...)`
 * — behaves the same and survives a reload.
 *
 * Physical mode hides the digital car (R11): the player is watching a real toy
 * on a real surface, and the mesh would only sit on top of it. The rig's
 * anchored branch keeps the road contact under the calibrated anchor (R10).
 * Virtual mode shows the textured coupe with the chase camera (R12).
 *
 * @param {string} next "physical" | "virtual" (anything else means virtual)
 * @param {{persist?:boolean, render?:boolean}} [opts]
 * @returns {"physical"|"virtual"} the mode now in force
 */
function setMode(next, { persist = true, render = true } = {}) {
  const mode = rig.setMode(next);
  if (car) car.setVisible(mode === "virtual");
  paintModeSegments(mode);
  if (persist) save(KEYS.mode, mode);
  // the new branch starts from its own pose instead of flying across from the
  // old one, and a switch while `paused` still lands on screen immediately.
  if (car) rig.snap(car, calibration);
  if (render) draw();
  return mode;
}

for (const el of modeSegments) {
  el.addEventListener("click", () => setMode(el.dataset.mode));
}

// the segment highlight matches the mode the page booted with, which is the
// stored one when there is one (index.html marks "physical" as a static default)
paintModeSegments(rig.mode);

/** What the readouts show, read off the car and the clock. */
function hudState() {
  return {
    speed: car ? car.speed : 0,
    elapsed: race.elapsed,
    penalty: race.penalty,
    total: race.total,
    distance: race.distance,
    progress: race.progress,
    checkpoints: race.count,
    finished: race.finished,
    // the record of the mode being played (R23); null shows an em dash
    best: bests[bestMode(rig.mode)],
  };
}

function updateHud() {
  // the results card is filled and raised here, never inside `simulate()`, so a
  // whole `__PR.test.autoRun` burst stays free of DOM work (the T010 rule).
  // It runs *first* so the best this run just set (R23) is in `bests` before
  // `hudState()` reads it: the HUD best readout changes on the same frame the
  // results card goes up.
  if (finishPending) {
    const result = finishPending;
    finishPending = null;
    recordFinish(result); // R23: the best of the mode this run was driven in
    PR.lastResult = result;
    hud.showResults(result);
    showOverlay("results");
  }
  const st = hudState();
  hud.update(st);
  // the sound follows the same once-per-rendered-frame rule as the DOM (R22)
  updateAudio(st);
  // the flash follows the clock, not the collision event, so a penalty charged
  // inside `simulate()` is shown on the very next rendered frame.
  if (st.penalty > hud.flashedPenalty) {
    hud.flashPenalty(st.penalty - hud.flashedPenalty);
    hud.flashedPenalty = st.penalty;
  } else if (st.penalty < hud.flashedPenalty) {
    hud.flashedPenalty = st.penalty; // race.reset() put the clock back
  }
}

// ---- the finish: results card and immediate replay (R18, R19) ---------------
/**
 * The three overlay cards T002 put in the shell. Exactly one is on screen
 * whenever the game is not driving; `showOverlay(null)` clears them all.
 */
const OVERLAYS = {
  ready: document.getElementById("overlay-ready"),
  pause: document.getElementById("overlay-pause"),
  results: document.getElementById("overlay-results"),
};

/**
 * Put one overlay card on screen ("ready" | "pause" | "results" | null) and take
 * the others away. The cards are click-through except their own buttons (T002),
 * so a thumb zone still hit-tests under whichever card is up.
 */
function showOverlay(name) {
  for (const [key, el] of Object.entries(OVERLAYS)) {
    if (!el) continue;
    if (name === key) el.removeAttribute("hidden");
    else el.setAttribute("hidden", "");
  }
  return name;
}

/**
 * The finished run, in the shape the results card and the personal bests (T023)
 * both read: `{medal, time, penalty, mode}` plus everything the clock recorded.
 * `time` is the scored total (elapsed + penalty), which is what R18 measures.
 */
function raceResult() {
  const r = race.result();
  const total = r.total;
  return { ...r, time: total, medal: r.medal || medalFor(total), mode: PR.mode };
}

/**
 * Set by the clock when the car crosses the line and consumed by `updateHud()`
 * on the next *rendered* frame. `simulate()` only ever touches this flag.
 */
let finishPending = null;

race.onFinish = () => {
  PR.state = "finished";
  finishPending = raceResult();
};

/**
 * Back to the start line for an immediate replay (R19): clock, hazards, car,
 * controls and HUD all go back to zero and the ready card comes up again. One
 * code path serves the results card's REPLAY, the pause card's RESTART, the HUD's
 * RST button and `__PR.test.replay()`; T012's state machine must call this too.
 */
function replayRun() {
  finishPending = null;
  PR.lastResult = null;
  race.reset();
  if (collisions) collisions.reset();
  // the sound watcher forgets the old run, so the next pass announces its own
  // gates, impacts and finish again (R22)
  heard.hits = 0;
  heard.progress = 0;
  heard.finished = false;
  if (car) car.reset(0, 0);
  // the mode's visibility is part of the scene state, so a replay restores it
  // too (R11: physical mode never shows the digital car)
  if (car) car.setVisible(rig.mode === "virtual");
  controls.reset(); // a finger still holding GAS must not start the new run
  hud.reset();
  if (car) rig.snap(car, calibration); // the chase view goes back with the car
  PR.state = "ready";
  showOverlay("ready");
  draw(); // the readouts show the start line on the very next frame
  return PR.state;
}

// Every control that means "start the run again". The overlays are click-through
// apart from their buttons, so these are the only nodes that answer a tap.
for (const el of document.querySelectorAll("#btn-restart, [data-action='replay'], [data-action='restart']")) {
  el.addEventListener("click", () => replayRun());
}

// ---- the game flow (R20, R21): ready -> driving -> paused -> finished -------
/**
 * `__PR.state` is the whole truth and these four functions are the only code
 * that moves it; the cards follow it through `showOverlay()`.
 *
 *   ready     the ready card is up. The world still steps: R13 starts the clock
 *             on the first throttle, and T008 does that with a real finger on
 *             `#throttle-zone` while this card is up, so `ready` is NOT a gate.
 *   driving   the card is away, the run is live.
 *   paused    Escape, RESUME, or the document going to the background. The only
 *             state `simulate()` gates on — the frame is still drawn, so the
 *             pause card sits over a live picture.
 *   finished  set by `race.onFinish` (T011); the results card is up and the
 *             car still coasts to a stop (the clock has already stopped).
 */
function startRun() {
  if (PR.state !== "ready") return PR.state;
  PR.state = "driving";
  showOverlay(null);
  return PR.state;
}

function pauseRun() {
  if (PR.state !== "driving") return PR.state;
  PR.state = "paused";
  controls.reset(); // a finger or key still down must not drive a paused car
  hud.showPauseTime(race.total);
  showOverlay("pause");
  draw();
  return PR.state;
}

function resumeRun() {
  if (PR.state !== "paused") return PR.state;
  PR.state = "driving";
  controls.reset(); // the controller forgot its owners when we paused
  showOverlay(null);
  return PR.state;
}

/**
 * Escape toggles the pause (R7). It is deliberately not in `KEY_BINDINGS` and
 * this listener never calls `preventDefault()`: T007.keyboard asserts Escape
 * reaches the page un-prevented and leaves the axes alone.
 */
function onKeyDown(event) {
  if (event.code !== "Escape" || event.repeat) return;
  if (PR.state === "driving") pauseRun();
  else if (PR.state === "paused") resumeRun();
}
document.addEventListener("keydown", onKeyDown);

/**
 * R21: the run goes on hold by itself when the document goes to the background.
 * It stays paused when the document comes back — only the player resumes it.
 */
function onVisibilityChange() {
  if (document.hidden && PR.state === "driving") pauseRun();
}
document.addEventListener("visibilitychange", onVisibilityChange);

const startButton = document.getElementById("btn-start");
if (startButton) startButton.addEventListener("click", () => startRun());
for (const el of document.querySelectorAll("#btn-resume, [data-action='resume']")) {
  el.addEventListener("click", () => resumeRun());
}

/**
 * `#btn-setup` opens and confirms the toy-placement layer (R8, R9). While
 * setup is open the calibration layer swallows the touch, so a tap that
 * places the toy never reaches the pads underneath.
 */
const setupButton = document.getElementById("btn-setup");
if (setupButton) {
  setupButton.addEventListener("click", () => {
    controls.reset(); // a finger or key still down must not drive during setup
    calibration.toggle();
    draw();
  });
}

/**
 * Advance the world by exactly one fixed step. Everything that moves in the
 * game moves here, on the simulation clock — never on wall time — so the
 * `__PR.test` hooks can run a whole 3.2 km pass in milliseconds.
 * @param {number} dt  seconds, always CFG.FIXED_STEP_S
 * @param {object} [input] overrides the live controls for this step
 */
function simulate(dt, input) {
  // T012 (R20): the only state that stops the world is `paused`. `ready` and
  // `finished` still simulate — the car rolls and the clock runs under the
  // ready card (T002b/T007/T008 rely on that). The gate is here, not in the
  // rAF loop, so `__PR.test.step`/`drive`/`autoRun` freeze too; `draw()` still
  // renders, so the pause card sits over a live frame.
  if (PR.state === "paused") return;
  const active = input || liveInput;
  if (car) car.update(dt, active);
  // hazards (R16, R17): the car has moved, so charge the impact before the
  // clock reads its total. Penalties go through race.addPenalty().
  if (car && collisions) collisions.step(car, dt);
  // the clock sees the car *after* it moved, so a gate flips on the step the
  // car crosses it and the recorded split is that step's elapsed time.
  race.update(dt, car, active);
  // the camera (R12, R10) last: it reads the car's new position and moves the
  // camera before `draw()` recentres the sky dome and re-faces the billboards.
  if (car) rig.update(dt, car, calibration);
  loop.simTime += dt;
}

function draw() {
  if (stage) stage.update(camera.position);
  renderer.render(scene, camera);
  loop.frames += 1;
  updateHud();
}

/** Metres of the last stretch `__PR.test.finishWith` drives over the line. */
const FINISH_RUN_M = 20;
/** How long that stretch takes, measured once (simulated seconds) and cached. */
let finishRunCache = null;

/**
 * Time the last `runM` metres of the pass take from a standstill at full
 * throttle, so `finishWith()` can seed the clock by exactly that much and the
 * crossing lands on the requested total. One dry run of ~2 s of simulated
 * time, cached for every later call; the result it leaves behind is dropped
 * (`finishPending = null`, clock and hazards reset) so nothing is shown or
 * recorded from it.
 * @param {number} runM
 * @param {{throttle:number,brake:number,steer:number}} input
 */
function finishRunSeconds(runM, input) {
  const key = `${runM}|${input.throttle}`;
  if (finishRunCache && finishRunCache.key === key) return finishRunCache.seconds;
  car.reset(Math.max(0, road.length - runM), 0);
  race.reset();
  if (collisions) collisions.reset();
  let steps = 0;
  const maxSteps = Math.ceil(CFG.AUTO_MAX_S / CFG.FIXED_STEP_S);
  while (car.s < road.length && steps < maxSteps) {
    simulate(CFG.FIXED_STEP_S, input);
    steps += 1;
  }
  const seconds = steps * CFG.FIXED_STEP_S;
  finishPending = null; // the dry run's finish is not a result
  race.reset();
  if (collisions) collisions.reset();
  finishRunCache = { key, runM, seconds };
  return seconds;
}

function frame(now) {
  loop.raf = requestAnimationFrame(frame);
  const dt = Math.min((now - loop.last) / 1000, CFG.MAX_FRAME_DT_S);
  loop.last = now;
  loop.acc += dt;
  let guard = 0;
  while (loop.acc >= CFG.FIXED_STEP_S && guard++ < 8) {
    simulate(CFG.FIXED_STEP_S);
    loop.acc -= CFG.FIXED_STEP_S;
  }
  draw();
}

/** name -> {meshes, lights, map, maps, textured} for every stage group. */
function stageReport(built) {
  const report = {};
  for (const [name, group] of Object.entries(built.groups)) {
    const entry = { meshes: 0, lights: 0, maps: [], map: null, textured: false };
    group.traverse((obj) => {
      if (obj.isMesh) entry.meshes += 1;
      if (obj.isLight) entry.lights += 1;
      const url = obj.material && obj.material.map && obj.material.map.userData.url;
      if (url) entry.maps.push(url.slice(url.lastIndexOf("/") + 1));
    });
    entry.map = entry.maps[0] || null;
    entry.textured = entry.maps.length > 0;
    report[name] = entry;
  }
  return report;
}

// ---- the shared test API (R26: checks drive the game through this) ----------
const PR = {
  state: "ready", // "ready" | "driving" | "paused" | "finished" (T012)
  /**
   * The play mode (R11, R12): `"physical"` (toy + anchored camera, the digital
   * car hidden) or `"virtual"` (textured coupe + chase camera). Reading and
   * writing this goes through `setMode()`, the same path the `#btn-mode`
   * segments use, so a write also hides the car, moves the segment highlight
   * and stores the choice under `pr.mode` (R23). The boot default is
   * `"virtual"` unless a previous session saved another mode.
   */
  get mode() {
    return rig.mode;
  },
  set mode(next) {
    setMode(next);
  },
  /** The last finished run (R19): `{medal, time, penalty, mode, best, record}`, or null. */
  lastResult: null,
  /**
   * The personal bests (R23), keyed by mode: `{physical, virtual}`, each
   * `{time, medal}` or null when that mode has no finished run yet. Read from
   * `pr.best.physical` / `pr.best.virtual` at boot and written on a finish
   * that beats the best of the mode in force. The live object, mutated in
   * place — read it, never replace it.
   */
  best: bests,
  /** Live driving state, mirrored from the Car instance (T006b). */
  car: {
    get speed() {
      return car ? car.speed : 0;
    },
    get s() {
      return car ? car.s : 0;
    },
    get lateral() {
      return car ? car.lateral : 0;
    },
    get offRoad() {
      return car ? car.offRoad : false;
    },
  },
  input: liveInput, // written by T007's input layer
  /** The race clock (R13, R15): elapsed, distance, checkpoints, penalty, total. */
  race,
  /**
   * Toy placement (R8, R9, R23): `{anchor, visible, enterSetup, place,
   * confirm, cancel, toggle, anchorPx}`. `anchor` is the saved position
   * normalized by the viewport and clamped inside `CFG.PLAY_AREA`.
   */
  calibration,
  /**
   * The camera rig (R12, R10): `{mode, setMode, setYaw, projectContact, yaw,
   * rig}`. `setMode` is the full mode switch (same path as the HUD segments),
   * so a check can pick a branch without a UI tap; `projectContact()` is the
   * CSS-pixel point T014b keeps under the anchor.
   */
  camera: {
    get mode() {
      return rig.mode;
    },
    get yaw() {
      return rig.yaw;
    },
    setMode: (next) => setMode(next),
    setYaw: (radians) => rig.setYaw(radians),
    projectContact: () => rig.projectContact(),
    snap: () => rig.snap(car, calibration),
    rig,
  },
  debug: {
    THREE,
    CFG, // the tuned constants, so checks read thresholds instead of guessing
    /** The two play modes (R11, R12), in the order the HUD segments list them. */
    modes: MODES.slice(),
    scene,
    camera,
    renderer,
    canvas,
    world,
    road, // the T003 centerline singleton
    stage: null, // the T004 buildStage() result
    scenery: null, // R2 counts: {spruce, spruceMeshes, mountains, chalets, galleryColumns}
    gallery: null, // R2: {startS, endS, children:[names]} of the avalanche gallery
    sceneReport: null, // name -> count/flag map, filled when the stage is in
    stageReady: false,
    placeholder: false, // the T002b stand-in is gone (T004)
    stageError: null,
    car: null, // the T006 Car instance: {root, mesh, visible, s, lateral, ...}
    carError: null,
    input: controls, // the T007 layer: {activeTouches, heldKeys, reset(), handle}
    /** R16: the cone/barrier list, plain {id,kind,s,lateral,radius} for checks. */
    hazards: [],
    /** R16/R17: the CollisionSystem itself ({hits, penalty, events, reset()}). */
    collisions: null,
    /** R14: the Hud instance ({update, flashPenalty, showResults, reset()}). */
    hud,
    /** R22/R23: the Audio instance itself ({counters, muted, state, error, ...}). */
    audio,
    hazardCounts: null,
    get frames() {
      return loop.frames;
    },
    get simTime() {
      return loop.simTime;
    },
  },
  test: {
    /** Advance the simulation n fixed steps (and render) without wall time. */
    step(n = 1) {
      const steps = Math.max(0, Math.floor(n));
      for (let i = 0; i < steps; i++) simulate(CFG.FIXED_STEP_S);
      loop.acc = 0;
      draw();
      return loop.simTime;
    },
    /**
     * Drive the car with a fixed input for `seconds` of simulated time, on the
     * same fixed step the game loop uses. No wall time, no frames per step.
     * @param {{throttle?:number,brake?:number,steer?:number}} input
     * @param {number} seconds
     */
    drive(input = {}, seconds = 1, opts = {}) {
      const steps = Math.max(0, Math.round(seconds / CFG.FIXED_STEP_S));
      for (let i = 0; i < steps; i++) simulate(CFG.FIXED_STEP_S, input);
      loop.acc = 0;
      if (opts.render !== false) draw();
      return { steps, simTime: loop.simTime, speed: PR.car.speed, s: PR.car.s, lateral: PR.car.lateral };
    },
    /**
     * Switch the play mode through the same code path the `#btn-mode` segments
     * use (R11, R12, R23): the camera branch, the coupe's visibility, the
     * segment highlight and the stored `pr.mode` all move together. T017, T020
     * and T022 pick a mode with this instead of a UI tap.
     * @param {"physical"|"virtual"} mode
     * @returns {"physical"|"virtual"} the mode now in force
     */
    setMode(mode) {
      return setMode(mode);
    },
    /**
     * Finish a run whose scored time is about `seconds`, through the **real**
     * finish path (R23 checks): the car is put just short of the line, the
     * clock is seeded so the crossing lands on the requested total, and the
     * car then actually drives over it inside `simulate()`, so `race.onFinish`
     * → `finishPending` → `updateHud()` → `hud.showResults` and the personal
     * best of the mode in force all happen exactly as in a real pass. The
     * hazards on the last stretch are cleared by `collisions.reset()` and the
     * line is beyond the hazard table, so the penalty is 0 and the recorded
     * best equals `__PR.lastResult.time`.
     *
     * @param {number} [seconds=100] the scored total to land on
     * @param {{runM?:number,throttle?:number}} [opts] metres of the last stretch
     * @returns {{steps:number,simTime:number,time:number|null,medal:string|null,
     *            record:boolean,seconds:number,error:string|null}}
     */
    finishWith(seconds = 100, opts = {}) {
      const out = { steps: 0, simTime: loop.simTime, time: null, medal: null, record: false, seconds: 0, error: null };
      if (!car) {
        out.error = "no car in the scene (see __PR.debug.carError)";
        return out;
      }
      const target = Number.isFinite(seconds) && seconds > 0 ? seconds : 100;
      const runM = Number.isFinite(opts.runM) && opts.runM > 0 ? opts.runM : FINISH_RUN_M;
      const input = { throttle: axis(opts.throttle === undefined ? 1 : opts.throttle), brake: 0, steer: 0 };
      PR.state = "driving"; // `simulate()` only ever gates on `paused`
      const delta = finishRunSeconds(runM, input);
      car.reset(Math.max(0, road.length - runM), 0);
      race.reset();
      if (collisions) collisions.reset();
      finishPending = null;
      // seed the clock so the crossing itself lands on the requested total
      race.elapsed = Math.max(0, target - delta);
      race.distance = Math.max(0, road.length - runM);
      out.seconds = race.elapsed;
      const maxSteps = Math.ceil((delta + 2) / CFG.FIXED_STEP_S);
      for (let i = 0; i < maxSteps && !race.finished; i++) {
        simulate(CFG.FIXED_STEP_S, input);
        out.steps += 1;
      }
      loop.acc = 0;
      draw(); // the frame that raises the card and records the best
      out.simTime = loop.simTime;
      out.time = PR.lastResult ? PR.lastResult.time : null;
      out.medal = PR.lastResult ? PR.lastResult.medal : null;
      out.record = PR.lastResult ? !!PR.lastResult.record : false;
      if (!race.finished) out.error = `the car did not cross the line in ${runM} m`;
      return out;
    },
    /**
     * The same immediate replay the results card's REPLAY button performs (R19):
     * back to `ready` with the clock, hazards, car, controls and HUD zeroed.
     */
    replay() {
      return replayRun();
    },
    /**
     * The centerline-following run used by every timed check (T008, T020, T022):
     * the car's own `autoInput` controller steers, the caller sets the throttle,
     * and the whole pass is stepped through `simulate()` in one synchronous
     * burst, so 3.2 km costs milliseconds of wall time.
     *
     * @param {object} [opts] {throttle=1, maxSeconds, maxS, reset=true, render=true}
     * @returns {{steps:number,simSeconds:number,maxLateral:number,maxSpeed:number,
     *            reachedEnd:boolean,s:number}}
     */
    autoRun(opts = {}) {
      const out = { steps: 0, simSeconds: 0, maxLateral: 0, maxSpeed: 0, reachedEnd: false, s: 0, error: null };
      if (!car) {
        out.error = "no car in the scene (see __PR.debug.carError)";
        return out;
      }
      const maxSeconds = Number.isFinite(opts.maxSeconds) ? opts.maxSeconds : CFG.AUTO_MAX_S;
      const maxS = Number.isFinite(opts.maxS) ? opts.maxS : road.length;
      if (opts.reset !== false) car.reset(0, 0);
      const throttle = opts.throttle === null ? null : axis(opts.throttle);
      let t = 0;
      while (car.s < maxS && t < maxSeconds) {
        const auto = car.autoInput(opts);
        // throttle: null means "whatever the player is holding" (T020 starts the
        // clock with a real touch on #throttle-zone and steers from here).
        const input = {
          throttle: throttle === null ? liveInput.throttle : auto.throttle,
          brake: 0,
          steer: auto.steer,
        };
        simulate(CFG.FIXED_STEP_S, input);
        t += CFG.FIXED_STEP_S;
        out.steps += 1;
        const a = Math.abs(car.lateral);
        if (a > out.maxLateral) out.maxLateral = a;
        if (car.speed > out.maxSpeed) out.maxSpeed = car.speed;
      }
      out.simSeconds = out.steps * CFG.FIXED_STEP_S;
      out.reachedEnd = car.s >= road.length;
      out.s = car.s;
      loop.acc = 0;
      if (opts.render !== false) draw();
      return out;
    },
  },
};

/** Clamp to [-1,1] with a NaN guard, for anything a check hands us. */
function axis(v) {
  return Number.isFinite(v) ? Math.min(1, Math.max(-1, v)) : 0;
}

window.__PR = PR;

/**
 * Build the real scene once the textures are in, then start the loop, so the
 * first rendered frame is already the pass (no flat-colour frame to catch).
 * The coupe model is part of the first frame too: `stageReady` waits for it.
 */
async function start(assets) {
  if (loop.running) return;
  loop.running = true;
  try {
    stage = buildStage(world, road, assets, renderer);
  } catch (err) {
    // never leave the game without a frame: fall back to untextured geometry
    stage = buildStage(world, road, null, renderer);
    PR.debug.stageError = String((err && err.message) || err);
  }
  PR.debug.stage = stage;
  PR.debug.scenery = stage.counts || null;
  PR.debug.gallery = stage.gallery || null;
  PR.debug.sceneReport = stageReport(stage);
  // R16/R17: the hazard list the stage drew, driven by the collision system.
  collisions = new CollisionSystem({ hazards: stage.hazards || [], race });
  PR.debug.collisions = collisions;
  PR.debug.hazards = collisions.list();
  PR.debug.hazardCounts = stage.hazardCounts || null;
  try {
    car = await Car.create(world, road);
    PR.debug.car = car;
    // a stored physical mode (R11) hides the model from the very first frame
    car.setVisible(rig.mode === "virtual");
    // the first rendered frame is already the chase view, not the boot pose
    rig.snap(car, calibration);
  } catch (err) {
    // a missing model must not cost the player the pass
    PR.debug.carError = String((err && err.message) || err);
  }
  PR.debug.stageReady = true;
  loop.last = performance.now();
  loop.raf = requestAnimationFrame(frame);
}

loadAssets().then(
  (assets) => start(assets),
  (err) => {
    PR.debug.stageError = String((err && err.message) || err);
    start(null);
  }
).catch((err) => {
  // boot must never die silently: keep whatever is in the scene and run
  PR.debug.stageError = PR.debug.stageError || String((err && err.message) || err);
  PR.debug.stageReady = true;
  loop.running = true;
  if (!loop.raf) {
    loop.last = performance.now();
    loop.raf = requestAnimationFrame(frame);
  }
});

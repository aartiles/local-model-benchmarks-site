/**
 * src/main.js — the browser entry point: canvases, frame loop, scene building,
 * and the `window.__game` object the checks read (R70).
 *
 * This is the only module that touches the DOM (apart from the blit step of
 * `src/render/renderer.js`). The state lives in `src/game/state.js` and the
 * keys in `src/util/input.js`, so Node checks can import the game logic
 * without a browser (R69, R54).
 *
 * T024 wired the real renderer in: every frame builds a scene from the game
 * state — the town's ground layer (T011) plus one stack instance per town
 * instance and the scooter — rasterises it with `drawScene()` into a 480x270
 * framebuffer and blits that to the display canvas at a whole-number factor
 * with pixelated scaling (R11). The town is drawn from `play` onwards; the
 * title screen keeps the flat sky/ground backdrop until the title UI arrives
 * (T017), which is what `T001.page-boots` measures.
 *
 * The camera is a plain state field here (`state.camera`, turned by Q/E).
 * T013's `src/render/camera.js` takes the follow and zoom rules over; the
 * screen-space offsets below are what it will replace.
 *
 * T045: the boot reads `?seed=` and `?shift=` off `window.location.search`, so
 * a run can be chosen from the URL. A missing, blank or non-numeric value
 * falls back to `CONFIG.SEED` / shift 1, so `/` boots exactly what it booted
 * before. `restart()` still goes back to shift 1 of the booted seed (R54).
 */
import CONFIG from './config.js';
import {
  DATA_KEYS,
  advanceShift,
  newGame,
  restart as restartGame,
  setPhase as stateSetPhase,
  snapshot,
  turnCamera,
} from './game/state.js';
import { createCamera, updateCamera, viewOf, OFFSET_X, OFFSET_Y } from './game/camera.js';
import { stepScooter } from './game/scooter.js';
import { stepDrift } from './game/drift.js';
import { makeTraffic, stepTraffic, trafficWorld } from './game/traffic.js';
import { tick as tickOrders, tryDeliver } from './game/orders.js';
import {
  beginShift,
  collectShift,
  endShift,
  lightsOn,
  startNextShift,
  stepShift,
} from './game/shift.js';
import {
  createParticles,
  collisionFlash,
  deliveryFlash,
  drawParticles,
  stepParticles,
} from './render/particles.js';
import { createInput } from './util/input.js';
import { colliders } from './world/collision.js';
import { litVariant, modelFor } from './models/index.js';
import { activePalette, setPaletteTime } from './render/palette.js';
import { createGround, paintGround, renderGround } from './render/ground.js';
import { blitUpscale, createFramebuffer, drawScene } from './render/renderer.js';
import { groundContact } from './render/stacks.js';
import { layoutFor } from './ui/layout.js';
import { drawHud, hudData } from './ui/hud.js';
import { RESTART_NOTICE_FRAMES, drawScreen, screenData, screenRect } from './ui/screens.js';
import { createAudio } from './ui/audio.js';

const clamp = (v, lo, hi) => (v < lo ? lo : hi < v ? hi : v);

/* A stack this far from the camera in world units cannot reach the screen
   (the view is 480x270 and the tallest model is under 60 wide). */
const CULL_RADIUS = Math.round(CONFIG.INTERNAL_WIDTH * 0.75);
const CULL_RADIUS_SQ = CULL_RADIUS * CULL_RADIUS;

let state = null;
let input = null;
let view = null;
let viewCtx = null;
let buffer = null;
let bufferCtx = null;
let rafId = 0;
let lastTickMs = 0;

/* The renderer's own buffers, made once and reused every frame (D1): `fb`
   holds the finished 480x270 frame, `groundFb` the ground layer mapped
   through the camera, `image` the ImageData that copies fb to the canvas. */
let fb = null;
let groundFb = null;
let image = null;
let groundLayer = null;
/* The dust, skid spray and reaction flashes of this run (T014, R57, R58). */
let particles = null;
/* The solid geometry of the current town (T011), rebuilt with the state. */
let world = null;
/* The cars of this run (T016): lane-following agents, seeded off the run seed. */
let traffic = null;
let lastScene = null;
let lastCam = null;
let lastPalette = null;
/* The in-play interface (T018): the named rects of the current window size and
   the data drawn into them last frame, so a check reads what was shown. */
let layout = layoutFor(
  typeof window === 'undefined' ? CONFIG.VIEWPORT_WIDTH : window.innerWidth,
  typeof window === 'undefined' ? CONFIG.VIEWPORT_HEIGHT : window.innerHeight,
);
let lastHud = null;
/** The last frame's screen panel (R51, R53), or null. */
let lastScreen = null;
/** The sound board; no AudioContext until a key press (R59). */
let audio = null;

/** Phases that show the town; the title screen is a flat backdrop (T017). */
const townVisible = (phase) => phase !== 'title';

/** Phases that are a run in progress, and so show the HUD (R52, T019 owns the
    summary / defeat / victory screens). */
const hudVisible = (phase) => phase !== 'title';

/** The camera for this frame, from `src/game/camera.js` (R43, R45). */
function cameraOf(s) {
  return viewOf(s.camera);
}

/** One town instance with its lamps on (R24); the base instance is untouched. */
function litInstance(instance) {
  const variant = litVariant(instance.modelId);
  return variant === instance.modelId ? instance : { ...instance, model: modelFor(variant) };
}

/**
 * The stacks to draw: every town instance near the camera, plus the scooter.
 * Positions and angles are read from the state, never recomputed.
 */
function instancesOf(s, cam) {
  const out = [];
  /* Dusk onward switches the lamps and headlights on (R24): the same models,
     taken through `litVariant`, whose emissive cells carry the lit index. */
  const lit = lightsOn(s.timeOfDay);
  for (const instance of s.town.instances) {
    const dx = instance.x - cam.x;
    const dy = instance.y - cam.y;
    if (dx * dx + dy * dy > CULL_RADIUS_SQ) continue;
    out.push(lit ? litInstance(instance) : instance);
  }
  const scooter = s.scooter;
  out.push({
    id: 'scooter',
    model: modelFor(lit ? litVariant(scooter.model ?? 'scooter') : scooter.model ?? 'scooter'),
    x: scooter.x,
    y: scooter.y,
    angle: scooter.angle,
    zBase: 0,
  });
  /* The cars of this frame (T016), read from the state, never recomputed. */
  if (traffic) {
    for (const car of traffic.cars) {
      const dx = car.x - cam.x;
      const dy = car.y - cam.y;
      if (dx * dx + dy * dy > CULL_RADIUS_SQ) continue;
      out.push({
        id: car.id,
        model: modelFor(lit ? litVariant(car.model) : car.model),
        x: car.x,
        y: car.y,
        angle: car.angle,
        zBase: 0,
      });
    }
  }
  return out;
}

/** Build the scene object for this frame (the shape T005's renderer takes). */
function buildScene(s, palette) {
  const cam = cameraOf(s);
  /* R23: the ground plane ends at the horizon and so does the town. Anything
     whose ground contact would sit above it is beyond the visible plane, so it
     is left out and the sky owns the top of the frame (T027). */
  const horizon = CONFIG.HORIZON_Y;
  const stacks = instancesOf(s, cam).filter(
    (instance) => groundContact(instance, cam).y >= horizon,
  );
  const scene = {
    /* R23: the sky is painted first, over the whole frame, so the town's
       rotated ground edge cannot leave a black wedge above it (T027). */
    sky: { horizonY: horizon, glowRows: CONFIG.SKY_GLOW_ROWS },
    ground: renderGround(groundLayer, cam, palette, groundFb),
    instances: stacks,
    cam,
    outline: true,
  };
  lastCam = cam;
  lastScene = scene;
  lastPalette = palette;
  return scene;
}

/** Fill the internal buffer with the flat sky/ground of the title backdrop. */
function drawFlatFrame() {
  const g = bufferCtx;
  const w = CONFIG.INTERNAL_WIDTH;
  const h = CONFIG.INTERNAL_HEIGHT;
  const horizon = Math.min(h - 1, CONFIG.HORIZON_Y);
  g.imageSmoothingEnabled = false;
  g.fillStyle = CONFIG.SKY_COLOUR;
  g.fillRect(0, 0, w, horizon);
  g.fillStyle = CONFIG.GROUND_COLOUR;
  g.fillRect(0, horizon, w, h - horizon);
}

/** Copy the renderer's framebuffer into the internal canvas (R11's low res). */
function presentFramebuffer() {
  if (!image) image = bufferCtx.createImageData(fb.width, fb.height);
  image.data.set(fb.pixels);
  bufferCtx.putImageData(image, 0, 0);
}

/**
 * Per-frame cost bookkeeping (R85). `frame()` times its own update and its own
 * draw with `performance.now()`, so a browser check measures the work the page
 * really does rather than wall clock around a `step()` call, and can average it
 * over a run. `resetCost()` starts a fresh window; `frameCost()` reports it.
 */
const cost = {
  frames: 0,
  updateMs: 0,
  drawMs: 0,
  maxUpdateMs: 0,
  maxDrawMs: 0,
  maxFrameMs: 0,
  lastUpdateMs: 0,
  lastDrawMs: 0,
};

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function resetCost() {
  for (const key of Object.keys(cost)) cost[key] = 0;
  return frameCost();
}

function frameCost() {
  const n = cost.frames;
  const div = (v) => (n ? v / n : 0);
  return {
    frames: n,
    totalUpdateMs: cost.updateMs,
    totalDrawMs: cost.drawMs,
    avgUpdateMs: div(cost.updateMs),
    avgDrawMs: div(cost.drawMs),
    /** R85's number: update + draw, averaged over the frames measured. */
    avgFrameMs: div(cost.updateMs + cost.drawMs),
    maxUpdateMs: cost.maxUpdateMs,
    maxDrawMs: cost.maxDrawMs,
    /** the worst single frame's update + draw. */
    maxFrameMs: cost.maxFrameMs,
    lastUpdateMs: cost.lastUpdateMs,
    lastDrawMs: cost.lastDrawMs,
  };
}

/**
 * Advance the simulation by `dtMs` and paint one frame. Exported so a check
 * can drive the loop itself; the running loop calls it too.
 */
export function frame(dtMs) {
  if (!state) throw new Error('frame() before start()');
  const t0 = nowMs();
  const dt = clamp(Number(dtMs) || 0, 0, 50);
  state.elapsedMs += dt;
  /* the restart notice fades on its own, so the ride is clear again (R53) */
  if (state.restartNotice > 0) state.restartNotice -= 1;
  if (state.phase === 'play') {
    /* The shift clock (R22, R23): `shift.js` drives `state.js`'s own clock, so
       the time of day is still written in exactly one place. */
    const clock = stepShift(state, dt / 1000);
    input.readInto(state);
    /* Q/E ask for the next camera angle; the easing in camera.js spreads the
       turn over frames, so the view swings instead of jumping (R43). */
    if (input.pressed('KeyQ')) turnCamera(state, -1);
    if (input.pressed('KeyE')) turnCamera(state, +1);
    for (const code of ['KeyQ', 'KeyE']) input.consume(code);
    /* The cars move first, so the scooter's collision response this frame is
       against where the traffic actually is (R39, R40, R41). */
    if (traffic) stepTraffic(dt / 1000, state, { world, traffic });
    /* The ride. Steering reads the scooter's own heading only, never the
       camera, so the world path is camera-independent (R45, R56). A car is
       solid to it, which is what stops the scooter and spoils the pizza. */
    stepScooter(state.scooter, dt / 1000, state.controls, trafficWorld(world, traffic ? traffic.cars : []));
    /* The slide: the extra heading, the skid marks painted into the ground
       layer and the dust thrown up (R35, R36, R37, R57). */
    stepDrift(state, dt / 1000, { ground: groundLayer, particles });
    /* The delivery loop: the tip clock, the pizza damage and the spawn timer
       (R26, R30, R32, R33), then the hand-over if we are stopped in a zone. */
    const orderStep = tickOrders(state, dt / 1000, { world });
    const drop = tryDeliver(state, state.scooter);
    /* The shift's books: the pickups, deliveries and hits it produced, and the
       summary the end-of-shift screens will show (R52, R86). */
    collectShift(state, orderStep, drop);
    if (drop.delivered) {
      deliveryFlash(particles, state.scooter);
      audio.play('deliver');
    }
    /* R58: a hit spoils the pizza, so it also gets the short reaction — once
       per contact, on the same edge latch orders.js uses for the damage, so
       grinding along a wall does not hold the ring solid. */
    if (orderStep.collision) {
      collisionFlash(particles, state.scooter);
      audio.play('crash');
    }
    stepParticles(particles, dt / 1000);
    /* Nightfall ends the shift and scores it (R22, R48, R49, R50). */
    if (clock.nightfall) {
      state.shiftSummary = endShift(state);
      audio.play('nightfall');
    }
  }
  state.frames += 1;
  /* The camera follows and settles in every phase, so a turn asked for just
     before a pause still finishes rather than freezing mid-swing. */
  updateCamera(state.camera, state.scooter, dt / 1000);
  const t1 = nowMs();
  const palette = setPaletteTime(state.timeOfDay);
  if (townVisible(state.phase)) {
    drawScene(fb, buildScene(state, palette), lastCam, palette);
    /* dust, skid spray and the reaction ring go on top of the stacks (R57, R58) */
    drawParticles(fb, particles, lastCam, palette);
    presentFramebuffer();
    blitUpscale(fb, viewCtx, CONFIG.UPSCALE);
    /* The HUD is drawn on the display canvas, above the upscaled town, so the
       read-outs stay legible at the low internal resolution (R52, R60). It
       stays up behind the pause, summary, defeat and victory panels, which
       `screenRect` places so they cover none of it (R53). */
    if (hudVisible(state.phase)) {
      lastHud = hudData(state, lastCam, layout);
      drawHud(viewCtx, lastHud, layout, CONFIG.UPSCALE);
    } else {
      lastHud = null;
    }
  } else {
    lastScene = null;
    lastCam = cameraOf(state);
    drawFlatFrame();
    blitUpscaleFromCanvas();
  }
  /* The screens of R51 and R53 — the title control list, pause, shift summary,
     defeat, victory — and the restart notice go on top of whatever was just
     drawn, above the HUD; `screenRect` keeps a panel off every HUD rect. */
  lastScreen = screenData(state, layout);
  if (lastScreen) drawScreen(viewCtx, lastScreen, layout, CONFIG.UPSCALE);
  const t2 = nowMs();
  cost.lastUpdateMs = t1 - t0;
  cost.lastDrawMs = t2 - t1;
  cost.frames += 1;
  cost.updateMs += cost.lastUpdateMs;
  cost.drawMs += cost.lastDrawMs;
  cost.maxUpdateMs = Math.max(cost.maxUpdateMs, cost.lastUpdateMs);
  cost.maxDrawMs = Math.max(cost.maxDrawMs, cost.lastDrawMs);
  cost.maxFrameMs = Math.max(cost.maxFrameMs, cost.lastUpdateMs + cost.lastDrawMs);
  return state.frames;
}

/** Blit the internal canvas to the display canvas without smoothing (R11). */
function blitUpscaleFromCanvas() {
  const factor = CONFIG.UPSCALE;
  viewCtx.imageSmoothingEnabled = false;
  viewCtx.clearRect(0, 0, view.width, view.height);
  viewCtx.drawImage(
    buffer,
    0,
    0,
    CONFIG.INTERNAL_WIDTH,
    CONFIG.INTERNAL_HEIGHT,
    0,
    0,
    CONFIG.INTERNAL_WIDTH * factor,
    CONFIG.INTERNAL_HEIGHT * factor,
  );
}

/** Move the state machine along an allowed transition; returns the new phase. */
export function setPhase(event) {
  if (!state) throw new Error('setPhase() before start()');
  const next = stateSetPhase(state, event);
  return next;
}

/**
 * Publish the live state as `window.__game` (R70). Each data field is a
 * getter/setter onto the current state object, so a check keeps reading the
 * game it is watching even after `restart()` swapped the state out, and a
 * write from a check lands on the live state. The render fields are read-only
 * views of the last frame, so a check can assert against what was drawn.
 */
function expose() {
  const game = {};
  for (const key of DATA_KEYS) {
    Object.defineProperty(game, key, {
      enumerable: true,
      get: () => state[key],
      set: (value) => {
        state[key] = value;
      },
    });
  }
  for (const key of ['town', 'gate']) {
    Object.defineProperty(game, key, { enumerable: true, get: () => state[key] });
  }
  for (const [key, read] of [
    ['scene', () => lastScene],
    ['cam', () => lastCam],
    ['palette', () => lastPalette ?? activePalette()],
    ['framebuffer', () => fb],
    ['groundLayer', () => groundLayer],
    ['world', () => world],
    ['traffic', () => traffic],
    ['particles', () => particles],
    ['hud', () => lastHud],
    ['screen', () => lastScreen],
    ['audio', () => audio],
    ['layout', () => layout],
  ]) {
    Object.defineProperty(game, key, { enumerable: true, get: read });
  }
  window.__game = Object.assign(game, {
    start,
    frame,
    step: (dtMs) => frame(dtMs),
    setPhase,
    restart,
    snapshot: () => snapshot(state),
    frameCost,
    resetCost,
    input,
    screenData: (s = state, l = layout) => screenData(s, l),
    screenRect: (l = layout) => screenRect(l),
    canvas: view,
    buffer,
    viewCtx,
    bufferCtx,
    factor: CONFIG.UPSCALE,
    layoutFor,
    setViewport,
    /* A function, not a getter: reading `__game.groundContact` must give the
       function back, not the result of calling it with no position. */
    groundContact: (pos, cam) => groundContact(pos, cam ?? lastCam),
  });
  return window.__game;
}

/**
 * Re-layout the interface for a window of `width`x`height` and repaint one
 * frame, so a check can look at 1440x900, 1280x720 and a small window without
 * a real resize (R60, R61).
 */
export function setViewport(width, height) {
  layout = layoutFor(width, height);
  if (state) frame(0);
  return layout;
}

/** Put a freshly built state on screen: its ground, its colliders, its camera. */
function mountState() {
  world = colliders(state.town);
  /* The cars are seeded off the run seed through traffic.js, so the same seed
     gives the same traffic (R69) and a restart gets the same cars back. */
  traffic = makeTraffic(state.town, state.seed);
  state.traffic = traffic;
  groundLayer = paintGround(createGround(state.town));
  /* The particle system belongs to the run's seed, so a replay puffs the same
     dust in the same places (R38). */
  particles = createParticles(state.seed ?? CONFIG.SEED);
  /* The camera object belongs to the state; camera.js fills in the eased angle
     and the zoom on it, so `state.camera` keeps its identity across a restart. */
  Object.assign(state.camera, createCamera(state.scooter, state.camera.angleDeg));
}

/** Restart the whole game back to a fresh one from the same seed (R54). */
export function restart() {
  if (!state) throw new Error('restart() before start()');
  state = restartGame(state);
  beginShift(state, 1);
  mountState();
  /* R53: the restart prompt is the notice a fresh run opens with. The
     phase carries over, because R54's restart of a running game keeps playing. */
  state.restartNotice = RESTART_NOTICE_FRAMES;
  audio.play('restart');
  return expose();
}

/** What a key press does to the run, once per press (R53, R54). */
function onAction(event, info) {
  const code = info.code;
  /* R59: a key press is the user interaction that may start sound. */
  audio.ensure();
  if (code === 'Enter' || code === 'NumpadEnter') {
    if (state.phase === 'title') setPhase('start');
    else if (state.phase === 'pause') setPhase('resume');
    /* the shift ended: met target -> the next shift in the opened district
       (R48), lost shift -> the same shift again (R50) */
    else if (state.phase === 'summary') startNextShift(state);
    else if (state.phase === 'defeat') retryShift(state);
  } else if (code === 'KeyR') {
    restart();
  } else if (code === 'KeyP') {
    if (state.phase === 'play') setPhase('pause');
    else if (state.phase === 'pause') setPhase('resume');
  } else if (code === 'KeyM') {
    state.muted = !state.muted;
    audio.setMuted(state.muted);
    if (!state.muted) audio.play('mute');
  }
}

/**
 * Boot (or reset) the game. `seed` is the run seed, `shift` the 1-based shift
 * number. Safe to call again: it rebuilds the state from the seed and keeps
 * the canvases, the input reader and the loop.
 */
export function start(seed = CONFIG.SEED, shift = 1) {
  if (!view) {
    view = document.getElementById('view');
    if (!view) throw new Error('index.html has no <canvas id="view">');
    view.width = CONFIG.INTERNAL_WIDTH * CONFIG.UPSCALE;
    view.height = CONFIG.INTERNAL_HEIGHT * CONFIG.UPSCALE;
    viewCtx = view.getContext('2d');
    if (!viewCtx) throw new Error('canvas 2d context unavailable');
    buffer = document.createElement('canvas');
    buffer.width = CONFIG.INTERNAL_WIDTH;
    buffer.height = CONFIG.INTERNAL_HEIGHT;
    bufferCtx = buffer.getContext('2d');
    if (!bufferCtx) throw new Error('buffer 2d context unavailable');
    fb = createFramebuffer(CONFIG.INTERNAL_WIDTH, CONFIG.INTERNAL_HEIGHT);
    groundFb = createFramebuffer(CONFIG.INTERNAL_WIDTH, CONFIG.INTERNAL_HEIGHT);
    input = createInput({ handler: onAction });
    input.attach(window);
    /* R59: the board exists, but no AudioContext is made until a key press. */
    audio = createAudio();
  }
  state = newGame(seed, shift);
  /* the shift's own books are opened before its first frame (R22, R48) */
  beginShift(state, state.shift);
  mountState();
  expose();
  frame(0);
  if (!rafId) {
    lastTickMs = performance.now();
    const tick = (now) => {
      rafId = requestAnimationFrame(tick);
      const dt = now - lastTickMs;
      lastTickMs = now;
      frame(dt);
    };
    rafId = requestAnimationFrame(tick);
  }
  return window.__game;
}

/**
 * One integer query parameter, or the default. A missing, blank or
 * non-numeric value is not an error: the page boots the game it always
 * booted, so `CONFIG.SEED` stays the answer for `/` (R69).
 */
function intParam(params, name, fallback, min) {
  const raw = params.get(name);
  if (raw === null || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) return fallback;
  return value;
}

/**
 * The URL picks the run: `/?seed=42&shift=2`. This is a normal user input,
 * not a test API — it lets a person (or a browser check, R83) ride a seed
 * they chose instead of the one the page was built with. Nothing here writes
 * state: the values go into `start()`, which builds the game from the seed.
 */
function bootParams() {
  const search = window.location && window.location.search ? window.location.search : '';
  const params = new URLSearchParams(search);
  return {
    seed: intParam(params, 'seed', CONFIG.SEED, Number.MIN_SAFE_INTEGER),
    shift: intParam(params, 'shift', 1, 1),
  };
}

const boot = bootParams();
start(boot.seed, boot.shift);

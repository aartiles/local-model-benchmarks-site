// Game state machine: ready -> driving -> paused -> finished.
//
// The clock is owned by the vehicle state and only advances while the phase is
// `driving`. `setControl('throttle', true)` is the single trigger that leaves
// `ready` (R19); `pause()`/`resume()`/`restart()` cover the R26 flows.

import { MODES } from './config.js';
import { attachRoute, createVehicle, resetVehicle, stepVehicle } from './vehicle.js';

const CONTROL_NAMES = ['throttle', 'brake', 'left', 'right'];

export function createGame(deps = {}) {
  const state = deps.state || createVehicle({ route: deps.route, mode: deps.mode });
  const controls = { throttle: false, brake: false, left: false, right: false };
  const listeners = new Set();

  function emit(event) {
    for (const listener of listeners) {
      try {
        listener(event, state);
      } catch (_) {
        /* a listener must not break the frame loop */
      }
    }
  }

  function startClock() {
    if (state.phase !== 'ready') return false;
    state.phase = 'driving';
    emit('driving');
    return true;
  }

  const game = {
    state,
    controls,
    // The textured coupe is attached once the world loads; physical mode hides
    // it (R16) and virtual mode shows it (R17).
    car: deps.car || null,
    // T012b: the camera rig, so setCameraYaw can store the yaw where the
    // per-frame update reads it. main.js passes it in at boot.
    cameraRig: deps.cameraRig || null,
    cameraYaw: 0,
    // The physical-setup handle is attached by main.js once the overlay exists.
    calibration: null,
    // main.js only calls tick() from the RAF loop while this is true; checks
    // turn it off to step the simulation deterministically.
    autoTick: true,
    // R27: true only while the run was paused because the document became
    // hidden. A manual pause leaves it false, so returning to the tab does not
    // resume a run the player paused on purpose.
    autoPaused: false,

    setCalibration(calibration) {
      this.calibration = calibration || null;
      return this.calibration;
    },

    // R13: the HUD setup button opens the calibration overlay.
    openCalibration() {
      return this.calibration ? this.calibration.open() : null;
    },

    // Delegates to the handle, which is the single emitter of `calibration`.
    confirmCalibration() {
      return this.calibration ? this.calibration.confirm() : null;
    },

    emitCalibration() {
      emit('calibration');
      return state;
    },

    setCar(car) {
      this.car = car || null;
      this.applyMode();
      return this.car;
    },

    // T012b: extra yaw for the physical camera around the road contact point.
    // Virtual mode ignores it; the rig stores it for updateCamera.
    setCameraYaw(radians) {
      const yaw = Number.isFinite(radians) ? radians : 0;
      this.cameraYaw = yaw;
      if (this.cameraRig) this.cameraRig.yaw = yaw;
      return yaw;
    },

    rotateCamera(delta) {
      return this.setCameraYaw(this.cameraYaw + (Number.isFinite(delta) ? delta : 0));
    },

    // R18: switch between physical and virtual views. Visibility follows the
    // mode immediately so checks do not need a frame.
    setMode(mode) {
      if (mode !== MODES.physical && mode !== MODES.virtual) return state.mode;
      state.mode = mode;
      this.applyMode();
      emit('mode');
      return state.mode;
    },

    toggleMode() {
      return this.setMode(state.mode === MODES.physical ? MODES.virtual : MODES.physical);
    },

    applyMode() {
      if (this.car) this.car.visible = state.mode === MODES.virtual;
      return state.mode;
    },

    setControl(name, active) {
      if (!CONTROL_NAMES.includes(name)) return false;
      const next = !!active;
      const wasActive = controls[name];
      controls[name] = next;
      // R19: the first throttle press starts the clock; nothing else does.
      if (name === 'throttle' && next && !wasActive) startClock();
      return true;
    },

    tick(dt) {
      const step = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
      if (state.phase === 'ready' && controls.throttle) startClock();
      if (state.phase !== 'driving') return state;
      stepVehicle(state, controls, step);
      if (state.phase === 'finished') emit('finished');
      return state;
    },

    pause() {
      if (state.phase === 'driving') {
        state.phase = 'paused';
        emit('paused');
      }
      return state.phase;
    },

    resume() {
      // A manual resume (or the auto-resume below) clears the auto-pause flag.
      this.autoPaused = false;
      if (state.phase === 'paused') {
        state.phase = 'driving';
        emit('driving');
      }
      return state.phase;
    },

    // R27: pause only a run in progress when the document becomes hidden, and
    // resume on return only if this handler paused it. A manual pause stays
    // paused because it never sets `autoPaused`.
    handleVisibilityChange() {
      const hidden = typeof document !== 'undefined' && !!document.hidden;
      if (hidden) {
        if (state.phase === 'driving') {
          this.autoPaused = true;
          this.pause();
        }
      } else if (this.autoPaused) {
        this.resume();
      }
      return state.phase;
    },

    restart() {
      resetVehicle(state);
      for (const name of CONTROL_NAMES) controls[name] = false;
      this.autoPaused = false;
      emit('restart');
      return state;
    },

    setRoute(route) {
      attachRoute(state, route);
      return state;
    },

    on(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  // R27: the game owns the auto-pause flow, so every entry point (the app and
  // the checks) gets the same behaviour from one listener.
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => game.handleVisibilityChange());
  }

  return game;
}

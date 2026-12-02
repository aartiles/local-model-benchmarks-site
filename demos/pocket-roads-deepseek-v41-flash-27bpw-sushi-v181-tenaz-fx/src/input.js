// Pointer/touch pads and keyboard controls.
//
// Every pointer is captured by the pad it started on, so two fingers can hold
// steering and throttle at the same time and releasing one leaves the other
// active (R9, R10). Keyboard WASD/arrows mirror the pads; Escape pauses (R11,
// R12). The exported `state` is the live control snapshot checks read.

const KEY_CONTROLS = new Map([
  ['w', 'throttle'],
  ['arrowup', 'throttle'],
  ['s', 'brake'],
  ['arrowdown', 'brake'],
  ['a', 'left'],
  ['arrowleft', 'left'],
  ['d', 'right'],
  ['arrowright', 'right'],
]);

const CONTROL_NAMES = ['left', 'right', 'throttle', 'brake'];

export function createInput(el, handlers = {}) {
  const root = el || document;
  const steerPad = root.querySelector('#steer-pad');
  const pedalPad = root.querySelector('#pedal-pad');
  const pads = [steerPad, pedalPad].filter(Boolean);

  const state = {
    left: false,
    right: false,
    throttle: false,
    brake: false,
    steer: 0,
    pointers: 0,
  };

  const keys = { left: false, right: false, throttle: false, brake: false };
  const activePointers = new Map(); // pointerId -> { control, pad }
  let lastSteer = 0;
  let lastThrottle = false;
  let lastBrake = false;

  // A press on a pad key uses that key's control; a press on the pad itself
  // (the gap between keys) falls back to the pad's left/right half.
  function controlFor(pad, event) {
    const direct = event.target && event.target.closest
      ? event.target.closest('[data-control]')
      : null;
    if (direct && pad.contains(direct)) return direct.dataset.control;
    const rect = pad.getBoundingClientRect();
    const leftHalf = event.clientX < rect.left + rect.width / 2;
    if (pad === steerPad) return leftHalf ? 'left' : 'right';
    return leftHalf ? 'brake' : 'throttle';
  }

  function pointerCounts() {
    const out = { left: 0, right: 0, throttle: 0, brake: 0 };
    for (const entry of activePointers.values()) out[entry.control] += 1;
    return out;
  }

  function paint() {
    for (const pad of pads) {
      for (const button of pad.querySelectorAll('[data-control]')) {
        const name = button.dataset.control;
        button.dataset.active = state[name] ? 'true' : 'false';
        button.setAttribute('aria-pressed', state[name] ? 'true' : 'false');
      }
    }
  }

  function apply() {
    const held = pointerCounts();
    state.left = held.left > 0 || keys.left;
    state.right = held.right > 0 || keys.right;
    state.throttle = held.throttle > 0 || keys.throttle;
    state.brake = held.brake > 0 || keys.brake;
    state.steer = (state.left ? -1 : 0) + (state.right ? 1 : 0);
    state.pointers = activePointers.size;

    if (state.steer !== lastSteer) {
      lastSteer = state.steer;
      if (handlers.onSteer) handlers.onSteer(state.steer);
    }
    if (state.throttle !== lastThrottle) {
      lastThrottle = state.throttle;
      if (handlers.onThrottle) handlers.onThrottle(state.throttle);
    }
    if (state.brake !== lastBrake) {
      lastBrake = state.brake;
      if (handlers.onBrake) handlers.onBrake(state.brake);
    }
    paint();
  }

  function press(pad, event) {
    if (activePointers.has(event.pointerId)) return;
    activePointers.set(event.pointerId, { control: controlFor(pad, event), pad });
    // Capture on the pad, not the key: the pointer keeps reporting to the same
    // control even when the finger slides off the key.
    try {
      pad.setPointerCapture(event.pointerId);
    } catch (_) {
      /* synthetic or already-released pointers cannot be captured */
    }
    apply();
  }

  function release(event) {
    const entry = activePointers.get(event.pointerId);
    if (!entry) return;
    activePointers.delete(event.pointerId);
    try {
      if (entry.pad.hasPointerCapture(event.pointerId)) {
        entry.pad.releasePointerCapture(event.pointerId);
      }
    } catch (_) {
      /* capture may already be gone */
    }
    apply();
  }

  for (const pad of pads) {
    pad.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      press(pad, event);
    });
    pad.addEventListener('pointerup', (event) => {
      event.preventDefault();
      release(event);
    });
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('lostpointercapture', release);
    pad.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  function onKeyDown(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape') {
      if (handlers.onPause) handlers.onPause();
      return;
    }
    const control = KEY_CONTROLS.get(String(event.key).toLowerCase());
    if (!control) return;
    event.preventDefault();
    keys[control] = true;
    apply();
  }

  function onKeyUp(event) {
    const control = KEY_CONTROLS.get(String(event.key).toLowerCase());
    if (!control) return;
    event.preventDefault();
    keys[control] = false;
    apply();
  }

  function onBlur() {
    for (const name of CONTROL_NAMES) keys[name] = false;
    activePointers.clear();
    apply();
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  apply();

  return {
    state,
    pads: { steer: steerPad, pedal: pedalPad },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}

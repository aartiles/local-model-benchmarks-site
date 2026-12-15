// Driving input bindings. Each on-screen control owns its pointers
// independently, so two thumbs can steer and press a pedal at the same
// time (R7), and releasing or canceling one touch clears only the control
// that held it (R8). Keyboard mirrors the same controls for desktop
// driving (R9): WASD and arrow keys.
//
// Short throttle taps can begin and end between frame samples, so a
// completed press is retained as a one-shot pending flag that the frame
// loop reads with consumeThrottlePress() (R17: the clock starts on the
// first throttle input). clear() drops held state and any unconsumed
// press at run boundaries, and keeps track of which keys are still
// physically down so OS key-repeat does not reactivate a cleared control.

const CONTROL_KEYS = ['left', 'right', 'throttle', 'brake'];

const CODE_TO_CONTROL = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyW: 'throttle',
  ArrowUp: 'throttle',
  KeyS: 'brake',
  ArrowDown: 'brake',
};

const NAME_TO_CONTROL = {
  a: 'left',
  arrowleft: 'left',
  d: 'right',
  arrowright: 'right',
  w: 'throttle',
  arrowup: 'throttle',
  s: 'brake',
  arrowdown: 'brake',
};

function controlForKeyEvent(event) {
  if (event.code && CODE_TO_CONTROL[event.code]) return CODE_TO_CONTROL[event.code];
  const name = (event.key ?? '').toLowerCase();
  return NAME_TO_CONTROL[name] ?? null;
}

// controls: { left, right, throttle, brake } — the on-screen elements.
// Returns an object exposing logical values: steer in [-1, 1] (negative
// = left), throttle and brake in [0, 1], plus clear() and dispose().
export function bindInput(controls) {
  const elements = {};
  for (const key of CONTROL_KEYS) elements[key] = controls?.[key] ?? null;

  const first = elements.left || elements.right || elements.throttle || elements.brake;
  const doc = first?.ownerDocument ?? globalThis.document ?? null;
  const win = doc?.defaultView ?? globalThis;

  const state = {};
  // Each control tracks its held pointers and held keys individually, so
  // releasing one of two keys mapped to the same control (e.g. W then
  // ArrowUp) keeps the control held while the other key remains down.
  for (const key of CONTROL_KEYS) state[key] = { pointers: new Set(), keys: new Set() };

  // Keys still physically down, even after clear(). Key-repeat keydowns
  // for these ids are ignored until the keyup arrives, so a control
  // cleared at a run boundary stays cleared while the finger/key rests.
  const physicallyDown = new Set();

  // One-shot throttle press flag: armed on throttle onset (inactive ->
  // active) and observable exactly once via consumeThrottlePress().
  let throttlePressPending = false;

  const active = (key) => state[key].pointers.size > 0 || state[key].keys.size > 0;

  const detach = [];

  function attach(target, type, fn) {
    target.addEventListener(type, fn);
    detach.push(() => target.removeEventListener(type, fn));
  }

  for (const key of CONTROL_KEYS) {
    const el = elements[key];
    if (!el) continue;
    const held = state[key].pointers;
    attach(el, 'pointerdown', (event) => {
      const id = event.pointerId ?? 0;
      // A pointer press that takes the throttle from idle to active is a
      // discrete press, retained until consumed (R17).
      if (key === 'throttle' && !active('throttle')) throttlePressPending = true;
      held.add(id);
      // Own this pointer so its up/cancel always lands on this control,
      // even if the finger slides off the button.
      if (typeof el.setPointerCapture === 'function') {
        try { el.setPointerCapture(id); } catch { /* pointer already gone */ }
      }
      // Block touch scrolling / double-tap zoom inside the controls.
      if (event.cancelable !== false && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    });
    const release = (event) => held.delete(event.pointerId ?? 0);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      attach(el, type, release);
    }
  }

  if (win && typeof win.addEventListener === 'function') {
    attach(win, 'keydown', (event) => {
      const key = controlForKeyEvent(event);
      if (!key) return;
      const id = event.code || event.key;
      const isArrow = (event.code ?? '').startsWith('Arrow') ||
        (event.key ?? '').startsWith('Arrow');
      // Arrows would scroll the page while driving; suppress repeats too.
      if (isArrow && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      // A repeat keydown never records input: the control may have been
      // cleared (or blurred) while the key stayed down, and after a blur
      // the physical state is forgotten, so honour event.repeat here too
      // to keep stale held keys from restarting the clock (R17/R24).
      if (event.repeat) return;
      if (physicallyDown.has(id)) return;
      physicallyDown.add(id);
      if (key === 'throttle' && !active('throttle')) throttlePressPending = true;
      state[key].keys.add(id);
    });
    attach(win, 'keyup', (event) => {
      const key = controlForKeyEvent(event);
      if (!key) return;
      const id = event.code || event.key;
      physicallyDown.delete(id);
      state[key].keys.delete(id);
    });
    // Losing focus mid-press would otherwise leave a control stuck held.
    // The physical key state is unknown across a focus loss, so forget it
    // too and let the next keydown be a fresh press.
    attach(win, 'blur', () => {
      clear();
      physicallyDown.clear();
    });
  }

  function clear() {
    for (const key of CONTROL_KEYS) {
      state[key].pointers.clear();
      state[key].keys.clear();
    }
    // Stale presses must not start a new run's clock (R17/R24).
    throttlePressPending = false;
  }

  function disposeAll() {
    clear();
    physicallyDown.clear();
  }

  return {
    get steer() {
      return (active('right') ? 1 : 0) - (active('left') ? 1 : 0);
    },
    get throttle() {
      return active('throttle') ? 1 : 0;
    },
    get brake() {
      return active('brake') ? 1 : 0;
    },
    // Returns true once for each retained throttle press (onset), so a
    // tap that began and ended between samples still starts the clock.
    consumeThrottlePress() {
      const pending = throttlePressPending;
      throttlePressPending = false;
      return pending;
    },
    active,
    clear,
    dispose() {
      while (detach.length) detach.pop()();
      disposeAll();
    },
  };
}

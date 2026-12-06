// src/input.js — the thumb and keyboard controls (R5, R6, R7).
//
// One `InputState` ({steer, throttle, brake}) is the single place the controls
// live; `main.js` builds it once and `simulate()` hands it to `car.update`.
// Two sources write it:
//
//   * touch — the left `#steer-zone` and the right `#throttle-zone` /
//     `#brake-zone`. Each control remembers the ONE touch identifier that owns
//     it, so a second finger landing on an already-occupied pad is ignored and
//     `touchend` / `touchcancel` of a finger clears only the control that
//     finger owns (R6). The three pads are three separate controls with three
//     separate owners, so steer + gas + brake can all be held at once.
//   * keyboard — WASD and the arrows on desktop (R7). Every key owns one axis
//     and is remembered while held, so releasing one key never clears another
//     axis, and a key release never clears a control a finger is holding.
//     Escape is deliberately untouched here: pause is T012.
//
// A control is owned by the touch if a finger holds it, otherwise by the keys;
// `recompute()` is the only writer of the axes, which is what keeps the two
// sources independent.
//
// Sign convention (same as src/car.js): `steer` is positive to the LEFT,
// `throttle` and `brake` are 0..1.
/** The three axes the car consumes. `main.js` keeps one instance alive. */
export class InputState {
  /** @param {Partial<InputState>} [initial] optional starting values */
  constructor(initial) {
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    if (initial) Object.assign(this, initial);
  }

  /**
   * Zero every axis. Note: this is the *weak* reset — the touch owners are
   * kept, so a finger still down re-engages its pad on the next event. A
   * restart or pause must call the controller's reset (`__PR.debug.input.reset()`),
   * which drops the owners too.
   */
  reset() {
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    return this;
  }

  /** @returns {{steer:number,throttle:number,brake:number}} a plain copy. */
  snapshot() {
    return { steer: this.steer, throttle: this.throttle, brake: this.brake };
  }
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * key `code` -> the control it drives. `steerLeft` / `steerRight` are separate
 * so holding both cancels instead of fighting. Escape is not here on purpose.
 */
export const KEY_BINDINGS = Object.freeze({
  KeyW: "throttle",
  ArrowUp: "throttle",
  KeyS: "brake",
  ArrowDown: "brake",
  KeyA: "steerLeft",
  ArrowLeft: "steerLeft",
  KeyD: "steerRight",
  ArrowRight: "steerRight",
});

/** The touch controls, in the order the pads sit on screen (R5). */
export const TOUCH_CONTROLS = Object.freeze(["steer", "throttle", "brake"]);

/** The keys that own a control, for the highlight and the cancel logic.
 *  Derived from KEY_BINDINGS so a new binding can never be missed by reset(). */
const KEY_CONTROLS = [...new Set(Object.values(KEY_BINDINGS))];

/**
 * Elements a thumb tap belongs to, not to a control pad. A real button that
 * overlaps a pad (the pause overlay's restart button sits over `#brake-zone`)
 * must keep its click: a finger that lands on one of these owns no pad, and
 * the event is not `preventDefault()`ed, so the browser still fires the click.
 */
const INTERACTIVE_SELECTOR = "button, a, input, select, textarea, [role=\"button\"]";

/** Steer at the very edge of the pad (1 = full lock at the outer edge). */
const TOUCH_STEER_SCALE = 1;

/**
 * Wire the DOM to an InputState.
 *
 * @param {object} [opts]
 *   {InputState} [state]      the object to write (mutated in place)
 *   {Document}   [doc]        document to bind on (default `document`)
 *   {object}     [zones]      control id -> element (default: the T002 ids)
 *   {Function}   [onChange]   called after any axis change, with the state
 * @returns {object} controller: {state, reset, activeTouches, heldKeys, handle, detach}
 */
export function createInputController({
  state = new InputState(),
  doc = typeof document === "undefined" ? null : document,
  zones = null,
  onChange = null,
} = {}) {
  const els = zones || {
    steer: doc && doc.getElementById("steer-zone"),
    throttle: doc && doc.getElementById("throttle-zone"),
    brake: doc && doc.getElementById("brake-zone"),
  };

  /** control id -> the touch identifier that owns it (null = free). */
  const owner = { steer: null, throttle: null, brake: null };
  /** key-control id -> the codes currently held for it. */
  const keys = { throttle: new Set(), brake: new Set(), steerLeft: new Set(), steerRight: new Set() };
  /** the steer value the owning finger last reported, kept across moves. */
  let touchSteer = 0;

  /** Which pad contains this point? Rect hit-test, so the pad is the target. */
  function zoneAt(clientX, clientY) {
    for (const id of TOUCH_CONTROLS) {
      const el = els[id];
      if (!el || !el.getBoundingClientRect) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return id;
    }
    return null;
  }

  /** Finger position inside the steering pad -> steer, positive to the left. */
  function steerFromTouch(touch) {
    const el = els.steer;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return 0;
    const half = r.width / 2;
    const side = clamp((r.left + half - touch.clientX) / half, -1, 1);
    return side * TOUCH_STEER_SCALE;
  }

  /**
   * Did this finger land on something pressable? `touch.target` is fixed at
   * touchstart, so this stays true for the whole gesture, which is exactly how
   * the browser decides who gets the click.
   */
  function onInteractiveTarget(touch) {
    const el = touch && touch.target;
    if (!el || typeof el.closest !== "function") return false;
    return !!el.closest(INTERACTIVE_SELECTOR);
  }

  /** Is this identifier already the owner of some pad? */
  function isOwner(identifier) {
    for (const control of TOUCH_CONTROLS) if (owner[control] === identifier) return true;
    return false;
  }

  /**
   * Claim the pad under this finger, if it is free. Returns the control, or
   * null. A finger on a button never claims a pad (R20/R27 keep their clicks).
   */
  function claim(touch) {
    if (onInteractiveTarget(touch)) return null;
    const control = zoneAt(touch.clientX, touch.clientY);
    if (!control || owner[control] !== null) return null;
    owner[control] = touch.identifier;
    if (control === "steer") touchSteer = steerFromTouch(touch);
    return control;
  }

  /** The one writer of the axes: touch owns a pad, else the keys do. */
  function recompute() {
    const keySteer = (keys.steerLeft.size ? 1 : 0) - (keys.steerRight.size ? 1 : 0);
    state.steer = owner.steer !== null ? touchSteer : keySteer;
    state.throttle = owner.throttle !== null ? 1 : keys.throttle.size ? 1 : 0;
    state.brake = owner.brake !== null ? 1 : keys.brake.size ? 1 : 0;
    mark("steer", state.steer !== 0);
    mark("throttle", state.throttle > 0);
    mark("brake", state.brake > 0);
    if (onChange) onChange(state);
  }

  function mark(control, on) {
    const el = els[control];
    if (el && el.classList) el.classList.toggle("is-on", !!on);
  }

  /** All fingers still down, including the ones this event did not change. */
  function activeTouchesOf(event) {
    const list = event.touches ? Array.from(event.touches) : [];
    if (event.type === "touchend" || event.type === "touchcancel") return list;
    for (const t of event.changedTouches || []) {
      if (!list.some((a) => a.identifier === t.identifier)) list.push(t);
    }
    return list;
  }

  function onTouchStart(event) {
    let changed = false;
    let interactive = false;
    for (const t of event.changedTouches || []) {
      if (onInteractiveTarget(t)) {
        interactive = true;
        continue; // a button under the finger wins; the pad never sees it
      }
      if (claim(t) !== null) changed = true;
    }
    if (!changed) return;
    // never suppress the click of a pressable element sharing this event
    if (event.cancelable && !interactive) event.preventDefault();
    recompute();
  }

  /** The live coordinates of a finger, from the full touch list. */
  function positionIn(live, touch) {
    for (const t of live) if (t.identifier === touch.identifier) return { clientX: t.clientX, clientY: t.clientY };
    return { clientX: touch.clientX, clientY: touch.clientY };
  }

  function onTouchMove(event) {
    const live = activeTouchesOf(event);
    let changed = false;
    let interactive = false;
    for (const t of event.changedTouches || []) {
      if (owner.steer === t.identifier) {
        const next = steerFromTouch(positionIn(live, t));
        if (next !== touchSteer) {
          touchSteer = next;
          changed = true;
        }
        continue;
      }
      if (isOwner(t.identifier)) continue; // this finger already drives another pad
      if (onInteractiveTarget(t)) {
        interactive = true;
        continue;
      }
      // a finger that started off-pad and slid in takes the pad (R6)
      if (claim(t) !== null) changed = true;
    }
    if (!changed) return;
    if (event.cancelable && !interactive) event.preventDefault();
    recompute();
  }

  /** touchend and touchcancel: clear only the controls the lifted fingers own. */
  function onTouchEnd(event) {
    let changed = false;
    for (const t of event.changedTouches || []) {
      for (const control of TOUCH_CONTROLS) {
        if (owner[control] !== t.identifier) continue;
        owner[control] = null;
        if (control === "steer") touchSteer = 0;
        changed = true;
      }
    }
    if (changed) recompute();
  }

  function onKeyDown(event) {
    if (event.repeat) return; // the axis is held state; we never rely on key repeat
    const control = KEY_BINDINGS[event.code];
    if (!control) return; // Escape and every other key belong to another card
    event.preventDefault();
    keys[control].add(event.code);
    recompute();
  }

  function onKeyUp(event) {
    const control = KEY_BINDINGS[event.code];
    if (!control) return;
    event.preventDefault();
    keys[control].delete(event.code);
    recompute();
  }

  /** Losing focus must not leave the car driving itself. */
  function onBlur() {
    for (const set of Object.values(keys)) set.clear();
    for (const control of TOUCH_CONTROLS) owner[control] = null;
    touchSteer = 0;
    recompute();
  }

  const touchOpts = { passive: false };
  if (doc) {
    doc.addEventListener("touchstart", onTouchStart, touchOpts);
    doc.addEventListener("touchmove", onTouchMove, touchOpts);
    doc.addEventListener("touchend", onTouchEnd, touchOpts);
    doc.addEventListener("touchcancel", onTouchEnd, touchOpts);
    doc.addEventListener("keydown", onKeyDown);
    doc.addEventListener("keyup", onKeyUp);
    if (typeof window !== "undefined") window.addEventListener("blur", onBlur);
  }

  return {
    state,
    /** Drop every held control (restart, pause, lost focus). */
    reset() {
      for (const control of TOUCH_CONTROLS) owner[control] = null;
      for (const name of KEY_CONTROLS) keys[name].clear();
      touchSteer = 0;
      recompute();
      return state;
    },
    /** [{control, id}] — which finger owns which pad right now. */
    get activeTouches() {
      return TOUCH_CONTROLS.filter((c) => owner[c] !== null).map((c) => ({ control: c, id: owner[c] }));
    },
    /** The key codes currently held, sorted. */
    get heldKeys() {
      const out = [];
      for (const name of KEY_CONTROLS) for (const code of keys[name]) out.push(code);
      return out.sort();
    },
    /** Feed an event by hand (checks, or a future on-screen control). */
    handle: {
      touchstart: onTouchStart,
      touchmove: onTouchMove,
      touchend: onTouchEnd,
      touchcancel: onTouchEnd,
      keydown: onKeyDown,
      keyup: onKeyUp,
    },
    detach() {
      if (!doc) return;
      doc.removeEventListener("touchstart", onTouchStart, touchOpts);
      doc.removeEventListener("touchmove", onTouchMove, touchOpts);
      doc.removeEventListener("touchend", onTouchEnd, touchOpts);
      doc.removeEventListener("touchcancel", onTouchEnd, touchOpts);
      doc.removeEventListener("keydown", onKeyDown);
      doc.removeEventListener("keyup", onKeyUp);
      if (typeof window !== "undefined") window.removeEventListener("blur", onBlur);
    },
  };
}

/**
 * src/util/input.js — the keyboard.
 *
 * The game owns every key it uses, so a press never scrolls the page and never
 * triggers the browser's default for that key (R51, R83). `attach()` records
 * the raw down/up state and also calls a handler, so `main.js` can react to a
 * press once while the scooter rules (T013) poll what is held down.
 *
 * DOM-free import: the module itself touches nothing until `attach()` is
 * called with an event target, so Node checks can import and test the key
 * table and the scroll decision without a browser.
 */

/** Every key code the game reads, in the groups the title screen lists (R51). */
export const KEY_GROUPS = {
  move: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'],
  camera: ['KeyQ', 'KeyE'],
  brake: ['Space'],
  pause: ['KeyP'],
  mute: ['KeyM'],
  confirm: ['Enter', 'NumpadEnter'],
  restart: ['KeyR'],
};

/** Flat list of the codes the game reads. */
export const GAME_KEYS = [...new Set(Object.values(KEY_GROUPS).flat())];

/**
 * Codes whose browser default would move the page or the focus: the arrows and
 * Space scroll, Enter re-activates a focused control. The game always takes
 * these, so the page never scrolls (R51, R83).
 */
export const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'NumpadEnter'];

/** Does this key belong to the game? */
export function isGameKey(code) {
  return GAME_KEYS.includes(code);
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Would the browser scroll or re-activate something on this key? */
export function blocksScroll(code) {
  return SCROLL_KEYS.includes(code);
}

/** Which group a code is in, for the title screen and the checks. */
export function groupOf(code) {
  for (const [group, codes] of Object.entries(KEY_GROUPS)) {
    if (codes.includes(code)) return group;
  }
  return null;
}

/**
 * A fresh input reader. `down(code)` is true while the key is held,
 * `pressed(code)` is true only on the frame after the press, and `consume()`
 * clears it. `handler(event, info)` is called for every game key.
 */
export function createInput({ handler = null } = {}) {
  const held = new Set();
  const tapped = new Set();
  let detached = null;

  const onKeyDown = (event) => {
    const code = event.code;
    if (!isGameKey(code)) return;
    /* The game owns these keys: they must never scroll the page. */
    if (blocksScroll(code) && typeof event.preventDefault === 'function') event.preventDefault();
    if (!event.repeat) tapped.add(code);
    held.add(code);
    if (handler) handler(event, { code, group: groupOf(code), repeat: !!event.repeat });
  };

  const onKeyUp = (event) => {
    const code = event.code;
    if (!isGameKey(code)) return;
    if (blocksScroll(code) && typeof event.preventDefault === 'function') event.preventDefault();
    held.delete(code);
  };

  return {
    /** Start reading keys from an event target (window in the browser). */
    attach(target) {
      target.addEventListener('keydown', onKeyDown);
      target.addEventListener('keyup', onKeyUp);
      detached = () => {
        target.removeEventListener('keydown', onKeyDown);
        target.removeEventListener('keyup', onKeyUp);
      };
      return this;
    },
    detach() {
      if (detached) detached();
      detached = null;
    },
    down: (code) => held.has(code),
    pressed: (code) => tapped.has(code),
    consume(code) {
      tapped.delete(code);
    },
    /** Held state as the rules want it: -1 / 0 / +1 on each axis. */
    axis(negative, positive) {
      return (held.has(positive) ? 1 : 0) - (held.has(negative) ? 1 : 0);
    },
    /**
     * Fold the held keys into `state.controls` (throttle, steer, brake). Each
     * axis is always -1, 0 or +1: arrows and WASD are two names for the same
     * axis, so holding both must not double the request the rules get.
     */
    readInto(state) {
      const controls = state.controls;
      controls.throttle = clamp(this.axis('ArrowDown', 'ArrowUp') + this.axis('KeyS', 'KeyW'), -1, 1);
      controls.steer = clamp(this.axis('ArrowLeft', 'ArrowRight') + this.axis('KeyA', 'KeyD'), -1, 1);
      controls.brake = held.has('Space');
      return controls;
    },
    held: () => [...held],
    /** Feed one event from outside a browser — used by the input check. */
    handle(event) {
      if (!event) return;
      if (event.type === 'keyup') onKeyUp(event);
      else onKeyDown(event);
    },
  };
}

export default createInput;

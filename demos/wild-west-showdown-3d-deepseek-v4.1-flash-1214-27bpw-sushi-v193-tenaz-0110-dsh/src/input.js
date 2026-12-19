// Unified desktop + touch input for Wild West Showdown 3D.
//
// Desktop: WASD / arrow keys move, Shift runs, mouse drag on the canvas orbits
// the camera, a left click (press + release without dragging) shoots, E
// interacts/challenges and Escape pauses.
//
// Touch: a virtual joystick on the left, a clear drag area on the right for
// the camera, a large action/shoot button and an interact button (shown when
// near an opponent). All touch controls use Pointer Events with per-pointer
// tracking so multi-touch (move + look + action) works simultaneously.

const MOVE_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
]);

const CLICK_SLOP = 6;
const JOYSTICK_DEADZONE = 0.12;

function isUiTarget(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return !!target.closest(
    'button, input, select, textarea, a, .hud, .start-screen, .touch-controls, .touch-btn'
  );
}

export function createInput({ canvas, dom = {}, config = {} } = {}) {
  const doc = (canvas && canvas.ownerDocument) || document;
  const win = doc.defaultView || window;
  const body = doc.body;
  const options = dom && typeof dom === 'object' ? dom : {};

  // ---------- Touch control DOM -------------------------------------------
  let touchRoot = options.touchControls || doc.getElementById('touch-controls');
  let createdRoot = false;
  if (!touchRoot) {
    createdRoot = true;
    touchRoot = doc.createElement('div');
    touchRoot.id = 'touch-controls';
    touchRoot.className = 'touch-controls';
    touchRoot.innerHTML = [
      '<div id="touch-joystick" class="touch-zone touch-joystick" aria-label="Movement joystick">',
      '  <div id="touch-joystick-knob" class="touch-joystick-knob"></div>',
      '</div>',
      '<div id="touch-look-zone" class="touch-zone touch-look-zone" aria-label="Camera look area"></div>',
      '<button id="touch-action-button" class="touch-btn touch-action-button" type="button" aria-label="Shoot">FIRE</button>',
      '<button id="touch-interact-button" class="touch-btn touch-interact-button touch-hidden" type="button" aria-label="Challenge">DUEL</button>',
      '<button id="touch-pause-button" class="touch-btn touch-pause-button" type="button" aria-label="Pause">II</button>',
    ].join('\n');
    body.appendChild(touchRoot);
  }

  const joystick = options.joystick || touchRoot.querySelector('#touch-joystick');
  const joystickKnob = touchRoot.querySelector('#touch-joystick-knob');
  const lookZone = options.lookZone || touchRoot.querySelector('#touch-look-zone');
  const actionButton = options.actionButton || touchRoot.querySelector('#touch-action-button');
  const interactButton = options.interactButton || touchRoot.querySelector('#touch-interact-button');
  const pauseButton = options.pauseButton || touchRoot.querySelector('#touch-pause-button');

  // ---------- State --------------------------------------------------------
  const keys = new Set();
  let touchMode = false;
  let disposed = false;

  const joystickState = {
    active: false,
    pointerId: null,
    originX: 0,
    originY: 0,
    radius: 56,
    x: 0,
    y: 0,
  };

  // Active look/camera drag pointer (mouse on canvas or touch on look zone).
  let lookPointer = null;
  // Mouse press bookkeeping so a drag does not also count as a shot.
  let mousePress = null;

  let aimDx = 0;
  let aimDy = 0;
  let lastAimDelta = { x: 0, y: 0 };
  let shootQueued = false;
  let interactQueued = false;
  let pauseQueued = false;
  let interactVisible = false;

  // ---------- Touch mode ---------------------------------------------------
  function setTouchMode(value) {
    const next = !!value;
    if (touchMode === next) return;
    touchMode = next;
    if (body && body.classList) body.classList.toggle('touch-mode', touchMode);
    if (touchRoot && touchRoot.classList) touchRoot.classList.toggle('touch-active', touchMode);
  }

  function setInteractVisible(visible) {
    interactVisible = !!visible;
    if (interactButton) {
      interactButton.classList.toggle('touch-hidden', !interactVisible);
      interactButton.setAttribute('aria-hidden', interactVisible ? 'false' : 'true');
    }
  }

  // ---------- Joystick -----------------------------------------------------
  function updateJoystick(clientX, clientY) {
    const maxR = joystickState.radius || 56;
    let dx = clientX - joystickState.originX;
    let dy = clientY - joystickState.originY;
    const len = Math.hypot(dx, dy);
    if (len > maxR) {
      dx = (dx / len) * maxR;
      dy = (dy / len) * maxR;
    }
    joystickState.x = dx / maxR;
    joystickState.y = dy / maxR;
    if (joystickKnob) {
      joystickKnob.style.transform = 'translate(' + dx.toFixed(1) + 'px, ' + dy.toFixed(1) + 'px)';
    }
  }

  function resetJoystick() {
    joystickState.active = false;
    joystickState.pointerId = null;
    joystickState.x = 0;
    joystickState.y = 0;
    if (joystickKnob) joystickKnob.style.transform = 'translate(0px, 0px)';
  }

  function onJoystickDown(event) {
    if (event.pointerType === 'touch') setTouchMode(true);
    if (event.cancelable) event.preventDefault();
    if (joystickState.active) return;
    const rect = joystick ? joystick.getBoundingClientRect() : null;
    const cx = rect && rect.width ? rect.left + rect.width / 2 : event.clientX;
    const cy = rect && rect.height ? rect.top + rect.height / 2 : event.clientY;
    joystickState.active = true;
    joystickState.pointerId = event.pointerId;
    joystickState.originX = cx;
    joystickState.originY = cy;
    joystickState.radius = rect && rect.width ? Math.max(24, rect.width * 0.36) : 56;
    joystickState.x = 0;
    joystickState.y = 0;
    try {
      if (joystick && joystick.setPointerCapture) joystick.setPointerCapture(event.pointerId);
    } catch (_) {}
    updateJoystick(event.clientX, event.clientY);
  }

  // ---------- Look / camera drag ------------------------------------------
  function startLook(pointerId, x, y, source) {
    if (lookPointer) return;
    lookPointer = { pointerId, x, y, source };
  }

  function onCanvasPointerDown(event) {
    if (event.pointerType === 'touch') {
      setTouchMode(true);
      return;
    }
    if (event.button !== 0) return;
    if (isUiTarget(event.target)) return;
    if (lookPointer) return;
    startLook(event.pointerId, event.clientX, event.clientY, 'canvas');
    mousePress = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    try {
      if (canvas && canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
    } catch (_) {}
    if (event.cancelable) event.preventDefault();
  }

  function onLookZoneDown(event) {
    if (event.pointerType === 'touch') setTouchMode(true);
    if (event.cancelable) event.preventDefault();
    if (lookPointer) return;
    startLook(event.pointerId, event.clientX, event.clientY, 'look');
    try {
      if (lookZone && lookZone.setPointerCapture) lookZone.setPointerCapture(event.pointerId);
    } catch (_) {}
  }

  function onPointerMove(event) {
    if (event.pointerType === 'touch') setTouchMode(true);

    if (lookPointer && event.pointerId === lookPointer.pointerId) {
      const dx = event.clientX - lookPointer.x;
      const dy = event.clientY - lookPointer.y;
      lookPointer.x = event.clientX;
      lookPointer.y = event.clientY;
      aimDx += dx;
      aimDy += dy;
      if (mousePress && mousePress.pointerId === event.pointerId) {
        if (
          Math.hypot(event.clientX - mousePress.startX, event.clientY - mousePress.startY) >
          CLICK_SLOP
        ) {
          mousePress.moved = true;
        }
      }
      if (event.cancelable) event.preventDefault();
    }

    if (joystickState.active && event.pointerId === joystickState.pointerId) {
      updateJoystick(event.clientX, event.clientY);
      if (event.cancelable) event.preventDefault();
    }
  }

  function onPointerUp(event) {
    if (lookPointer && event.pointerId === lookPointer.pointerId) {
      if (mousePress && mousePress.pointerId === event.pointerId) {
        if (!mousePress.moved) shootQueued = true;
        mousePress = null;
      }
      lookPointer = null;
    }
    if (joystickState.active && event.pointerId === joystickState.pointerId) {
      resetJoystick();
    }
  }

  function onPointerCancel(event) {
    if (lookPointer && event.pointerId === lookPointer.pointerId) {
      if (mousePress && mousePress.pointerId === event.pointerId) mousePress = null;
      lookPointer = null;
    }
    if (joystickState.active && event.pointerId === joystickState.pointerId) {
      resetJoystick();
    }
  }

  // ---------- Buttons ------------------------------------------------------
  function onActionDown(event) {
    if (event.pointerType === 'touch') setTouchMode(true);
    if (event.cancelable) event.preventDefault();
    shootQueued = true;
    if (actionButton) actionButton.classList.add('is-pressed');
    try {
      if (actionButton && actionButton.setPointerCapture) actionButton.setPointerCapture(event.pointerId);
    } catch (_) {}
  }

  function onActionUp() {
    if (actionButton) actionButton.classList.remove('is-pressed');
  }

  function onInteractDown(event) {
    if (event.pointerType === 'touch') setTouchMode(true);
    if (event.cancelable) event.preventDefault();
    interactQueued = true;
    if (interactButton) interactButton.classList.add('is-pressed');
    try {
      if (interactButton && interactButton.setPointerCapture) interactButton.setPointerCapture(event.pointerId);
    } catch (_) {}
  }

  function onInteractUp() {
    if (interactButton) interactButton.classList.remove('is-pressed');
  }

  function onPauseDown(event) {
    if (event.pointerType === 'touch') setTouchMode(true);
    if (event.cancelable) event.preventDefault();
    pauseQueued = true;
  }

  // ---------- Keyboard -----------------------------------------------------
  function onKeyDown(event) {
    if (MOVE_KEYS.has(event.code)) {
      keys.add(event.code);
      if (event.code.startsWith('Arrow') && event.cancelable) event.preventDefault();
    }
    if (event.repeat) return;
    if (event.code === 'KeyE') interactQueued = true;
    if (event.code === 'Escape') pauseQueued = true;
  }

  function onKeyUp(event) {
    keys.delete(event.code);
  }

  function onBlur() {
    keys.clear();
    resetJoystick();
    lookPointer = null;
    mousePress = null;
  }

  // ---------- Scroll / zoom / selection prevention ------------------------
  function preventTouch(event) {
    if (event.type === 'touchstart') setTouchMode(true);
    if (event.cancelable) event.preventDefault();
  }

  function onDocTouchStart() {
    setTouchMode(true);
  }

  function preventGesture(event) {
    if (event.cancelable) event.preventDefault();
  }

  function preventContext(event) {
    if (event.cancelable) event.preventDefault();
  }

  // ---------- Listeners ----------------------------------------------------
  const listeners = [];
  function listen(target, type, handler, opts) {
    if (!target) return;
    target.addEventListener(type, handler, opts);
    listeners.push([target, type, handler, opts]);
  }

  listen(win, 'keydown', onKeyDown);
  listen(win, 'keyup', onKeyUp);
  listen(win, 'blur', onBlur);
  listen(win, 'pointermove', onPointerMove);
  listen(win, 'pointerup', onPointerUp);
  listen(win, 'pointercancel', onPointerCancel);

  listen(canvas, 'pointerdown', onCanvasPointerDown);
  listen(canvas, 'touchstart', preventTouch, { passive: false });
  listen(canvas, 'touchmove', preventTouch, { passive: false });
  listen(canvas, 'touchend', preventTouch, { passive: false });
  listen(canvas, 'touchcancel', preventTouch, { passive: false });
  listen(canvas, 'contextmenu', preventContext);
  listen(canvas, 'dblclick', preventContext);

  listen(doc, 'touchstart', onDocTouchStart, { passive: true });
  listen(doc, 'touchmove', preventTouch, { passive: false });
  listen(doc, 'gesturestart', preventGesture, { passive: false });
  listen(doc, 'gesturechange', preventGesture, { passive: false });

  listen(touchRoot, 'touchstart', preventTouch, { passive: false });
  listen(touchRoot, 'touchmove', preventTouch, { passive: false });
  listen(touchRoot, 'touchend', preventTouch, { passive: false });
  listen(touchRoot, 'touchcancel', preventTouch, { passive: false });
  listen(touchRoot, 'pointerdown', (e) => {
    if (e.cancelable) e.preventDefault();
  });
  listen(touchRoot, 'pointermove', (e) => {
    if (e.cancelable) e.preventDefault();
  });
  listen(touchRoot, 'contextmenu', preventContext);

  listen(joystick, 'pointerdown', onJoystickDown);
  listen(lookZone, 'pointerdown', onLookZoneDown);
  listen(actionButton, 'pointerdown', onActionDown);
  listen(actionButton, 'pointerup', onActionUp);
  listen(actionButton, 'pointercancel', onActionUp);
  listen(interactButton, 'pointerdown', onInteractDown);
  listen(interactButton, 'pointerup', onInteractUp);
  listen(interactButton, 'pointercancel', onInteractUp);
  listen(pauseButton, 'pointerdown', onPauseDown);

  // Initial detection: touch devices start in touch mode so the controls are
  // available on the very first screen without waiting for a touch event.
  try {
    const coarse = !!(win.matchMedia && win.matchMedia('(pointer: coarse)').matches);
    const touchPoints = Number(win.navigator && win.navigator.maxTouchPoints) || 0;
    if (coarse || touchPoints > 0) setTouchMode(true);
  } catch (_) {}

  // ---------- Public API ---------------------------------------------------
  function update() {
    // Reserved for future smoothing; input is event-driven.
  }

  function getMoveVector() {
    let x = 0;
    let z = 0;
    if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) z += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) z -= 1;
    const kLen = Math.hypot(x, z);
    if (kLen > 1) {
      x /= kLen;
      z /= kLen;
    }
    if (joystickState.active) {
      const jx = joystickState.x;
      const jz = -joystickState.y;
      if (Math.hypot(jx, jz) > JOYSTICK_DEADZONE) {
        x += jx;
        z += jz;
      }
    }
    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  function getAimDelta() {
    const delta = { x: aimDx, y: aimDy };
    aimDx = 0;
    aimDy = 0;
    lastAimDelta = delta;
    return delta;
  }

  function consumeShoot() {
    const value = shootQueued;
    shootQueued = false;
    return value;
  }

  function consumeInteract() {
    const value = interactQueued;
    interactQueued = false;
    return value;
  }

  function consumePause() {
    const value = pauseQueued;
    pauseQueued = false;
    return value;
  }

  function isTouchMode() {
    return touchMode;
  }

  function isRunHeld() {
    return keys.has('ShiftLeft') || keys.has('ShiftRight');
  }

  function getState() {
    return {
      touchMode,
      keys: Array.from(keys),
      move: getMoveVector(),
      joystick: {
        active: joystickState.active,
        pointerId: joystickState.pointerId,
        x: joystickState.x,
        y: joystickState.y,
      },
      lookActive: !!lookPointer,
      lookPointerId: lookPointer ? lookPointer.pointerId : null,
      lastAimDelta: { x: lastAimDelta.x, y: lastAimDelta.y },
      shootQueued,
      interactQueued,
      pauseQueued,
      interactVisible,
      runHeld: isRunHeld(),
    };
  }

  function getControlRects() {
    const rectOf = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return null;
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
      };
    };
    return {
      root: rectOf(touchRoot),
      joystick: rectOf(joystick),
      lookZone: rectOf(lookZone),
      actionButton: rectOf(actionButton),
      interactButton: rectOf(interactButton),
      pauseButton: rectOf(pauseButton),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const [target, type, handler, opts] of listeners) {
      try {
        target.removeEventListener(type, handler, opts);
      } catch (_) {}
    }
    listeners.length = 0;
    keys.clear();
    resetJoystick();
    lookPointer = null;
    mousePress = null;
    if (createdRoot && touchRoot && touchRoot.parentNode) {
      touchRoot.parentNode.removeChild(touchRoot);
    }
  }

  return {
    update,
    getMoveVector,
    getAimDelta,
    consumeShoot,
    consumeInteract,
    consumePause,
    isTouchMode,
    isRunHeld,
    setTouchMode,
    setInteractVisible,
    getState,
    getControlRects,
    dispose,
  };
}

export default createInput;

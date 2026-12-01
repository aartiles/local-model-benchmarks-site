// Landscape touch controls: steering pad on the left, pedal pad on the right.
// Each pad tracks its own pointer id so releasing or cancelling one control
// never clears the other. Keyboard WASD/arrows drive the car and Escape calls
// onPause. `press`/`release` are exposed for the debug surface and checks.

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export const inputState = { steer: 0, throttle: 0, brake: 0 };

let pauseCount = 0;

export function pauseCalls() {
  return pauseCount;
}

export function press(control, value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return;
  if (control === 'steer') inputState.steer = clamp(numeric, -1, 1);
  else if (control === 'throttle') inputState.throttle = clamp(numeric, 0, 1);
  else if (control === 'brake') inputState.brake = clamp(numeric, 0, 1);
}

export function release(control) {
  if (control === 'steer') inputState.steer = 0;
  else if (control === 'throttle') inputState.throttle = 0;
  else if (control === 'brake') inputState.brake = 0;
}

function centerOf(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function steerValue(event, rect) {
  const { x } = centerOf(rect);
  const radius = Math.max(rect.width / 2, 1);
  return clamp((event.clientX - x) / radius, -1, 1);
}

function pedalValue(event, rect) {
  const { y } = centerOf(rect);
  const half = Math.max(rect.height / 2, 1);
  if (event.clientY <= y) {
    return { control: 'throttle', value: clamp((y - event.clientY) / half, 0, 1) };
  }
  return { control: 'brake', value: clamp((event.clientY - y) / half, 0, 1) };
}

function setPressed(element, pressed) {
  if (!element) return;
  element.classList.toggle('pressed', pressed);
}

function setPedalZone(pad, control) {
  if (!pad) return;
  const zones = pad.querySelectorAll('.pedal-zone');
  zones.forEach((zone) => {
    zone.classList.toggle('active', zone.dataset.control === control);
  });
}

export function createInput(dom, options = {}) {
  const doc = dom && dom.getElementById ? dom : document;
  const steerPad = doc.getElementById('steer-pad');
  const pedalPad = doc.getElementById('pedal-pad');
  const onPause = typeof options.onPause === 'function' ? options.onPause : null;

  let steerPointerId = null;
  let pedalPointerId = null;
  let pedalControl = null;
  const keys = new Set();

  function capture(element, event) {
    // setPointerCapture is used for mouse/pen pointers; touch pointers are
    // tracked by pointerId and released explicitly so Chrome's touch state
    // stays consistent for the next gesture.
    if (event.pointerType === 'touch') return;
    if (element && typeof element.setPointerCapture === 'function') {
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // Best effort: the pad still receives moves while the pointer is over it.
      }
    }
  }

  function handleSteerDown(event) {
    if (steerPointerId !== null) return;
    steerPointerId = event.pointerId;
    capture(steerPad, event);
    inputState.steer = steerValue(event, steerPad.getBoundingClientRect());
    setPressed(steerPad, true);
    event.preventDefault();
  }

  function handleSteerMove(event) {
    if (event.pointerId !== steerPointerId) return;
    inputState.steer = steerValue(event, steerPad.getBoundingClientRect());
    event.preventDefault();
  }

  function handleSteerEnd(event) {
    if (event.pointerId !== steerPointerId) return;
    steerPointerId = null;
    inputState.steer = 0;
    setPressed(steerPad, false);
  }

  function handlePedalDown(event) {
    if (pedalPointerId !== null) return;
    pedalPointerId = event.pointerId;
    capture(pedalPad, event);
    const next = pedalValue(event, pedalPad.getBoundingClientRect());
    pedalControl = next.control;
    inputState[pedalControl] = next.value;
    setPressed(pedalPad, true);
    setPedalZone(pedalPad, pedalControl);
    event.preventDefault();
  }

  function handlePedalMove(event) {
    if (event.pointerId !== pedalPointerId) return;
    const next = pedalValue(event, pedalPad.getBoundingClientRect());
    if (next.control !== pedalControl) {
      if (pedalControl) inputState[pedalControl] = 0;
      pedalControl = next.control;
      setPedalZone(pedalPad, pedalControl);
    }
    inputState[pedalControl] = next.value;
    event.preventDefault();
  }

  function handlePedalEnd(event) {
    if (event.pointerId !== pedalPointerId) return;
    pedalPointerId = null;
    if (pedalControl) inputState[pedalControl] = 0;
    pedalControl = null;
    setPressed(pedalPad, false);
    setPedalZone(pedalPad, null);
  }

  if (steerPad) {
    steerPad.addEventListener('pointerdown', handleSteerDown);
    steerPad.addEventListener('pointermove', handleSteerMove);
    steerPad.addEventListener('pointerup', handleSteerEnd);
    steerPad.addEventListener('pointercancel', handleSteerEnd);
    steerPad.addEventListener('lostpointercapture', handleSteerEnd);
  }
  if (pedalPad) {
    pedalPad.addEventListener('pointerdown', handlePedalDown);
    pedalPad.addEventListener('pointermove', handlePedalMove);
    pedalPad.addEventListener('pointerup', handlePedalEnd);
    pedalPad.addEventListener('pointercancel', handlePedalEnd);
    pedalPad.addEventListener('lostpointercapture', handlePedalEnd);
  }

  function handleKeyDown(event) {
    if (event.repeat) return;
    const code = event.code;
    if (code === 'Escape') {
      pauseCount += 1;
      if (onPause) onPause();
      return;
    }
    if (code === 'KeyW' || code === 'ArrowUp') {
      keys.add(code);
      press('throttle', 1);
    } else if (code === 'KeyS' || code === 'ArrowDown') {
      keys.add(code);
      press('brake', 1);
    } else if (code === 'KeyA' || code === 'ArrowLeft') {
      keys.add(code);
      press('steer', -1);
    } else if (code === 'KeyD' || code === 'ArrowRight') {
      keys.add(code);
      press('steer', 1);
    }
  }

  function handleKeyUp(event) {
    const code = event.code;
    keys.delete(code);
    if (code === 'KeyW' || code === 'ArrowUp') {
      if (!keys.has('KeyW') && !keys.has('ArrowUp')) release('throttle');
    } else if (code === 'KeyS' || code === 'ArrowDown') {
      if (!keys.has('KeyS') && !keys.has('ArrowDown')) release('brake');
    } else if (code === 'KeyA' || code === 'ArrowLeft') {
      if (!keys.has('KeyA') && !keys.has('ArrowLeft')) release('steer');
    } else if (code === 'KeyD' || code === 'ArrowRight') {
      if (!keys.has('KeyD') && !keys.has('ArrowRight')) release('steer');
    }
  }

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);

  return {
    state: inputState,
    press,
    release,
    pauseCalls,
    destroy() {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    },
  };
}

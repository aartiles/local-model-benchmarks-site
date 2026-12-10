// js/input.js — unified landscape-touch + keyboard input.
// Left cluster (steer) and right cluster (throttle/brake) work simultaneously:
// each control tracks its own set of active pointers/touches, so release/cancel
// of one control clears only that control. Keys and touches feed one shared
// state, so both are usable at the same instant.

const KEY_MAP = {
  w: 'throttle', arrowup: 'throttle',
  s: 'brake', arrowdown: 'brake',
  a: 'left', arrowleft: 'left',
  d: 'right', arrowright: 'right',
};

export function initInput({ buttons, onEscape } = {}) {
  const steer = { left: new Set(), right: new Set() };
  const pedals = { throttle: new Set(), brake: new Set() };
  const keys = new Set(); // active keyboard codes

  function handlePointerDown(e, key) {
    if (e.pointerType === 'touch') return; // touch handled via raw touch events
    e.preventDefault && e.preventDefault();
    add(key, 'p' + e.pointerId);
  }
  function handlePointerUp(e, key) {
    remove(key, 'p' + e.pointerId);
  }
  function handleTouch(e, key, type) {
    const list = e.changedTouches || [];
    for (const t of list) {
      const id = 't' + (t && t.identifier != null ? t.identifier : 'x');
      if (type === 'down') add(key, id);
      else remove(key, id);
    }
  }

  function add(key, id) {
    const bag = key === 'left' || key === 'right' ? steer[key] : pedals[key];
    bag.add(id);
  }
  function remove(key, id) {
    const bag = key === 'left' || key === 'right' ? steer[key] : pedals[key];
    bag.delete(id);
  }

  function onKeyDown(e) {
    const k = e.key.toLowerCase();
    if (k === 'escape') { if (onEscape) onEscape(); return; }
    const key = KEY_MAP[k];
    if (!key) return;
    keys.add(key);
    e.preventDefault && e.preventDefault();
  }
  function onKeyUp(e) {
    const key = KEY_MAP[e.key.toLowerCase()];
    if (key) keys.delete(key);
  }

  const removers = [];
  for (const key of ['left', 'right', 'throttle', 'brake']) {
    const btn = buttons && buttons[key];
    if (!btn) continue;
    const pd = (e) => handlePointerDown(e, key);
    const pu = (e) => handlePointerUp(e, key);
    const pe = (e) => { if (e.pointerType !== 'touch') handlePointerUp(e, key); };
    const ts = (e) => { e.preventDefault && e.preventDefault(); handleTouch(e, key, 'down'); };
    const te = (e) => { e.preventDefault && e.preventDefault(); handleTouch(e, key, 'up'); };
    const tm = (e) => { /* state persists while sliding; touch identifiers tracked */ };
    btn.addEventListener('pointerdown', pd);
    btn.addEventListener('pointerup', pu);
    btn.addEventListener('pointerleave', pe);
    btn.addEventListener('pointercancel', pu);
    btn.addEventListener('touchstart', ts, { passive: false });
    btn.addEventListener('touchend', te, { passive: false });
    btn.addEventListener('touchcancel', te, { passive: false });
    btn.addEventListener('touchmove', tm, { passive: true });
    removers.push(() => {
      btn.removeEventListener('pointerdown', pd);
      btn.removeEventListener('pointerup', pu);
      btn.removeEventListener('pointerleave', pe);
      btn.removeEventListener('pointercancel', pu);
      btn.removeEventListener('touchstart', ts);
      btn.removeEventListener('touchend', te);
      btn.removeEventListener('touchcancel', te);
      btn.removeEventListener('touchmove', tm);
    });
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  function getState() {
    const left = steer.left.size > 0 || keys.has('left');
    const right = steer.right.size > 0 || keys.has('right');
    const throttle = pedals.throttle.size > 0 || keys.has('throttle');
    const brake = pedals.brake.size > 0 || keys.has('brake');
    return {
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      throttle: throttle ? 1 : 0,
      brake: brake ? 1 : 0,
    };
  }

  // Test hook: dispatch synthetic events for the self-test.
  function inject(type, key, ids) {
    const btn = buttons && buttons[key];
    if (!btn) return;
    const touches = ids.map((id) => ({ identifier: id }));
    const e = new Event(type, { bubbles: true, cancelable: true });
    e.changedTouches = touches;
    e.touches = type === 'touchstart' ? touches : [];
    btn.dispatchEvent(e);
  }

  function destroy() {
    removers.forEach(r => r());
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  }

  return { getState, destroy, inject };
}

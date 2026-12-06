// src/calibration.js — placing the toy in the play area (R8, R9).
//
// Physical mode drives a real toy car on a real surface, so the game has to
// know *where on the screen that toy sits*. Setup mode is how the player says
// so: `#btn-setup` raises the calibration layer, the player taps (or drags)
// the spot where the toy is, and the anchor is saved through src/storage.js
// so the next reload starts calibrated (R23).
//
// What is stored is the tap position **normalized by the viewport** and
// clamped inside `CFG.PLAY_AREA`, so a rotation or a window resize keeps the
// same relative spot (R10's camera anchoring, T014/T014b, consumes it).
//
// The marker is the supplied `assets/mark.svg` node T002 put in the shell:
// this module only ever toggles its `is-on` class and moves it with
// left/top — the `src` attribute is never rewritten (T002.shell-layout pins
// it) and the layer keeps its `hidden` attribute whenever setup is not
// active, which is the boot state that check asserts.
//
// While setup is active the layer is the pointer target and swallows the
// touch (stopPropagation + preventDefault), so a tap that places the toy
// never also drives the car through the pads underneath (T007).
import { CFG } from "./config.js";
import { KEYS, load, save } from "./storage.js";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function finite(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * A client point -> the anchor, normalized by the viewport and clamped inside
 * the play area (R8: the toy can only be placed *within* the play area).
 * @param {number} clientX
 * @param {number} clientY
 * @param {{width:number,height:number}} size viewport size
 * @param {{x:number,y:number,w:number,h:number}} area CFG.PLAY_AREA
 * @returns {{x:number,y:number}}
 */
export function normalize(clientX, clientY, size, area = CFG.PLAY_AREA) {
  const w = finite(size && size.width, 0) || 1;
  const h = finite(size && size.height, 0) || 1;
  return {
    x: clamp(clientX / w, area.x, area.x + area.w),
    y: clamp(clientY / h, area.y, area.y + area.h),
  };
}

/** Is a stored value usable as an anchor? Anything else falls back to null. */
function validAnchor(a) {
  return !!a && typeof a === "object" && Number.isFinite(a.x) && Number.isFinite(a.y);
}

/**
 * The toy-placement controller. One instance lives in `src/main.js` and is
 * published as `__PR.calibration`.
 */
export class Calibration {
  /**
   * @param {object} [opts]
   *   {Document} [doc]        document holding the shell nodes (default `document`)
   *   {object}   [win]        window for viewport size + resize (default `window`)
   *   {object}   [area]       play area, default CFG.PLAY_AREA
   *   {string}   [key]        storage key, default KEYS.calibration
   *   {object}   [store]      {load,save} override, for tests
   *   {Function} [onChange]   called with the anchor after any change
   */
  constructor(opts = {}) {
    const doc = opts.doc || (typeof document !== "undefined" ? document : null);
    const win = opts.win || (typeof window !== "undefined" ? window : null);
    this.doc = doc;
    this.win = win;
    this.area = opts.area || CFG.PLAY_AREA;
    this.key = opts.key || KEYS.calibration;
    this.store = opts.store || { load, save };
    this.onChange = typeof opts.onChange === "function" ? opts.onChange : null;

    this.layer = doc ? doc.getElementById("calibration-layer") : null;
    this.mark = doc ? doc.getElementById("calibration-mark") : null;

    /** @type {{x:number,y:number}|null} normalized anchor, or null if unset */
    this._anchor = null;
    /** true while the calibration layer is on screen (R9). */
    this._visible = false;
    /** the touch identifier currently dragging the marker, or null. */
    this.dragId = null;
    this._bound = false;

    this._anchor = this._read();
    if (doc) this.attach();
  }

  // ---- stored value ------------------------------------------------------
  /** The saved anchor, clamped into the play area, or null when there is none. */
  _read() {
    let stored = null;
    try {
      stored = this.store.load(this.key, null);
    } catch {
      return null; // a throwing store must never break boot
    }
    if (!validAnchor(stored)) return null;
    return normalize(stored.x * this.viewport.width, stored.y * this.viewport.height, this.viewport, this.area);
  }

  _write() {
    if (!this._anchor) return false;
    try {
      return this.store.save(this.key, this._anchor);
    } catch {
      return false; // persistence is best-effort; the live anchor still works
    }
  }

  // ---- public state ------------------------------------------------------
  /** @returns {{x:number,y:number}|null} the anchor, normalized 0..1. */
  get anchor() {
    return this._anchor ? { x: this._anchor.x, y: this._anchor.y } : null;
  }

  /** True while setup is on screen and the marker is shown (R9). */
  get visible() {
    return this._visible;
  }

  get viewport() {
    const win = this.win;
    return {
      width: finite(win && win.innerWidth, 0) || 1,
      height: finite(win && win.innerHeight, 0) || 1,
    };
  }

  /** The anchor in client pixels, for checks and for the camera code. */
  anchorPx() {
    if (!this._anchor) return null;
    const { width, height } = this.viewport;
    return { x: this._anchor.x * width, y: this._anchor.y * height };
  }

  // ---- the API the card names -------------------------------------------
  /** Raise the calibration layer and show the marker (R9). */
  enterSetup() {
    this._visible = true;
    if (this.layer) {
      this.layer.removeAttribute("hidden");
      this.layer.classList.add("is-setup");
    }
    this.layout();
    return this.anchor;
  }

  /**
   * Put the toy's anchor at a client point, clamped inside the play area, and
   * save it (R8). Works with or without setup being open, so the API can be
   * driven directly.
   * @returns {{x:number,y:number}|null}
   */
  place(clientX, clientY) {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return this.anchor;
    this._anchor = normalize(clientX, clientY, this.viewport, this.area);
    this._write();
    this.layout();
    if (this.onChange) this.onChange(this.anchor);
    return this.anchor;
  }

  /** Save the anchor and take the layer away. */
  confirm() {
    this._write();
    this._visible = false;
    this.dragId = null;
    if (this.layer) {
      this.layer.classList.remove("is-setup");
      this.layer.setAttribute("hidden", "");
    }
    if (this.mark) this.mark.classList.remove("is-on");
    if (this.onChange) this.onChange(this.anchor);
    return this.anchor;
  }

  /** Leave setup without saving a change (the anchor keeps its saved value). */
  cancel() {
    this._visible = false;
    this.dragId = null;
    if (this.layer) {
      this.layer.classList.remove("is-setup");
      this.layer.setAttribute("hidden", "");
    }
    if (this.mark) this.mark.classList.remove("is-on");
    return this.anchor;
  }

  /** Toggle setup, which is what `#btn-setup` does. */
  toggle() {
    return this._visible ? this.confirm() : this.enterSetup();
  }

  /** Forget the saved anchor (a "reset calibration" control). */
  clear() {
    this._anchor = null;
    try {
      if (typeof this.store.remove === "function") this.store.remove(this.key);
    } catch {
      /* nothing to clean up */
    }
    this.layout(); // back to the play-area centre (or away, if setup is closed)
    return null;
  }

  /**
   * Move the marker to the anchor. Called on every change and on resize, so
   * the on-screen mark always sits on the stored normalized spot. With no
   * anchor yet it sits at the centre of the play area, so the marker is shown
   * for the whole of setup (R9) and the first tap has something to move.
   */
  layout() {
    const el = this.mark;
    if (!el) return null;
    const px = this._anchor ? this.anchorPx() : this.defaultPx();
    el.style.left = `${px.x.toFixed(2)}px`;
    el.style.top = `${px.y.toFixed(2)}px`;
    el.classList.toggle("is-on", this._visible);
    return px;
  }

  /** Where the marker sits before the player has placed the toy. */
  defaultPx() {
    const { width, height } = this.viewport;
    const a = this.area;
    return { x: width * (a.x + a.w / 2), y: height * (a.y + a.h / 2) };
  }

  // ---- events ------------------------------------------------------------
  attach() {
    if (this._bound || !this.doc) return;
    this._bound = true;
    const layer = this.layer || this.doc;
    const touchOpts = { passive: false };
    this._on = {
      touchstart: (e) => this._onTouch(e, "start"),
      touchmove: (e) => this._onTouch(e, "move"),
      touchend: (e) => this._onTouch(e, "end"),
      touchcancel: (e) => this._onTouch(e, "end"),
      mousedown: (e) => this._onMouse(e, "start"),
      mousemove: (e) => this._onMouse(e, "move"),
      mouseup: (e) => this._onMouse(e, "end"),
    };
    for (const [type, fn] of Object.entries(this._on)) {
      layer.addEventListener(type, fn, type.startsWith("touch") ? touchOpts : undefined);
    }
    this._onResize = () => this.layout();
    if (this.win) this.win.addEventListener("resize", this._onResize);
  }

  detach() {
    const layer = this.layer || this.doc;
    if (this._on && layer) {
      for (const [type, fn] of Object.entries(this._on)) layer.removeEventListener(type, fn);
    }
    this._on = null;
    if (this.win && this._onResize) this.win.removeEventListener("resize", this._onResize);
    this._bound = false;
  }

  /** A tap or drag inside the layer places the toy; nothing else gets it. */
  _onTouch(event, phase) {
    if (!this._visible) return;
    const t = (event.changedTouches && event.changedTouches[0]) || null;
    if (!t) return;
    if (phase === "start") {
      this.dragId = t.identifier;
      this._swallow(event);
      this.place(t.clientX, t.clientY);
      return;
    }
    if (phase === "move") {
      if (this.dragId !== t.identifier) return;
      this._swallow(event);
      this.place(t.clientX, t.clientY);
      return;
    }
    if (this.dragId === t.identifier) this.dragId = null;
    this._swallow(event);
  }

  _onMouse(event, phase) {
    if (!this._visible) return;
    if (phase === "start") {
      this._swallow(event);
      this.place(event.clientX, event.clientY);
      this._mouseDown = true;
      return;
    }
    if (phase === "move") {
      if (!this._mouseDown) return;
      this._swallow(event);
      this.place(event.clientX, event.clientY);
      return;
    }
    this._mouseDown = false;
    this._swallow(event);
  }

  /** Keep the pad layer (T007) and the browser from acting on a setup gesture. */
  _swallow(event) {
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    if (event.cancelable && typeof event.preventDefault === "function") event.preventDefault();
  }
}

export default Calibration;

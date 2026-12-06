// src/hud.js — the DOM heads-up display (R14).
//
// One class, bound to the nodes T002 created in index.html. It only ever
// *writes text and classes*: it never creates, moves or resizes a node, so the
// shell geometry T002.shell-layout pins (the #hud strip inside the viewport and
// above the three control zones, each zone still hit-testing to itself) cannot
// be broken by live content.
//
// The values come from the race clock and the car, in the shape `update()`
// takes; main.js calls it once per *rendered* frame, not per fixed step, so the
// HUD costs one DOM write set per frame and a `__PR.test.autoRun` burst of
// 3.2 km never touches the DOM at all.
//
// Time is shown as M:SS.T through formatTime() (src/config.js), so the medal
// times 1:55 / 2:15 read exactly the way the HUD counts them up.
import { CFG, formatTime, medalFor } from "./config.js";

/** How long a penalty flash stays up, in wall-clock ms (a visual beat, not sim time). */
const FLASH_MS = 1100;

/** The nodes this HUD owns, by the ids index.html gives them. */
const NODE_IDS = {
  speed: "hud-speed",
  time: "hud-time",
  distance: "hud-distance",
  checkpoints: "hud-checkpoints",
  best: "hud-best",
  flash: "penalty-flash",
  resultsTitle: "results-title",
  resultsMedal: "results-medal",
  resultsTime: "results-time",
  resultsDetail: "results-detail",
  resultsPb: "results-pb",
  pauseTime: "pause-time",
  mute: "btn-mute",
};

function num(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * The live race HUD: speed, elapsed time, distance, checkpoint progress and the
 * collision penalty flash.
 */
export class Hud {
  /**
   * @param {object} [opts] {doc = document, flashMs = FLASH_MS}
   */
  constructor(opts = {}) {
    const doc = opts.doc || (typeof document !== "undefined" ? document : null);
    this.doc = doc;
    this.flashMs = num(opts.flashMs, FLASH_MS);
    /** @type {Record<string, Element|null>} */
    this.nodes = {};
    for (const [key, id] of Object.entries(NODE_IDS)) {
      this.nodes[key] = doc ? doc.getElementById(id) : null;
    }
    /** Last written text per node, so a frame that changed nothing writes nothing. */
    this.shown = {};
    this.timer = 0;
    /** Penalty seconds the HUD has already flashed; main.js keeps this in step. */
    this.flashedPenalty = 0;
    this.muted = false;
  }

  /** Write a node's text only when it actually changed. */
  setText(key, text) {
    const el = this.nodes[key];
    if (!el) return;
    const value = String(text);
    if (this.shown[key] === value) return;
    this.shown[key] = value;
    el.textContent = value;
  }

  /**
   * Refresh the readouts.
   * @param {object} state {speed (m/s), elapsed, penalty, total, distance,
   *                        progress, checkpoints, finished}
   */
  update(state = {}) {
    const kmh = num(state.speed) * CFG.SPEED_KMH_FACTOR;
    // km/h is a coarse number: whole below 100, one decimal above keeps it steady
    this.setText("speed", kmh >= 100 ? String(Math.round(kmh)) : kmh.toFixed(1).replace(/\.0$/, ""));
    const total = num(state.total, num(state.elapsed) + num(state.penalty));
    this.setText("time", formatTime(total));
    this.setText("distance", String(Math.floor(Math.max(0, num(state.distance)))));
    const count = Math.max(1, Math.floor(num(state.checkpoints, CFG.CHECKPOINT_COUNT)));
    const done = Math.max(0, Math.min(count, Math.floor(num(state.progress))));
    this.setText("checkpoints", `${done}/${count}`);
    // the personal best of the mode in force (R23). `undefined` means the
    // caller has nothing to say about it (a reset), so the line is left alone.
    if (state.best !== undefined) {
      const best = state.best;
      this.setText("best", best && Number.isFinite(best.time) ? formatTime(best.time) : "\u2014");
    }
  }

  /**
   * Show "+N.Ns" for a collision penalty (R17) and hide it again after a beat.
   * Repeated impacts restart the same flash, so the last one wins.
   * @param {number} [seconds] CFG.COLLISION_PENALTY_S by default
   */
  flashPenalty(seconds = CFG.COLLISION_PENALTY_S) {
    const el = this.nodes.flash;
    if (!el) return;
    const add = num(seconds, CFG.COLLISION_PENALTY_S);
    this.setText("flash", `+${add.toFixed(1)}s`);
    el.classList.add("is-on");
    if (this.doc && typeof this.doc.defaultView?.clearTimeout === "function") {
      this.doc.defaultView.clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => this.hidePenalty(), this.flashMs);
    // a Node-side timer must not hold the process open (the checks import nothing
    // here, but src/hud.js stays loadable outside a browser)
    if (typeof this.timer === "object" && typeof this.timer.unref === "function") this.timer.unref();
  }

  /** Take the flash away (also what a restart needs). */
  hidePenalty() {
    const el = this.nodes.flash;
    if (el) el.classList.remove("is-on");
  }

  /**
   * Fill the results screen (R19). Does not show or hide the overlay: that is
   * the state machine's job (T012).
   * @param {object} result a RaceClock `result()`, or {total, penalty, medal}
   */
  showResults(result = {}) {
    const total = num(result.total, num(result.elapsed) + num(result.penalty));
    const medal = result.medal || medalFor(total);
    this.setText("resultsTitle", result.finished === false ? "Did not finish" : "Finish");
    this.setText("resultsMedal", medal ? medal.toUpperCase() : "—");
    this.setText("resultsTime", formatTime(total));
    const pen = num(result.penalty);
    const parts = [`${Math.floor(Math.max(0, num(result.distance)))} m`];
    if (pen > 0) parts.push(`+${pen.toFixed(1)}s penalty`);
    const splits = Array.isArray(result.splits) ? result.splits.length : 0;
    if (splits) parts.push(`${splits}/${Math.max(1, Math.floor(num(result.checkpoints, CFG.CHECKPOINT_COUNT)))} checkpoints`);
    this.setText("resultsDetail", parts.join(" · "));
    // the personal best of the mode this run was driven in (R23). The caller
    // hands the best *after* the run was recorded, so a record is a best whose
    // time is this run's own time.
    const best = result.best && Number.isFinite(result.best.time) ? result.best : null;
    const record = !!best && Math.abs(best.time - total) < 1e-9;
    const el = this.nodes.resultsPb;
    if (el) el.classList.toggle("is-record", record);
    this.setText("resultsPb", best ? `${record ? "PB" : "Best"} · ${formatTime(best.time)}` : "Best · \u2014");
  }

  /** The pause card mirrors the clock while the run is on hold. */
  showPauseTime(seconds = 0) {
    this.setText("pauseTime", formatTime(num(seconds)));
  }

  /** Mute button state (T017 owns the audio, this only shows it). */
  setMuteIcon(muted = false) {
    this.muted = !!muted;
    const el = this.nodes.mute;
    if (!el) return;
    el.textContent = this.muted ? "MUT" : "SND";
    el.setAttribute("aria-pressed", this.muted ? "true" : "false");
    el.setAttribute("title", this.muted ? "Sound off" : "Sound on");
  }

  /** Back to the start line: zero the readouts, drop the flash. */
  reset() {
    this.hidePenalty();
    if (this.doc && typeof this.doc.defaultView?.clearTimeout === "function") {
      this.doc.defaultView.clearTimeout(this.timer);
    }
    this.flashedPenalty = 0;
    this.shown = {};
    this.update({ speed: 0, elapsed: 0, penalty: 0, total: 0, distance: 0, progress: 0 });
  }
}

export default Hud;

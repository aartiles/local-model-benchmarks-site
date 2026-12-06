// src/audio.js — the synthesized sound of the pass (R22) and its mute toggle (R23).
//
// Everything is made with oscillators, gain envelopes and one noise buffer: no
// audio files, no network, nothing to preload. Four voices:
//
//   engine      one continuous voice (sawtooth + a sub-octave sine through a
//               lowpass) whose frequency tracks the car's speed
//   collision   a filtered noise burst plus a low triangle thud
//   checkpoint  a two-note square blip
//   finish      a three-note fanfare
//
// The WebAudio rules this file exists to respect:
//
//   * No AudioContext before the first real user gesture. Browsers keep a
//     context `suspended` until then, and creating one at boot is a policy
//     violation waiting to happen. `init()` is called from a one-shot gesture
//     listener in main.js; every other method is a no-op while `ctx` is null,
//     so the game loop can call `setSpeed()` from the very first frame.
//   * Nothing here may ever throw into the loop: 22 done checks assert a clean
//     console. Every entry point is wrapped, and a failure is recorded in
//     `error` (and `log`) instead. `counters` exist even when WebAudio is
//     missing, so a check reading them cannot crash.
//   * `resume()` can reject; the rejection is caught, never rethrown.
//
// The mute flag (R22, R23) is the one piece of state this file owns. It is
// restored from `pr.sound` (`{muted: boolean}`, the key T013 defined) at
// construction — which does NOT create a context — and written back only when
// the player actually toggles, so a fresh profile has no key at all (the same
// rule T015 established for `pr.mode`).
//
// `counters` are the check-facing proof that a voice was scheduled: R22 is
// asserted through them, never by listening.

import { CFG } from "./config.js";
import { KEYS, load, save } from "./storage.js";

/** Engine frequency at rest and at CFG.MAX_SPEED_MPS, in Hz. */
const IDLE_HZ = 58;
const TOP_HZ = 235;

/** Master levels: the engine sits under the one-shots, which sit under 1. */
const ENGINE_LEVEL = 0.09;
const ONE_SHOT_LEVEL = 0.5;

/** How many recent events stay in `log` (the debug view). */
const LOG_HISTORY = 16;

/** The AudioContext constructor, or null where WebAudio is unavailable. */
function audioContextCtor() {
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext || null;
  return typeof Ctor === "function" ? Ctor : null;
}

/** The OfflineAudioContext constructor, used by renderOffline(). */
function offlineCtor() {
  const Ctor = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext || null;
  return typeof Ctor === "function" ? Ctor : null;
}

function num(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * A deterministic white-noise buffer (a fixed LCG, so a render is reproducible
 * and a check can rely on the peak it measures). One short burst is enough for
 * every impact voice.
 */
function makeNoiseBuffer(ctx, seconds = 0.4) {
  const frames = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x2f6e2b1;
  for (let i = 0; i < frames; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const rnd = (seed / 0x7fffffff) * 2 - 1;
    // a fast decay so the burst reads as a knock, not a hiss
    data[i] = rnd * Math.pow(1 - i / frames, 1.6);
  }
  return buffer;
}

/**
 * The engine voice: a sawtooth with a sub-octave sine under it, both behind a
 * lowpass so it is a rumble rather than a buzz. Returns the nodes the Audio
 * instance drives with `setSpeed()`.
 */
function buildEngine(ctx, dest) {
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 620;
  filter.Q.value = 0.7;
  const gain = ctx.createGain();
  gain.gain.value = ENGINE_LEVEL;
  filter.connect(gain);
  gain.connect(dest);

  const osc = ctx.createOscillator();
  osc.type = "sawtooth";
  osc.frequency.value = IDLE_HZ;
  osc.connect(filter);
  const sub = ctx.createOscillator();
  sub.type = "sine";
  sub.frequency.value = IDLE_HZ / 2;
  const subGain = ctx.createGain();
  subGain.gain.value = 0.7;
  sub.connect(subGain);
  subGain.connect(filter);

  osc.start();
  sub.start();
  return { osc, sub, filter, gain };
}

/** Impact: the noise burst through a closing lowpass, plus a low triangle thud. */
function voiceCollision(ctx, dest, t, noise, level = ONE_SHOT_LEVEL) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(1800, t);
  lp.frequency.exponentialRampToValueAtTime(200, t + 0.2);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
  src.connect(lp);
  lp.connect(g);
  g.connect(dest);
  src.start(t);
  src.stop(t + 0.3);

  const thud = ctx.createOscillator();
  thud.type = "triangle";
  thud.frequency.setValueAtTime(160, t);
  thud.frequency.exponentialRampToValueAtTime(46, t + 0.22);
  const tg = ctx.createGain();
  tg.gain.setValueAtTime(0.0001, t);
  tg.gain.exponentialRampToValueAtTime(level * 0.9, t + 0.012);
  tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  thud.connect(tg);
  tg.connect(dest);
  thud.start(t);
  thud.stop(t + 0.32);
  return 0.32;
}

/** Checkpoint: two short square notes up a fifth, the classic gate chirp. */
function voiceCheckpoint(ctx, dest, t, noise, level = ONE_SHOT_LEVEL) {
  const notes = [
    [880, 0],
    [1320, 0.075],
  ];
  for (const [hz, at] of notes) {
    const osc = ctx.createOscillator();
    osc.type = "square";
    osc.frequency.setValueAtTime(hz, t + at);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(level * 0.5, t + at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.11);
    osc.connect(g);
    g.connect(dest);
    osc.start(t + at);
    osc.stop(t + at + 0.13);
  }
  return 0.13;
}

/** Finish: a three-note fanfare, each note a sine with a triangle under it. */
function voiceFinish(ctx, dest, t, noise, level = ONE_SHOT_LEVEL) {
  const notes = [
    [523.25, 0, 0.16],
    [659.25, 0.13, 0.16],
    [783.99, 0.26, 0.42],
  ];
  for (const [hz, at, dur] of notes) {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(hz, t + at);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(level * 0.6, t + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t + at);
    osc.stop(t + at + dur + 0.02);
  }
  return 0.7;
}

/** The one-shot voices, by name (also what renderOffline() takes). */
const VOICES = {
  collision: voiceCollision,
  checkpoint: voiceCheckpoint,
  finish: voiceFinish,
};

/**
 * The game's sound: one AudioContext, one continuous engine voice, and a
 * one-shot per event. `main.js` owns the single instance and publishes it as
 * `__PR.debug.audio`.
 */
export class Audio {
  /**
   * @param {object} [opts] {persist = true, cfg = CFG} — `persist: false` keeps
   *   the flag out of storage (a Node-side test or a preview build).
   */
  constructor(opts = {}) {
    this.cfg = opts.cfg || CFG;
    this.persist = opts.persist !== false;
    /** How many times each voice has been scheduled — the proof R22 checks. */
    this.counters = { init: 0, engine: 0, collisions: 0, checkpoints: 0, finish: 0 };
    /** The last few things that happened, for a human reading the console. */
    this.log = [];
    /** The last failure, or null. Nothing here ever throws at the caller. */
    this.error = null;
    /** @type {AudioContext|null} created by the first gesture, never before. */
    this.ctx = null;
    /** @type {GainNode|null} the master; its gain is the mute. */
    this.master = null;
    /** @type {object|null} the engine voice nodes. */
    this.engine = null;
    /** @type {AudioBuffer|null} the shared impact noise. */
    this.noise = null;
    /** Engine frequency currently in force, Hz (read by the checks). */
    this.engineHz = IDLE_HZ;
    /** The speed the last setSpeed() saw, m/s. */
    this.speed = 0;
    this.supported = audioContextCtor() !== null;
    this._muted = this.persist ? storedMuted() : false;
  }

  /** "running" | "suspended" | "closed" | "idle" (no context yet). */
  get state() {
    return this.ctx ? this.ctx.state : "idle";
  }

  /** The raw context state, or null while there is no context at all. */
  get ctxState() {
    return this.ctx ? this.ctx.state : null;
  }

  /** The master gain value, or null before the first gesture. */
  get gain() {
    return this.master ? this.master.gain.value : null;
  }

  get muted() {
    return this._muted;
  }

  /** Record a failure once, quietly: the loop must never see a throw. */
  _fail(where, err) {
    const text = `${where}: ${String((err && err.message) || err)}`;
    this.error = text;
    this.log.push({ at: Date.now(), event: `error:${where}` });
    if (this.log.length > LOG_HISTORY) this.log.shift();
    return false;
  }

  _note(event) {
    this.log.push({ at: Date.now(), event });
    if (this.log.length > LOG_HISTORY) this.log.shift();
  }

  /**
   * Create the context and the engine voice. Called from the first real user
   * gesture (main.js) and from `setMuted()` when the player taps the mute
   * button; safe to call any number of times, and it counts only the first.
   * @returns {boolean} true when a context is live
   */
  init() {
    if (this.ctx) {
      this.resume();
      return true;
    }
    if (!this.supported) return false;
    try {
      const Ctor = audioContextCtor();
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this._muted ? 0 : 1; // the stored flag, applied at once
      master.connect(ctx.destination);
      this.noise = makeNoiseBuffer(ctx);
      this.engine = buildEngine(ctx, master);
      this.ctx = ctx;
      this.master = master;
      this.counters.init += 1;
      this._note("init");
      this.resume();
      return true;
    } catch (err) {
      return this._fail("init", err);
    }
  }

  /** Ask the context to start; a rejected resume() is swallowed on purpose. */
  resume() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === "running" || typeof ctx.resume !== "function") return false;
    try {
      const p = ctx.resume();
      if (p && typeof p.catch === "function") p.catch((err) => this._fail("resume", err));
      return true;
    } catch (err) {
      return this._fail("resume", err);
    }
  }

  /**
   * Track the car's speed with the engine pitch. A no-op before the first
   * gesture, so the loop may call it from frame one.
   * @param {number} speed m/s, whatever `car.speed` says
   */
  setSpeed(speed) {
    const v = clamp(num(speed), 0, this.cfg.MAX_SPEED_MPS);
    this.speed = v;
    if (!this.ctx || !this.engine) return false;
    const ratio = clamp(v / this.cfg.MAX_SPEED_MPS, 0, 1);
    const hz = IDLE_HZ + (TOP_HZ - IDLE_HZ) * ratio;
    this.engineHz = hz;
    this.counters.engine += 1;
    try {
      const t = this.ctx.currentTime;
      this.engine.osc.frequency.setTargetAtTime(hz, t, 0.08);
      this.engine.sub.frequency.setTargetAtTime(hz / 2, t, 0.08);
      // the rumble opens up with speed: the lowpass sweeps 400 -> 1400 Hz
      this.engine.filter.frequency.setTargetAtTime(400 + 1000 * ratio, t, 0.12);
      return true;
    } catch (err) {
      return this._fail("setSpeed", err);
    }
  }

  /** Schedule one of the three one-shot voices. */
  _oneShot(kind, counter) {
    this.counters[counter] += 1; // counted even without a context: the event happened
    this._note(kind);
    if (!this.ctx || !this.master) return false;
    const voice = VOICES[kind];
    try {
      voice(this.ctx, this.master, this.ctx.currentTime + 0.001, this.noise, ONE_SHOT_LEVEL);
      return true;
    } catch (err) {
      return this._fail(kind, err);
    }
  }

  /** A hazard impact (R16/R17). */
  collision() {
    return this._oneShot("collision", "collisions");
  }

  /** A checkpoint gate, the finish excluded (R15). */
  checkpoint() {
    return this._oneShot("checkpoint", "checkpoints");
  }

  /** The line crossed (R18). */
  finish() {
    return this._oneShot("finish", "finish");
  }

  /**
   * Mute or unmute (R22) and store the flag under `pr.sound` (R23). Works
   * before the first gesture too — the value is simply applied when the context
   * is finally built — so a tap on `#btn-mute` is a perfectly good first
   * gesture (it initialises the context on the way).
   * @param {boolean} muted
   * @param {{persist?:boolean}} [opts]
   * @returns {boolean} the mute state now in force
   */
  setMuted(muted, { persist = true } = {}) {
    this._muted = !!muted;
    if (this.master) {
      try {
        // a direct value, not a ramp: `gain === 0` must be exactly true
        this.master.gain.value = this._muted ? 0 : 1;
      } catch (err) {
        this._fail("setMuted", err);
      }
    }
    this._note(this._muted ? "mute" : "unmute");
    if (this.persist && persist) save(KEYS.sound, { muted: this._muted });
    return this._muted;
  }

  /** Flip the flag (what `#btn-mute` does). @returns {boolean} muted now */
  toggleMuted() {
    return this.setMuted(!this._muted);
  }

  /**
   * Render one voice off-line and report its peak amplitude. This is the proof
   * of sound when a headless browser never lets the live context run (and a
   * handy way to see a voice is not silent without listening to it). Never
   * throws: a failure comes back in `error`.
   * @param {"collision"|"checkpoint"|"finish"} kind
   * @param {number} [seconds]
   * @returns {Promise<{kind:string,peak:number,rms:number,samples:number,error:string|null}>}
   */
  async renderOffline(kind = "collision", seconds = 0.3) {
    const out = { kind, peak: 0, rms: 0, samples: 0, error: null };
    const Offline = offlineCtor();
    const voice = VOICES[kind];
    if (!Offline) {
      out.error = "OfflineAudioContext is not available";
      return out;
    }
    if (!voice) {
      out.error = `unknown voice ${JSON.stringify(String(kind))}`;
      return out;
    }
    try {
      const rate = 22050;
      const ctx = new Offline(1, Math.max(1, Math.ceil(rate * num(seconds, 0.3))), rate);
      const dest = ctx.destination;
      const noise = makeNoiseBuffer(ctx);
      voice(ctx, dest, 0, noise, ONE_SHOT_LEVEL);
      const buffer = await ctx.startRendering();
      const data = buffer.getChannelData(0);
      let peak = 0;
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > peak) peak = a;
        sum += data[i] * data[i];
      }
      out.peak = peak;
      out.rms = Math.sqrt(sum / Math.max(1, data.length));
      out.samples = data.length;
      return out;
    } catch (err) {
      out.error = String((err && err.message) || err);
      return out;
    }
  }
}

/**
 * The stored mute flag (R23). Only `{"muted": true}` mutes: a missing key, a
 * garbage value or an unreachable store all mean sound on, which is the default
 * the shell shows.
 */
function storedMuted() {
  const v = load(KEYS.sound, null);
  return !!(v && typeof v === "object" && v.muted === true);
}

export default Audio;

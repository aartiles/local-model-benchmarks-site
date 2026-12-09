/**
 * src/ui/audio.js — optional synthesized sound effects (R59).
 *
 * Nothing here is a file or a network request: every sound is an oscillator or
 * a short noise burst through one master gain. The whole module is DOM- and
 * Audio-free to import, and it creates no `AudioContext` until `ensure()` is
 * called, which `main.js` does only from a key press — the user interaction
 * the browser requires before sound may start (R59).
 *
 * Silence is a valid result. If `AudioContext` is missing (or throws, or stays
 * suspended), `available` goes false, every call becomes a no-op and the frame
 * loop is untouched.
 */
import CONFIG from '../config.js';

/** The master volume, and the mute level, in gain units. */
export const MASTER_GAIN = 0.18;
export const MUTED_GAIN = 0;

/**
 * One entry per event: `freq`/`type` for a tone, `noise` for a burst, `sweep`
 * for a glide, `dur` in seconds. Kept short so a sound never covers the next.
 */
export const SFX = Object.freeze({
  ui: { freq: 520, type: 'square', dur: 0.05, gain: 0.5 },
  start: { freq: 330, sweep: 660, type: 'triangle', dur: 0.22, gain: 0.6 },
  pause: { freq: 300, sweep: 180, type: 'square', dur: 0.12, gain: 0.5 },
  resume: { freq: 220, sweep: 420, type: 'square', dur: 0.12, gain: 0.5 },
  mute: { freq: 200, type: 'sine', dur: 0.08, gain: 0.4 },
  deliver: { freq: 660, sweep: 990, type: 'triangle', dur: 0.18, gain: 0.7 },
  crash: { noise: true, dur: 0.16, gain: 0.8 },
  drift: { freq: 120, type: 'sawtooth', dur: 0.1, gain: 0.35 },
  nightfall: { freq: 440, sweep: 110, type: 'sine', dur: 0.5, gain: 0.6 },
  restart: { freq: 240, sweep: 480, type: 'square', dur: 0.2, gain: 0.55 },
});

/** The AudioContext constructor of this page, or null. */
function contextCtor() {
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * A sound board. `ensure()` is the only thing that makes an AudioContext, and
 * `play()` refuses to make one, so a frame loop can fire events before the
 * player has touched a key without breaking the browser's gesture rule.
 */
export function createAudio() {
  let ctx = null;
  let master = null;
  let muted = false;
  let available = Boolean(contextCtor());
  let lastError = null;
  const played = [];

  const api = {
    get context() {
      return ctx;
    },
    get started() {
      return Boolean(ctx);
    },
    get available() {
      return available;
    },
    get muted() {
      return muted;
    },
    /** What the master gain is set to right now — 0 when muted (R59). */
    get gain() {
      if (master && ctx) return master.gain.value;
      return muted ? MUTED_GAIN : MASTER_GAIN;
    },
    get state() {
      return ctx ? ctx.state : 'none';
    },
    get played() {
      return played.slice(-24);
    },
    get count() {
      return played.length;
    },
    get error() {
      return lastError;
    },
    /** Create the context and the master gain. Safe to call on every press. */
    ensure() {
      if (ctx || !available) return ctx;
      try {
        const Ctor = contextCtor();
        if (!Ctor) {
          available = false;
          return null;
        }
        ctx = new Ctor();
        master = ctx.createGain();
        master.gain.value = muted ? MUTED_GAIN : MASTER_GAIN;
        master.connect(ctx.destination);
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          const res = ctx.resume();
          if (res && typeof res.catch === 'function') res.catch(() => {});
        }
      } catch (error) {
        lastError = `${error}`;
        available = false;
        ctx = null;
        master = null;
      }
      return ctx;
    },
    /** Mute or unmute. Never throws, never touches the loop. */
    setMuted(value) {
      muted = Boolean(value);
      if (master && ctx) {
        try {
          master.gain.value = muted ? MUTED_GAIN : MASTER_GAIN;
        } catch (error) {
          lastError = `${error}`;
        }
      }
      return muted;
    },
    /** One short sound. No-op before `ensure()`, while muted, or on failure. */
    play(name, options = {}) {
      const spec = SFX[name];
      if (!spec || !ctx || !master || muted) return false;
      try {
        const now = ctx.currentTime;
        const dur = options.dur ?? spec.dur ?? 0.1;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, spec.gain ?? 0.5), now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        gain.connect(master);
        let source;
        if (spec.noise) {
          const frames = Math.max(1, Math.round(ctx.sampleRate * dur));
          const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
          const data = buffer.getChannelData(0);
          /* deterministic burst: a linear congruential fill, so a replay of the
             same events sounds the same (R69, R38) */
          let s = (options.seed ?? CONFIG.SEED) >>> 0;
          for (let i = 0; i < frames; i += 1) {
            s = (s * 1664525 + 1013904223) >>> 0;
            data[i] = ((s / 4294967296) * 2 - 1) * (1 - i / frames);
          }
          source = ctx.createBufferSource();
          source.buffer = buffer;
        } else {
          source = ctx.createOscillator();
          source.type = spec.type ?? 'sine';
          source.frequency.setValueAtTime(spec.freq ?? 440, now);
          if (spec.sweep) source.frequency.exponentialRampToValueAtTime(spec.sweep, now + dur);
        }
        source.connect(gain);
        source.start(now);
        if (typeof source.stop === 'function') source.stop(now + dur + 0.02);
        played.push(name);
        if (played.length > 200) played.splice(0, played.length - 200);
        return true;
      } catch (error) {
        lastError = `${error}`;
        return false;
      }
    },
    /** Let go of the context; used by nothing in the game loop. */
    close() {
      if (ctx && typeof ctx.close === 'function') {
        try {
          ctx.close();
        } catch (error) {
          lastError = `${error}`;
        }
      }
      ctx = null;
      master = null;
    },
  };
  return api;
}

export default createAudio;

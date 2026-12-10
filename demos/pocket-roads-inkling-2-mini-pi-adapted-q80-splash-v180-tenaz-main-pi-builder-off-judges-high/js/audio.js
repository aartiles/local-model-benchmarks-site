// js/audio.js — synthesized sound effects via WebAudio. No audio files.
// Sounds are short, and every playback is gated on the mute preference.
let ctx = null;
let muted = false;
let engine = null;

function ensureCtx() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch { return null; }
}

function tone({ freq, dur, type = 'sine', gain = 0.12, slideTo = null, delay = 0 }) {
  if (muted) return;
  const c = ensureCtx();
  if (!c) return;
  try {
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  } catch {}
}

export function initAudio({ muted: m } = {}) {
  muted = !!m;
}

export function setMuted(m) {
  muted = !!m;
  if (muted) stopEngine();
}

export function getMuted() { return muted; }

export function playCollision() {
  tone({ freq: 160, dur: 0.35, type: 'sawtooth', gain: 0.22, slideTo: 45 });
  tone({ freq: 90, dur: 0.3, type: 'square', gain: 0.1, slideTo: 40, delay: 0.02 });
}

export function playCheckpoint() {
  tone({ freq: 660, dur: 0.12, type: 'triangle', gain: 0.14 });
  tone({ freq: 880, dur: 0.18, type: 'triangle', gain: 0.14, delay: 0.12 });
}

export function playResult() {
  tone({ freq: 523, dur: 0.18, type: 'triangle', gain: 0.14 });
  tone({ freq: 659, dur: 0.18, type: 'triangle', gain: 0.14, delay: 0.16 });
  tone({ freq: 784, dur: 0.32, type: 'triangle', gain: 0.16, delay: 0.32 });
}

export function startEngine() {
  if (muted) return;
  const c = ensureCtx();
  if (!c || engine) return;
  try {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(55, c.currentTime);
    g.gain.setValueAtTime(0.0001, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.045, c.currentTime + 0.15);
    osc.connect(g).connect(c.destination);
    osc.start();
    engine = { osc, g };
  } catch { engine = null; }
}

export function updateEngine(speed, throttle) {
  if (!engine || !ctx) return;
  try {
    const target = 55 + (speed || 0) * 3.2 + throttle * 18;
    engine.osc.frequency.setTargetAtTime(target, ctx.currentTime, 0.08);
  } catch {}
}

export function stopEngine() {
  if (!engine || !ctx) return;
  try {
    const { osc, g } = engine;
    engine = null;
    g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
    osc.stop(ctx.currentTime + 0.4);
  } catch { engine = null; }
}

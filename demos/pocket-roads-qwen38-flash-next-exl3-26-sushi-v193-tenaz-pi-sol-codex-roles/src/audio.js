// src/audio.js — synthesized race audio (R26/R27), Web Audio only.
//
// createRaceAudio(initialMute) returns a small audio controller built
// on a master GainNode: every sound routes through it, so the mute
// flag changes the audible output immediately (gain 0 vs 1) without
// touching the oscillators. The engine drone is a sawtooth through a
// low-pass whose frequency and level track the car's speed; race
// events are short synthesized cues (impact thud, checkpoint blip,
// finish chime) scheduled as one-shot oscillator envelopes.
//
// The whole module degrades to silent no-ops when Web Audio is
// unavailable or the context cannot be created (denied permissions,
// old browsers): `available` reports false and every method is safe
// to call, so play is never interrupted by an audio failure.
//
// Nothing here starts a sound before the caller decides to (the
// caller creates the instance from a user gesture, e.g. mode
// selection). Browsers may keep the context suspended until a real
// gesture has been observed; the state values below stay observable
// regardless, and resume() is attempted opportunistically.

const MAX_SPEED = 42; // m/s — matches race.js top speed for the pitch map

const CUES = {
  // kind: [waveform, frequency (Hz), duration (s), peak gain]
  impact: ['square', 92, 0.16, 0.28],
  checkpoint: ['sine', 660, 0.12, 0.18],
  finish: ['triangle', 523.25, 0.35, 0.22],
};

export function createRaceAudio(initialMute = false) {
  let ctx = null;
  let master = null;
  let available = true;
  let muted = !!initialMute;
  let engine = null; // { osc, filter, gain } while the drone is live
  let engineActive = false;

  const AudioCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioCtor) {
    available = false;
  } else {
    try {
      ctx = new AudioCtor();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(ctx.destination);
      try { ctx.resume().catch(() => {}); } catch { /* older engines */ }
    } catch {
      ctx = null;
      master = null;
      available = false;
    }
  }

  function now() {
    return ctx ? ctx.currentTime : 0;
  }

  function startEngine() {
    if (!ctx || !master || engineActive) return;
    try {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 45;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 480;
      filter.Q.value = 3;
      const gain = ctx.createGain();
      gain.gain.value = 0.03;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      osc.start(now());
      engine = { osc, filter, gain };
      engineActive = true;
      try { ctx.resume().catch(() => {}); } catch { /* older engines */ }
    } catch {
      engine = null;
      engineActive = false;
    }
  }

  function stopEngine() {
    if (!engineActive) return;
    const { osc } = engine;
    engine = null;
    engineActive = false;
    try {
      osc.stop(now() + 0.05);
    } catch { /* already stopped or context closed */ }
  }

  const api = {
    get available() { return available; },
    get muted() { return muted; },
    get engineActive() { return engineActive; },
    // Observable output level: the master gain node's value. 0 while
    // muted, 1 while audible — the mute toggle changes audio output
    // through exactly this node (R27).
    get outputGain() { return master ? master.gain.value : (muted ? 0 : 1); },
    get contextState() { return ctx ? ctx.state : 'unavailable'; },

    // Apply the mute flag immediately (R27).
    setMuted(value) {
      muted = !!value;
      if (master) master.gain.value = muted ? 0 : 1;
    },

    // Track the car's speed with the engine drone: faster means a
    // higher pitch and a louder growl. A no-op unless the drone is
    // running, so the frame loop can call it every advanced tick.
    setEngineSpeed(speedMs) {
      if (!engine) return;
      const v = Math.max(0, Math.min(1, (speedMs || 0) / MAX_SPEED));
      try {
        engine.osc.frequency.value = 45 + v * 250;
        engine.gain.gain.value = 0.03 + v * 0.1;
      } catch { /* context closed mid-run */ }
    },

    startEngine,
    stopEngine,

    // Suspend active driving sound (pause / backgrounding, R27's
    // "survives" scope aside — the drone must not keep growling while
    // the race is frozen). The drone restarts from the frame loop when
    // driving resumes.
    suspendDriving() {
      stopEngine();
    },

    // One-shot race cue. Unknown kinds are ignored; a failed node
    // creation cannot break play.
    cue(kind) {
      if (!ctx || !master) return;
      const spec = CUES[kind];
      if (!spec) return;
      try {
        const [wave, freq, dur, peak] = spec;
        const t = now();
        const osc = ctx.createOscillator();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, t);
        if (kind === 'impact') osc.frequency.exponentialRampToValueAtTime(46, t + dur);
        if (kind === 'finish') osc.frequency.setValueAtTime(freq * 1.5, t + dur * 0.5);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(peak, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(gain);
        gain.connect(master);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      } catch { /* audio hiccup must not interrupt play */ }
    },
  };

  return api;
}

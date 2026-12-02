// Synthesized audio for Midnight Pass (R28/R29).
//
// Engine, wind, impact and checkpoint sounds are generated with WebAudio
// oscillators and noise buffers, so the app ships no audio files. The context
// is created eagerly (headless Chrome starts it without a gesture) and resumed
// on the first pointer/key event for browsers that block autoplay.

export function createAudio(options = {}) {
  const storage = options.storage || null;
  const onMuteChange = typeof options.onMuteChange === 'function' ? options.onMuteChange : null;
  const AudioCtor =
    typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;

  let ctx = null;
  let master = null;
  let engine = null;
  let muted = false;
  let engineActive = false;
  let speed = 0;
  let started = false;
  const sounds = { impacts: 0, checkpoints: 0 };

  if (storage && typeof storage.loadSettings === 'function') {
    const saved = storage.loadSettings();
    muted = !!(saved && saved.mute);
  }

  function ensureContext() {
    if (ctx) return ctx;
    if (!AudioCtor) return null;
    try {
      ctx = new AudioCtor();
    } catch (_) {
      ctx = null;
      return null;
    }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(ctx.destination);
    return ctx;
  }

  function resume() {
    const c = ensureContext();
    if (c && c.state === 'suspended' && typeof c.resume === 'function') {
      try {
        c.resume();
      } catch (_) {
        /* autoplay policy may still block; isPlaying() ignores ctx.state */
      }
    }
    started = true;
    return c;
  }

  function ensureEngine() {
    const c = ensureContext();
    if (!c) return null;
    if (engine) return engine;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 52;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 360;
    const gain = c.createGain();
    gain.gain.value = 0;
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    osc.start();
    engine = { osc, filter, gain };
    return engine;
  }

  function engineLevel() {
    if (!engineActive || muted) return 0;
    return 0.05 + Math.min(0.12, (Math.max(0, speed) / 44) * 0.12);
  }

  function applyEngine() {
    if (!engine || !ctx) return;
    const now = ctx.currentTime;
    const ratio = Math.min(1, Math.max(0, speed) / 44);
    try {
      engine.gain.gain.setTargetAtTime(engineLevel(), now, 0.05);
      engine.osc.frequency.setTargetAtTime(52 + ratio * 118, now, 0.08);
      engine.filter.frequency.setTargetAtTime(320 + ratio * 900, now, 0.1);
    } catch (_) {
      /* a closed context must not break the frame loop */
    }
  }

  function setMuted(next) {
    muted = !!next;
    if (master) master.gain.value = muted ? 0 : 0.8;
    if (storage && typeof storage.saveSettings === 'function') {
      try {
        storage.saveSettings({ mute: muted });
      } catch (_) {
        /* storage falls back to memory on its own */
      }
    }
    applyEngine();
    if (onMuteChange) {
      try {
        onMuteChange(muted);
      } catch (_) {
        /* UI sync must not break audio */
      }
    }
    return muted;
  }

  function setEngine(active, speedValue) {
    engineActive = !!active;
    if (Number.isFinite(speedValue)) speed = Math.max(0, speedValue);
    if (engineActive) {
      ensureContext();
      ensureEngine();
    }
    applyEngine();
    return engineActive;
  }

  function blip() {
    if (muted) return false;
    const c = ensureContext();
    if (!c || !master) return false;
    sounds.checkpoints += 1;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1320, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + 0.22);
    return true;
  }

  function impact() {
    if (muted) return false;
    const c = ensureContext();
    if (!c || !master) return false;
    sounds.impacts += 1;
    const duration = 0.35;
    const buffer = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * duration)), c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      const decay = Math.pow(1 - i / data.length, 2);
      data[i] = (Math.random() * 2 - 1) * decay;
    }
    const src = c.createBufferSource();
    src.buffer = buffer;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    const gain = c.createGain();
    gain.gain.value = 0.5;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start();
    return true;
  }

  function isPlaying() {
    return !!(ctx && engineActive && !muted);
  }

  // Create the context now so checks can see an AudioContext before any
  // gesture; browsers that block autoplay keep it suspended until resume().
  ensureContext();

  return {
    get ctx() {
      return ctx;
    },
    get muted() {
      return muted;
    },
    get started() {
      return started;
    },
    get engineActive() {
      return engineActive;
    },
    get masterGain() {
      return master ? master.gain.value : 0;
    },
    get sounds() {
      return { ...sounds };
    },
    setMuted,
    setEngine,
    isPlaying,
    blip,
    impact,
    resume,
    start: resume,
  };
}

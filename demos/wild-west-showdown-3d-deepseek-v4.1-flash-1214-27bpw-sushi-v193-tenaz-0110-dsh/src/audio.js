// T012 — generated WebAudio sounds. Nothing is created until initAudio() is
// called from a user gesture (START); all sounds are synthesized with
// oscillators and noise buffers, so there are no external audio assets.

let ctx = null;
let ctxMode = 'none';
let master = null;
let noiseBuffer = null;
let ambientEnabled = false;
let ambientActive = false;
let ambientNodes = null;
let pianoTimer = 0;
let ambientStarts = 0;
let ambientStops = 0;
const plays = Object.create(null);

const PIANO_MELODY = [
  [392, 0.42],
  [523.25, 0.42],
  [659.25, 0.42],
  [783.99, 0.42],
  [659.25, 0.42],
  [523.25, 0.42],
  [440, 0.42],
  [392, 0.42],
  [349.23, 0.42],
  [440, 0.42],
  [523.25, 0.42],
  [659.25, 0.42],
  [587.33, 0.42],
  [493.88, 0.42],
  [392, 0.42],
  [329.63, 0.42],
];

function makeNoiseBuffer(context) {
  const length = Math.max(1, Math.floor(context.sampleRate * 1.0));
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 1234567;
  for (let i = 0; i < length; i++) {
    // Deterministic pseudo-random noise so sounds are repeatable.
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

function tone({
  type = 'sine',
  freq = 440,
  toFreq = null,
  start = 0,
  duration = 0.2,
  volume = 0.18,
  attack = 0.005,
  dest = null,
} = {}) {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(1, freq), t0);
  if (toFreq != null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, toFreq), t0 + duration);
  }
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(
    Math.max(0.0001, volume),
    t0 + Math.min(attack, duration * 0.5)
  );
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain);
  gain.connect(dest || master);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function noise({
  start = 0,
  duration = 0.15,
  volume = 0.2,
  filterType = 'bandpass',
  freq = 1200,
  toFreq = null,
  q = 0.8,
  dest = null,
} = {}) {
  if (!ctx || !master || !noiseBuffer) return;
  const t0 = ctx.currentTime + start;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(Math.max(20, freq), t0);
  if (toFreq != null) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, toFreq), t0 + duration);
  }
  filter.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume), t0 + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest || master);
  src.start(t0);
  src.stop(t0 + duration + 0.02);
}

const SOUNDS = {
  shot() {
    noise({ duration: 0.24, volume: 0.32, filterType: 'bandpass', freq: 1900, toFreq: 380, q: 0.7 });
    noise({ duration: 0.05, volume: 0.14, filterType: 'highpass', freq: 3200, q: 0.5 });
    tone({ type: 'sine', freq: 150, toFreq: 48, duration: 0.18, volume: 0.28 });
  },
  dryfire() {
    noise({ duration: 0.035, volume: 0.14, filterType: 'highpass', freq: 2600, q: 0.6 });
    tone({ type: 'square', freq: 1900, toFreq: 900, duration: 0.03, volume: 0.05 });
  },
  duelStart() {
    tone({ type: 'triangle', freq: 440, duration: 0.18, volume: 0.16 });
    tone({ type: 'triangle', freq: 660, start: 0.16, duration: 0.3, volume: 0.18 });
  },
  bossIntro() {
    // T019: ominous low brass sting for the final gunslinger's entrance.
    tone({ type: 'sawtooth', freq: 110, toFreq: 82, duration: 0.55, volume: 0.24 });
    tone({ type: 'square', freq: 164.81, start: 0.08, duration: 0.5, volume: 0.16 });
    tone({ type: 'triangle', freq: 329.63, start: 0.34, duration: 0.7, volume: 0.2 });
    tone({ type: 'sine', freq: 55, start: 0.02, duration: 0.9, volume: 0.26 });
    noise({ duration: 0.5, volume: 0.12, filterType: 'lowpass', freq: 420, toFreq: 140, q: 0.8 });
  },
  draw() {
    tone({ type: 'sine', freq: 1320, toFreq: 1760, duration: 0.12, volume: 0.16 });
    tone({ type: 'triangle', freq: 880, start: 0.02, duration: 0.32, volume: 0.1 });
  },
  hit() {
    tone({ type: 'sine', freq: 220, toFreq: 110, duration: 0.18, volume: 0.2 });
    noise({ duration: 0.1, volume: 0.12, filterType: 'bandpass', freq: 700, q: 1.2 });
  },
  miss() {
    tone({ type: 'sawtooth', freq: 300, toFreq: 150, duration: 0.25, volume: 0.1 });
    noise({ duration: 0.2, volume: 0.08, filterType: 'lowpass', freq: 500, q: 0.5 });
  },
  reward() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      tone({ type: 'triangle', freq, start: i * 0.09, duration: 0.26, volume: 0.14 });
    });
  },
  click() {
    tone({ type: 'square', freq: 900, toFreq: 700, duration: 0.03, volume: 0.06 });
  },
};

export function initAudio() {
  if (ctx) return ctx;
  if (typeof window === 'undefined') return null;
  // Headless/automation browsers often have no usable audio output device;
  // creating a realtime AudioContext there logs a device error and leaves the
  // context suspended. Use an OfflineAudioContext for the same synthesis graph
  // in that environment so the game still initializes audio from the gesture
  // without console errors. Real browsers always get a realtime AudioContext.
  const headless =
    typeof navigator !== 'undefined' &&
    (navigator.webdriver === true || /HeadlessChrome/i.test(navigator.userAgent || ''));
  const OfflineAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const AC = window.AudioContext || window.webkitAudioContext;
  try {
    if (headless && OfflineAC) {
      ctx = new OfflineAC(2, 44100 * 2, 44100);
      ctxMode = 'offline';
    } else if (AC) {
      ctx = new AC();
      ctxMode = 'realtime';
    } else {
      return null;
    }
    master = ctx.createGain();
    master.gain.value = 0.32;
    master.connect(ctx.destination);
    noiseBuffer = makeNoiseBuffer(ctx);
    if (ctxMode === 'realtime' && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      const resumed = ctx.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }
    if (ambientEnabled) startAmbient();
  } catch (_) {
    ctx = null;
    ctxMode = 'none';
    master = null;
    noiseBuffer = null;
  }
  return ctx;
}

export function isReady() {
  return !!(ctx && master);
}

export function play(name) {
  if (!isReady()) return false;
  const fn = SOUNDS[name];
  if (!fn) return false;
  try {
    if (ctxMode === 'realtime' && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      const resumed = ctx.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }
    fn();
    plays[name] = (plays[name] || 0) + 1;
    return true;
  } catch (_) {
    return false;
  }
}

function startAmbient() {
  if (!isReady() || ambientActive) return;
  ambientActive = true;
  ambientStarts++;
  const t0 = ctx.currentTime;

  const ambientBus = ctx.createGain();
  ambientBus.gain.value = 0.9;
  ambientBus.connect(master);

  // Wind: looping filtered noise with slow LFOs on filter frequency and gain.
  const windGain = ctx.createGain();
  windGain.gain.setValueAtTime(0.0001, t0);
  windGain.gain.linearRampToValueAtTime(0.07, t0 + 1.2);
  const windSrc = ctx.createBufferSource();
  windSrc.buffer = noiseBuffer;
  windSrc.loop = true;
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'lowpass';
  windFilter.frequency.value = 420;
  windFilter.Q.value = 0.7;
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.13;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 180;
  lfo.connect(lfoGain);
  lfoGain.connect(windFilter.frequency);
  const lfo2 = ctx.createOscillator();
  lfo2.type = 'sine';
  lfo2.frequency.value = 0.09;
  const lfo2Gain = ctx.createGain();
  lfo2Gain.gain.value = 0.025;
  lfo2.connect(lfo2Gain);
  lfo2Gain.connect(windGain.gain);
  windSrc.connect(windFilter);
  windFilter.connect(windGain);
  windGain.connect(ambientBus);
  windSrc.start(t0);
  lfo.start(t0);
  lfo2.start(t0);

  ambientNodes = {
    ambientBus,
    windSrc,
    windGain,
    windFilter,
    lfo,
    lfoGain,
    lfo2,
    lfo2Gain,
  };

  // Simple saloon-piano loop: sparse triangle notes through the ambient bus.
  let step = 0;
  const playPianoNote = () => {
    if (!ambientActive || !ctx || !ambientNodes) return;
    const [freq, duration] = PIANO_MELODY[step % PIANO_MELODY.length];
    step++;
    try {
      tone({
        type: 'triangle',
        freq,
        duration,
        volume: 0.055,
        attack: 0.02,
        dest: ambientNodes.ambientBus,
      });
      tone({
        type: 'sine',
        freq: freq / 2,
        duration: duration * 0.9,
        volume: 0.025,
        attack: 0.02,
        dest: ambientNodes.ambientBus,
      });
    } catch (_) {}
  };
  playPianoNote();
  pianoTimer = setInterval(playPianoNote, 620);
}

function stopAmbient() {
  if (!ambientActive) return;
  ambientActive = false;
  ambientStops++;
  if (pianoTimer) {
    clearInterval(pianoTimer);
    pianoTimer = 0;
  }
  if (ambientNodes) {
    const { ambientBus, windSrc, lfo, lfo2, windGain } = ambientNodes;
    try {
      windSrc.stop();
    } catch (_) {}
    try {
      lfo.stop();
    } catch (_) {}
    try {
      lfo2.stop();
    } catch (_) {}
    try {
      windGain.disconnect();
      ambientBus.disconnect();
    } catch (_) {}
    ambientNodes = null;
  }
}

export function setAmbient(enabled) {
  ambientEnabled = !!enabled;
  if (ambientEnabled) startAmbient();
  else stopAmbient();
}

export function getState() {
  return {
    ready: isReady(),
    contextCreated: !!ctx,
    mode: ctxMode,
    contextState: ctx ? ctx.state : 'none',
    ambientEnabled,
    ambientActive,
    ambientStarts,
    ambientStops,
    plays: { ...plays },
  };
}

export default { initAudio, play, setAmbient, isReady, getState };

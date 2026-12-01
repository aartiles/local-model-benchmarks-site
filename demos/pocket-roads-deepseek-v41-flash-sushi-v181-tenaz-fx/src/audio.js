	// Synthesized Web Audio sound effects: engine hum (gain tied to speed),
	// impact thud and checkpoint chime. A single module-level graph is shared by
	// the game loop, the HUD mute toggle and the debug surface.

	let context = null;
	let engineOscillator = null;
	let engineGainNode = null;
	let engineLevel = 0;
	let muted = false;
	let impactCount = 0;
	let checkpointCount = 0;
	let lastSpeed = 0;
	let gestureBound = false;

	function audioContextCtor() {
	  if (typeof window === 'undefined') return null;
	  return window.AudioContext || window.webkitAudioContext || null;
	}

	function ensureContext() {
	  if (context) return context;
	  const Ctor = audioContextCtor();
	  if (!Ctor) return null;
	  try {
	    context = new Ctor();
	  } catch {
	    context = null;
	  }
	  return context;
	}

	function resumeContext() {
	  if (!context || typeof context.resume !== 'function') return;
	  if (context.state === 'suspended') {
	    context.resume().catch(() => {});
	  }
	}

	function bindGestureResume() {
	  if (gestureBound || typeof window === 'undefined') return;
	  gestureBound = true;
	  const resume = () => resumeContext();
	  window.addEventListener('pointerdown', resume, { once: true, passive: true });
	  window.addEventListener('keydown', resume, { once: true });
	}

	function engineTargetLevel() {
	  if (muted) return 0;
	  const speed = Math.max(0, Number(lastSpeed) || 0);
	  return Math.min(1, speed / 30) * 0.22;
	}

	function applyEngineGain() {
	  engineLevel = engineTargetLevel();
	  if (engineGainNode) engineGainNode.gain.value = engineLevel;
	}

	export function createAudio() {
	  const ctx = ensureContext();
	  if (!ctx) {
	    return {
	      context: null,
	      updateEngine: () => {},
	      setMuted,
	      playImpact,
	      playCheckpoint,
	    };
	  }
	  if (!engineOscillator) {
	    engineOscillator = ctx.createOscillator();
	    engineOscillator.type = 'sawtooth';
	    engineOscillator.frequency.value = 55;
	    engineGainNode = ctx.createGain();
	    engineGainNode.gain.value = 0;
	    engineOscillator.connect(engineGainNode);
	    engineGainNode.connect(ctx.destination);
	    engineOscillator.start();
	  }
	  bindGestureResume();
	  resumeContext();
	  applyEngineGain();
	  return {
	    context: ctx,
	    updateEngine: setEngineSpeed,
	    setMuted,
	    playImpact,
	    playCheckpoint,
	  };
	}

	export function setEngineSpeed(speed) {
	  lastSpeed = Math.max(0, Number(speed) || 0);
	  applyEngineGain();
	  return lastSpeed;
	}

	export function setMuted(value) {
	  muted = !!value;
	  applyEngineGain();
	  return muted;
	}

	export function isMuted() {
	  return muted;
	}

	export function playImpact() {
	  impactCount += 1;
	  if (muted || !context) return;
	  resumeContext();
	  const now = context.currentTime;
	  const oscillator = context.createOscillator();
	  const gain = context.createGain();
	  oscillator.type = 'square';
	  oscillator.frequency.setValueAtTime(120, now);
	  oscillator.frequency.exponentialRampToValueAtTime(40, now + 0.18);
	  gain.gain.setValueAtTime(0.35, now);
	  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
	  oscillator.connect(gain);
	  gain.connect(context.destination);
	  oscillator.start(now);
	  oscillator.stop(now + 0.22);
	}

	export function playCheckpoint() {
	  checkpointCount += 1;
	  if (muted || !context) return;
	  resumeContext();
	  const now = context.currentTime;
	  const oscillator = context.createOscillator();
	  const gain = context.createGain();
	  oscillator.type = 'sine';
	  oscillator.frequency.setValueAtTime(880, now);
	  oscillator.frequency.setValueAtTime(1320, now + 0.12);
	  gain.gain.setValueAtTime(0.001, now);
	  gain.gain.exponentialRampToValueAtTime(0.3, now + 0.02);
	  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
	  oscillator.connect(gain);
	  gain.connect(context.destination);
	  oscillator.start(now);
	  oscillator.stop(now + 0.4);
	}

	export function audioInfo() {
	  return {
	    muted,
	    context: !!context,
	    engineGain: engineGainNode ? engineGainNode.gain.value : engineLevel,
	    impactCount,
	    checkpointCount,
	  };
	}

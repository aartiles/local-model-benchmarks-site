  // HUD and result panel: speed, elapsed time, distance, checkpoint progress,
  // mute toggle and the finish panel with medal, time and replay.
  import { CHECKPOINT_M } from './config.js';
  import { setMuted as setAudioMuted } from './audio.js';
  import { loadSettings, saveSettings } from './storage.js';

  const CHECKPOINT_TOTAL = CHECKPOINT_M.length;

  let muted = false;

  function docOf(dom) {
    return dom && dom.getElementById ? dom : document;
  }

  function element(doc, id) {
    return doc.getElementById(id);
  }

  function setText(doc, id, text) {
    const node = element(doc, id);
    if (node) node.textContent = text;
  }

  export function formatSpeed(metersPerSecond) {
    const mps = Number(metersPerSecond);
    const kmh = Number.isFinite(mps) ? Math.max(0, mps) * 3.6 : 0;
    return `${Math.round(kmh)} km/h`;
  }

  export function formatTime(seconds) {
    const value = Number(seconds);
    const total = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    const minutes = Math.floor(total / 60);
    const remainder = total % 60;
    return `${minutes}:${String(remainder).padStart(2, '0')}`;
  }

  export function formatDistance(meters) {
    const value = Number(meters);
    const distance = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    return `${distance} m`;
  }

  export function formatCheckpoint(passed) {
    const value = Number(passed);
    const count = Number.isFinite(value) ? Math.min(Math.max(Math.round(value), 0), CHECKPOINT_TOTAL) : 0;
    return `${count}/${CHECKPOINT_TOTAL}`;
  }

  // Accepts `{ speed, elapsed, distance, checkpoint }`; `time`/`elapsedSeconds`,
  // `distanceM` and `checkpointIndex`/`checkpoints` are accepted as aliases so
  // the game and checks can pass whichever shape they have.
  export function updateHud(state = {}, dom = document) {
    const doc = docOf(dom);
    const source = state || {};
    const speed = Number(source.speed) || 0;
    const elapsed = Number(
      source.elapsed ?? source.elapsedSeconds ?? source.time,
    ) || 0;
    const distance = Number(source.distance ?? source.distanceM) || 0;
    let checkpoint = source.checkpoint ?? source.checkpointIndex ?? source.checkpoints ?? 0;
    if (Array.isArray(checkpoint)) checkpoint = checkpoint.length;
    checkpoint = Number(checkpoint) || 0;

    setText(doc, 'hud-speed', formatSpeed(speed));
    setText(doc, 'hud-time', formatTime(elapsed));
    setText(doc, 'hud-distance', formatDistance(distance));
    setText(doc, 'hud-checkpoint', formatCheckpoint(checkpoint));

    return { speed, elapsed, distance, checkpoint };
  }

  export function setMuted(value, dom = document) {
    muted = !!value;
    setAudioMuted(muted);
    saveSettings({ muted });
    const doc = docOf(dom);
    const button = element(doc, 'mute');
    if (button) {
      button.setAttribute('aria-pressed', muted ? 'true' : 'false');
      button.textContent = muted ? 'Muted' : 'Sound';
    }
    return muted;
  }

  export function toggleMute(dom = document) {
    return setMuted(!muted, dom);
  }

  export function isMuted() {
    return muted;
  }

  export function showResult(result = {}, dom = document) {
    const doc = docOf(dom);
    const source = result || {};
    const panel = element(doc, 'result');
    const replay = element(doc, 'replay');
    const medal = source.medal ? String(source.medal) : '';
    const time = source.time != null ? formatTime(source.time) : '';
    const label = medal ? medal.charAt(0).toUpperCase() + medal.slice(1) : '';
    const best = source.best != null && Number.isFinite(Number(source.best))
      ? `Best: ${formatTime(source.best)}`
      : 'Best: —';

    setText(doc, 'result-medal', label);
    setText(doc, 'result-time', time);
    setText(doc, 'result-best', best);
    if (panel) panel.hidden = false;
    if (replay) replay.hidden = false;

    return { medal, time };
  }

  export function hideResult(dom = document) {
    const doc = docOf(dom);
    const panel = element(doc, 'result');
    if (panel) panel.hidden = true;
    return true;
  }

  export function createHud(dom = document, options = {}) {
    const doc = docOf(dom);
    let onReplay = typeof options.onReplay === 'function' ? options.onReplay : null;
    muted = loadSettings().muted;
    const button = element(doc, 'mute');
    if (button) {
      setMuted(muted, doc);
      button.addEventListener('click', () => toggleMute(doc));
    }
    const replay = element(doc, 'replay');
    if (replay) {
      replay.addEventListener('click', () => {
        if (onReplay) onReplay();
      });
    }
    updateHud({}, doc);
    return {
      update: (state) => updateHud(state, doc),
      showResult: (result) => showResult(result, doc),
      hideResult: () => hideResult(doc),
      setMuted: (value) => setMuted(value, doc),
      toggleMute: () => toggleMute(doc),
      isMuted: () => muted,
      setReplayHandler: (handler) => {
        onReplay = typeof handler === 'function' ? handler : null;
      },
    };
  }

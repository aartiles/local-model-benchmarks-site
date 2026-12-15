import { makeView } from './scene.js';
import { newRun, step, clamp, length, split, objects } from './route.js';
import { Sound } from './sound.js';

const $ = (s) => document.querySelector(s),
  id = (name) => document.getElementById(name);
const audio = new Sound(),
  canvas = id('world');
const defaults = { x: 0.5, y: 0.68, size: 0.27 };
let settings = { anchor: defaults, toy: false, tour: false, muted: false, best: 0 };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem('pocket-roads-v1')));
} catch {
  id('notice').hidden = false;
}
function save() {
  try {
    localStorage.setItem('pocket-roads-v1', JSON.stringify(settings));
  } catch {
    id('notice').hidden = false;
  }
}
let run = newRun(),
  screen = 'loading',
  draft,
  previous,
  view;
let time = 0,
  until = 0,
  last = 0;
const held = new Set(),
  control = { gas: 0, brake: 0, steer: 0 },
  pointers = new Map();
function fmt(t) {
  const n = Math.floor(t * 100);
  return (
    Math.floor(n / 6000) +
    ':' +
    String(Math.floor(n / 100) % 60).padStart(2, '0') +
    '.' +
    String(n % 100).padStart(2, '0')
  );
}
const show = (el, visible) => (id(el).hidden = !visible);
function updateOptions() {
  $('#audio use').setAttribute('href', settings.muted ? '#mute' : '#sound');
  id('audio').setAttribute('aria-label', settings.muted ? 'Enable sound' : 'Mute sound');
  id('trial').setAttribute('aria-pressed', !settings.tour);
  id('tour').setAttribute('aria-pressed', settings.tour);
  id('startText').textContent = settings.toy ? 'Drive with toy' : 'Start drive';
  id('setup').lastChild.textContent = settings.toy ? 'Adjust toy car' : 'Toy car setup';
  show('useVirtual', settings.toy);
  show('best', settings.best > 0 && !settings.tour);
  set('#best', 'Best  ' + fmt(settings.best));
  show('screen', !!(document.fullscreenEnabled || document.webkitFullscreenEnabled));
}
function change(next) {
  clearInput();
  screen = next;
  show('home', next === 'home');
  show('race', next === 'race');
  show('calibrate', next === 'setup');
  show('panel', ['help', 'pause', 'result'].includes(next));
  show('tools', next === 'home' || next === 'pause');
  updateOptions();
  document.activeElement?.blur();
  last = performance.now();
  audio.update(run, next === 'race', settings.muted, 0);
}
function home() {
  run = newRun(settings.tour);
  change('home');
}
function start() {
  run = newRun(settings.tour);
  until = 0;
  change('race');
  audio.cue('start');
  hud();
}
function panel(type, title, html, options) {
  id('heading').textContent = title;
  id('details').innerHTML = html;
  id('options').replaceChildren();
  options.forEach(([label, action], i) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.className = i ? 'secondary' : 'primary';
    b.onclick = action;
    id('options').append(b);
  });
  id('panel').classList.toggle('right', settings.toy && settings.anchor.x < 0.5 && type !== 'help');
  change(type);
}
function help() {
  const from = screen;
  panel(
    'help',
    'How to play',
    `
    <p><b>Time trial</b> · Reach the finish before time runs out. Each gate adds 22 seconds. Gold clocks add 3 seconds. Free drive has no deadline.</p>
    <p><b>Left thumb</b> · Slide to steer. Ease off before sharp bends. Barriers cost 2 seconds, guardrails cost 1.</p>
    <p><b>Right thumb</b> · Hold gas or slide down to brake. Keyboard players can use arrows or WASD and Esc to pause.</p>
    <p><b>Toy car</b> · Match the guide to a clean, stationary toy. Keep it still while the road moves.</p>`,
    [['Got it', from === 'pause' ? pause : home]],
  );
}
function pause() {
  const choices = [
    ['Resume', () => change('race')],
    ['Restart', start],
    ['Main menu', home],
    [settings.toy ? 'Adjust toy car' : 'Toy car setup', setup],
  ];
  if (settings.toy) choices.push(['Virtual car', virtual]);
  panel(
    'pause',
    'Paused',
    `<p>${run.touring ? 'Free drive' : 'Time trial'} &nbsp; / &nbsp; ${Math.floor(run.s)} m of 2,400 m</p>`,
    choices,
  );
}
function virtual() {
  settings.toy = false;
  save();
  if (screen === 'pause' || previous === 'pause') change('race');
  else home();
}
function outcome(win) {
  const best = win && !run.touring && (!settings.best || run.elapsed < settings.best);
  if (best) {
    settings.best = run.elapsed;
    save();
  }
  const title = !win ? 'Time’s up' : run.touring ? 'Drive complete' : best ? 'Personal best' : 'Finish line';
  panel(
    'result',
    title,
    `<p><b>${win ? '2.4 km' : Math.floor(run.s) + ' m'}</b> &nbsp; / &nbsp; ${fmt(run.elapsed)}</p>
    <p>${run.bonus} clock${run.bonus === 1 ? '' : 's'} &nbsp; · &nbsp; ${run.hits} impact${run.hits === 1 ? '' : 's'}</p>
    ${!best && !run.touring && settings.best ? '<p>Best time &nbsp; <b>' + fmt(settings.best) + '</b></p>' : ''}
    ${!win ? '<p>Take the gold clocks for extra time, or try Free drive.</p>' : ''}`,
    [
      [win ? 'Drive again' : 'Try again', start],
      ['Main menu', home],
    ],
  );
}
function setup() {
  previous = screen;
  draft = { ...settings.anchor };
  if (screen === 'home') run = newRun(settings.tour);
  id('save').firstChild.textContent = previous === 'pause' ? 'Resume ' : 'Drive ';
  change('setup');
  guide();
}
function guide() {
  // Reserve a thumb's clearance beyond both touch pads, even with a long toy.
  const pad = Math.max(158, innerWidth * 0.22) / innerWidth + 0.056;
  const minX = Math.min(0.49, Math.max(0.31, pad + (draft.size * 0.235 * innerHeight) / innerWidth));
  draft.x = clamp(draft.x, minX, 1 - minX);
  draft.y = clamp(draft.y, 0.45, Math.min(0.808, 0.96 - draft.size / 2));
  id('size').value = draft.size * 100;
  Object.assign(id('guide').style, {
    left: draft.x * 100 + '%',
    top: draft.y * 100 + '%',
    width: draft.size * innerHeight * 0.47 + 'px',
    height: draft.size * 100 + '%',
  });
}
function accept() {
  settings.anchor = { ...draft };
  settings.toy = true;
  save();
  if (previous === 'pause') change('race');
  else start();
}
function cancel() {
  if (previous === 'pause') pause();
  else home();
}

id('trial').onclick = () => {
  settings.tour = false;
  updateOptions();
  save();
};
id('tour').onclick = () => {
  settings.tour = true;
  updateOptions();
  save();
};
id('how').onclick = help;
id('audio').onclick = () => {
  settings.muted = !settings.muted;
  save();
  updateOptions();
  audio.update(run, false, settings.muted, 0);
  if (!settings.muted) audio.cue('tick');
};
id('screen').onclick = async () => {
  const el = document.documentElement;
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement)
      await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else await (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
  } catch {
    show('screen', false);
  }
};
id('start').onclick = start;
id('stop').onclick = pause;
id('setup').onclick = setup;
id('useVirtual').onclick = virtual;
id('save').onclick = accept;
id('cancel').onclick = cancel;
id('size').oninput = (e) => {
  draft.size = e.target.value / 100;
  guide();
};
id('reset').onclick = () => {
  draft = { ...defaults };
  guide();
};
function clearInput() {
  pointers.clear();
  held.clear();
  control.gas = control.brake = control.steer = 0;
}
function move(e) {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  if (p.name === 'guide') {
    draft.x = p.x + (e.clientX - p.startX) / innerWidth;
    draft.y = p.y + (e.clientY - p.startY) / innerHeight;
    guide();
  } else if (p.name === 'steering') {
    const b = p.bounds;
    control.steer = clamp((e.clientX - b.left - b.width / 2) / (b.width * 0.34), -1, 1);
  } else {
    control.gas = Number(e.clientY < p.divider);
    control.brake = 1 - control.gas;
  }
}
function release(e) {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  if (p.name === 'steering') control.steer = 0;
  if (p.name === 'pedals') control.gas = control.brake = 0;
  pointers.delete(e.pointerId);
}
for (const name of ['guide', 'steering', 'pedals']) {
  const el = id(name);
  el.onpointerdown = (e) => {
    if ([...pointers.values()].some((p) => p.name === name)) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, {
      name,
      startX: e.clientX,
      startY: e.clientY,
      x: draft?.x,
      y: draft?.y,
      bounds: el.getBoundingClientRect(),
      divider: id('brake').getBoundingClientRect().top,
    });
    move(e);
  };
}
addEventListener('pointermove', move);
addEventListener('touchcancel', (e) => {
  if (!e.touches.length) clearInput();
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) addEventListener(event, release);
addEventListener(
  'pointerdown',
  (e) => {
    audio.unlock();
    audio.update(run, screen === 'race', settings.muted, control.gas);
    if (e.target.closest('button:not(#audio)')) audio.cue('tick');
  },
  { capture: true },
);
function interrupted() {
  clearInput();
  if (screen === 'race') pause();
}
addEventListener('blur', interrupted);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) interrupted();
});
addEventListener('resize', () => {
  if (screen === 'setup') guide();
  if (innerWidth < innerHeight || settings.toy) interrupted();
});
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('gesturestart', (e) => e.preventDefault());
const codes = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyS', 'KeyW', 'Space'];
addEventListener('keydown', (e) => {
  if (e.repeat || innerHeight > innerWidth) return;
  audio.unlock();
  audio.update(run, screen === 'race', settings.muted, control.gas);
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (screen === 'race') pause();
    else if (screen === 'pause') change('race');
    else if (screen === 'setup') cancel();
    else if (screen === 'help') $('#options button').click();
    return;
  }
  if (e.code === 'Enter' && !e.target.closest('button')) {
    if (screen === 'home') start();
    else if (screen === 'setup') accept();
    else if (!id('panel').hidden) $('#options button').click();
  }
  if (!codes.includes(e.code)) return;
  if (screen === 'race') {
    e.preventDefault();
    held.add(e.code);
  }
  if (screen === 'setup' && e.target !== id('size')) {
    draft.x += (Number(e.code === 'ArrowRight') - Number(e.code === 'ArrowLeft')) * 0.005;
    draft.y += (Number(e.code === 'ArrowDown') - Number(e.code === 'ArrowUp')) * 0.005;
    guide();
  }
});
addEventListener('keyup', (e) => held.delete(e.code));
function input() {
  const down = (...keys) => Number(keys.some((k) => held.has(k)));
  const brake = control.brake || down('ArrowDown', 'KeyS', 'Space');
  return {
    steer: control.steer || down('ArrowRight', 'KeyD') - down('ArrowLeft', 'KeyA'),
    gas: brake ? 0 : control.gas || down('ArrowUp', 'KeyW'),
    brake,
  };
}
function event(name, item) {
  if (item || name === 'edge') {
    run.effect = {
      kind: name,
      at: run.elapsed,
      x: item?.x ?? Math.sign(run.x) * 5.25,
      s: item?.s ?? run.s + 1,
      y: name === 'clock' ? 1.29 : 0.56,
      v: run.speed * 0.71,
    };
  }
  audio.cue(name);
  if (name === 'timeout' || name === 'finish') {
    outcome(name === 'finish');
    return;
  }
  id('message').textContent = {
    edge: run.touring ? 'Guardrail' : 'Guardrail  −1 sec',
    barrier: run.touring ? 'Impact' : 'Impact  −2 sec',
    clock: run.touring ? 'Clock collected' : '+3 sec',
    gate: run.touring ? 'Checkpoint' : 'Checkpoint  +22 sec',
  }[name];
  until = time + (name === 'gate' ? 1.5 : 0.85);
}
function set(selector, value) {
  const el = $(selector);
  if (el.textContent !== String(value)) el.textContent = value;
}
function hud() {
  const i = input(),
    r = run;
  set('#speed strong', Math.round(r.speed * 3.6));
  id('speed').style.setProperty('--rev', (100 * r.speed) / 38.5 + '%');
  set('#leg', r.stage === 4 ? 'Finish' : 'Gate 0' + r.stage);
  set('#remaining', Math.ceil(r.stage * split - r.s) + ' m');
  $('.bar i').style.width = (r.s / length) * 100 + '%';
  set('#clock strong', r.touring ? fmt(r.elapsed).slice(0, -3) : Math.ceil(r.time) + 's');
  id('clock').classList.toggle('low', !r.touring && r.time < 9);
  if (time >= until) set('#message', '');
  set(
    '#prompt',
    r.started ? '' : r.touring ? 'Hold gas to start  ·  Free drive' : 'Hold gas to start  ·  Beat the clock',
  );
  const threat = objects.find(
    (o) => o.kind === 'barrier' && o.s - r.s > 2 && o.s - r.s < r.speed * 1.65 && Math.abs(o.x - r.x) < 2.06,
  );
  set(
    '#warning',
    threat ? (threat.x > 0 ? '‹  Keep left' : threat.x < 0 ? 'Keep right  ›' : '‹  Center blocked  ›') : '',
  );
  $('#steering span').style.left = 50 + i.steer * 30 + '%';
  id('gas').classList.toggle('active', !!i.gas);
  id('brake').classList.toggle('active', !!i.brake);
  show('pointer', settings.toy);
  if (settings.toy)
    Object.assign(id('pointer').style, {
      left: settings.anchor.x * 100 + '%',
      top: (settings.anchor.y - settings.anchor.size * 0.5 - 0.013) * 100 + '%',
    });
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  interrupted();
});
let accumulator = 0,
  lastDraw = 0,
  lastScreen = '';
function loop(now) {
  const elapsed = clamp((now - last) / 1000, 0, 0.2);
  last = now;
  const active = screen === 'race',
    menu = screen === 'home' || screen === 'help';
  if (active || menu) time += elapsed;
  if (active) {
    const i = input();
    accumulator += elapsed;
    while (accumulator >= 1 / 120 && screen === 'race') {
      step(run, i, 1 / 120, event);
      accumulator -= 1 / 120;
    }
    hud();
    audio.update(run, screen === 'race', settings.muted, i.gas);
  } else accumulator = 0;
  id('hit').style.opacity = active ? run.impact * 0.63 : 0;
  if (active || screen === 'setup' || screen !== lastScreen || now - lastDraw > 50) {
    const mode = screen === 'setup' ? 'toy' : menu ? 'menu' : settings.toy ? 'toy' : 'drive';
    view.draw(run, time, mode, screen === 'setup' ? draft : settings.anchor);
    lastScreen = screen;
    lastDraw = now;
  }
  requestAnimationFrame(loop);
}

try {
  await document.fonts.load('36px Anton');
  view = await makeView(canvas);
  home();
  loop(performance.now());
  clearTimeout(window.bootTimer);
  show('loading', false);
} catch (error) {
  console.error(error);
  clearTimeout(window.bootTimer);
  id('loading').innerHTML =
    'Road unavailable<small>Check that WebGL 2 is enabled and all game files are present.</small><button onclick="location.reload()">Retry</button>';
}

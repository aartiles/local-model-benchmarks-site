/**
 * src/render/particles.js — dust, skid spray and the short reactions (R57, R58).
 *
 * A particle is a world-space point with a life. It is *not* painted into the
 * ground layer: a skid mark persists for the run (T011's `ground.paintSkid`),
 * a particle is the stuff thrown up beside it and is gone in half a second.
 * Both happen while drifting, which is why R36 and R57 are two different
 * systems.
 *
 * Drawing writes palette indices into the renderer's framebuffer, so a frame
 * with particles still holds only palette colours (R76). Positions go through
 * `stacks.groundContact()`, the same world -> screen map the stacks use, so a
 * particle sits where the scooter is and turns with the camera.
 *
 * Randomness comes from `makeRng(seed).fork('particles')` — a stream of its
 * own, keyed on the run seed, so the same seed and the same input give the same
 * puff of dust (R38) and a drift never disturbs the game's own rng that orders
 * and traffic draw from.
 *
 * The flashes are R58: `deliveryFlash()` and `collisionFlash()` put a short
 * ring of accent colour on the spot, which T015 and T016 trigger.
 *
 * DOM-free: Node checks emit, step and draw particles without a browser.
 */
import CONFIG from '../config.js';
import { COLOUR_INDEX } from './palette.js';
import { colourTable } from './renderer.js';
import { groundContact } from './stacks.js';
import { makeRng } from '../util/rng.js';

/**
 * What each kind looks like and how long it lives. `index` is the colour while
 * fresh, `fade` the one it dims to for the last third of its life.
 */
export const PARTICLE_KINDS = Object.freeze({
  dust: Object.freeze({ index: COLOUR_INDEX.sand, fade: COLOUR_INDEX.ground_light, life: CONFIG.DUST_LIFETIME, size: 1 }),
  skid: Object.freeze({ index: COLOUR_INDEX.outline, fade: COLOUR_INDEX.metal_dark, life: CONFIG.SKID_LIFETIME, size: 1 }),
  delivery: Object.freeze({ index: COLOUR_INDEX.accent_yellow, fade: COLOUR_INDEX.sand, life: CONFIG.FLASH_LIFETIME, size: 1 }),
  hit: Object.freeze({ index: COLOUR_INDEX.accent_red, fade: COLOUR_INDEX.outline, life: CONFIG.FLASH_LIFETIME, size: 2 }),
});

/** The reaction ring of R58 lives for FLASH_LIFETIME seconds. */
export const FLASH_SECONDS = CONFIG.FLASH_LIFETIME;
/** Frames within which a flash must be gone (a check's bound, 60 fps). */
export const FLASH_FRAMES = Math.ceil(FLASH_SECONDS * 60) + 2;

const KIND_NAMES = Object.keys(PARTICLE_KINDS);

/** An empty system for a run. `seed` is the game seed, so replays match. */
export function createParticles(seed = CONFIG.SEED, limit = CONFIG.PARTICLE_LIMIT) {
  return {
    seed,
    rng: makeRng(seed).fork('particles'),
    limit: Math.max(1, Math.trunc(limit)),
    list: [],
    emitted: 0,
    frame: 0,
    flash: null,
  };
}

/**
 * Emit `count` particles of `kind` at the world point `{x, y}`.
 *
 * `options` tunes the puff: `{count, speed, spread, up, life, along}` where
 * `along` is a heading in degrees the spray favours (the dust behind a moving
 * scooter). Deterministic: the jitter comes from the system's own seeded rng.
 */
export function emit(system, kind, x, y, options = {}) {
  const spec = PARTICLE_KINDS[kind];
  if (!spec) throw new Error(`particles: unknown kind "${kind}", expected one of ${KIND_NAMES.join(', ')}`);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
  const count = Math.max(1, Math.trunc(options.count ?? 1));
  const speed = options.speed ?? 14;
  const spread = options.spread ?? Math.PI; // direction window, radians
  const along = (options.along ?? 0) * (Math.PI / 180);
  const life = options.life ?? spec.life;
  const rng = system.rng;
  let made = 0;
  for (let i = 0; i < count; i += 1) {
    const angle = along + (rng.float() - 0.5) * spread;
    const v = speed * (0.4 + 0.6 * rng.float());
    system.list.push({
      kind,
      x,
      y,
      z: (options.up ?? 1) * rng.float(),
      vx: Math.cos(angle) * v,
      vy: Math.sin(angle) * v,
      vz: (options.up ?? 12) * (0.5 + 0.5 * rng.float()),
      age: 0,
      life: life * (0.75 + 0.5 * rng.float()),
      size: options.size ?? spec.size,
    });
    made += 1;
  }
  system.emitted += made;
  /* A long drift must not grow the list without bound: the oldest go. */
  while (system.list.length > system.limit) system.list.shift();
  return made;
}

/** Advance every particle and the flash by `dt` seconds; returns those alive. */
export function stepParticles(system, dt) {
  const step = Math.min(Math.max(Number(dt) || 0, 0), 0.05);
  const alive = [];
  for (const p of system.list) {
    p.age += step;
    if (p.age >= p.life) continue;
    p.x += p.vx * step;
    p.y += p.vy * step;
    p.z += p.vz * step;
    /* dust rises and settles: a constant drag keeps a puff on screen briefly */
    p.vx *= 0.94;
    p.vy *= 0.94;
    p.vz -= 40 * step;
    if (p.z < 0) p.z = 0;
    alive.push(p);
  }
  system.list = alive;
  system.frame += 1;
  if (system.flash) {
    system.flash.age += step;
    if (system.flash.age >= system.flash.seconds) system.flash = null;
  }
  return alive.length;
}

/**
 * The short visual reaction of R58. `kind` is 'delivery' or 'hit'; the ring
 * lasts FLASH_SECONDS and is drawn by `drawParticles()` on every frame of it.
 */
export function flashReaction(system, kind, x, y) {
  if (!PARTICLE_KINDS[kind]) throw new Error(`particles: no reaction kind "${kind}"`);
  system.flash = { kind, x, y, age: 0, seconds: FLASH_SECONDS };
  emit(system, kind, x, y, { count: kind === 'hit' ? 10 : 8, speed: kind === 'hit' ? 40 : 26, up: 16 });
  return system.flash;
}

/** T015 calls this when a pizza is handed over (R58). */
export function deliveryFlash(system, pos) {
  return flashReaction(system, 'delivery', pos?.x ?? 0, pos?.y ?? 0);
}

/** T016 / the collision rules call this when the scooter hits something (R58). */
export function collisionFlash(system, pos) {
  return flashReaction(system, 'hit', pos?.x ?? 0, pos?.y ?? 0);
}

/** The live reaction, or null: `{kind, age, seconds, progress}`. */
export function reactionOf(system) {
  if (!system.flash) return null;
  const f = system.flash;
  return { kind: f.kind, x: f.x, y: f.y, age: f.age, seconds: f.seconds, progress: f.age / f.seconds };
}

/** How many particles are alive, optionally of one kind. */
export function aliveCount(system, kind = null) {
  if (!kind) return system.list.length;
  let n = 0;
  for (const p of system.list) if (p.kind === kind) n += 1;
  return n;
}

/** Forget everything (a restart reuses the system object). */
export function clearParticles(system) {
  system.list = [];
  system.flash = null;
  system.emitted = 0;
  system.frame = 0;
  return system;
}

/**
 * Draw the particles and the reaction ring into a framebuffer, after the
 * stacks. Returns the number of pixels written. Whole pixels only (R8), and
 * every colour is a palette index (R76).
 */
export function drawParticles(fb, system, cam = {}, palette = undefined) {
  const words = colourTable(palette).words;
  let written = 0;
  const put = (x, y, index) => {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= fb.width || py >= fb.height || index === 0) return;
    fb.words[py * fb.width + px] = words[index];
    written += 1;
  };

  for (const p of system.list) {
    const spec = PARTICLE_KINDS[p.kind];
    const at = groundContact(p, cam);
    const index = p.age / p.life > 0.66 ? spec.fade : spec.index;
    const lift = Math.round(p.z * CONFIG.SPACING);
    const size = Math.max(1, Math.round(p.size));
    for (let dy = 0; dy < size; dy += 1) {
      for (let dx = 0; dx < size; dx += 1) put(at.x + dx, at.y - lift - dy, index);
    }
  }

  const flash = system.flash;
  if (flash) {
    const spec = PARTICLE_KINDS[flash.kind];
    const at = groundContact(flash, cam);
    const t = Math.min(1, flash.age / flash.seconds);
    const r = 3 + Math.round(t * 7); // the ring grows as it fades
    const index = t > 0.66 ? spec.fade : spec.index;
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2;
      put(at.x + Math.cos(a) * r, at.y - 4 + Math.sin(a) * r * 0.6, index);
    }
  }
  return written;
}

export default {
  PARTICLE_KINDS,
  createParticles,
  emit,
  stepParticles,
  drawParticles,
  flashReaction,
  deliveryFlash,
  collisionFlash,
  reactionOf,
  aliveCount,
  clearParticles,
};
